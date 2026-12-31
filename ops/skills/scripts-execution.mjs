// Runs a skill's script at the agent's request (brain `rodar` tool, spec section 7): runs, records usage
// and returns text. Also builds the level 2 bridge (read only). Level 3 without approval of the current version does not run.
import { ehArriscada, precisaDeSim } from "../approval/approval.mjs";
import { clienteMcp, cabecalhoDaConexao, criarLeituras as leiturasOauth } from "../connections/mcp-connection.mjs";
import { clienteComposio, criarLeituras as leiturasComposio, expandir, ErroDeUso } from "../connections/composio-mcp.mjs";
import { EMPRESA, contasPermitidas } from "../connections/composio-owners.mjs";
import { moduloLigado } from "../common/client.mjs";
import { lerIntegracoesAtivas, validarIntegracoes } from "../connections/integrations.mjs";
import { lerPessoas } from "../people/person.mjs";
import { runScript, skillScript, scriptBlockReason, markRehearsed, needsRehearsal, copyBeforeRun } from "./scripts.mjs";
import { relative, sep } from "node:path";
import { registrarUso } from "../operations/usage-log.mjs";

export const MAX_TEXT_CHARS = 20_000;
export const REFUSAL = "tool não liberada para script";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}\n… (cortado em ${n} caracteres)` : s);

// Result of an MCP tool: the structured content, or the text (JSON when possible).
function unwrap(r) {
  if (r?.isError) throw new Error("a tool respondeu com erro");
  if (r?.structuredContent !== undefined) return r.structuredContent;
  const t = r?.content?.find((c) => c.type === "text")?.text;
  if (typeof t !== "string") return r ?? null;
  try { return JSON.parse(t); } catch { return t; }
}

// Composio with the people module on: the script only uses an account `person` may use (the company's and their own), by the same
// rule as the per-owner MCP adapter (criarLeituras sends `account`). Without a choice and with several: the company's, if there is only one; otherwise asks for `conta`.
function personReads(root, person, { tools, chamar, toolkits }) {
  const appOf = Object.fromEntries(Object.entries(toolkits ?? {}).flatMap(([app, ts]) => ts.map((t) => [t, app])));
  const toolkitDe = (t) => appOf[t] ?? String(t).split("_")[0].toLowerCase();
  const accountsOf = (app) => contasPermitidas(root, person, app, { dono: true });
  const reads = leiturasComposio({ tools, chamar, toolkitDe, contas: async (app) => (await accountsOf(app)).map((c) => ({ id: c.id, apelido: c.apelido })) });
  return {
    ...reads,
    executar: async (name, args) => {
      if (isObject(args) && args.conta === undefined) {
        const cs = await accountsOf(toolkitDe(name));
        const companyAccounts = cs.filter((c) => c.dona === EMPRESA);
        if (cs.length > 1 && companyAccounts.length === 1) args = { ...args, conta: companyAccounts[0].id };
        else if (cs.length > 1) throw new ErroDeUso(`Há mais de uma conta. Passe "conta" com uma destas: ${cs.map((c) => c.apelido).join(", ")}.`);
      }
      return reads.executar(name, args);
    },
  };
}

// Level 2 bridge: `<integration>__<tool>` (owner only, only the
// reads confirmed in config/integracoes.json). Effect or off the list: throws. All injectable, for tests.
export function personBridge(raiz, person, { env = process.env, buscar, pessoas, integracoes, clienteIntegracao } = {}) {
  const cache = new Map();
  return async (tool, params) => {
    const m = /^([a-z][a-z0-9_]*)__([A-Za-z][A-Za-z0-9_-]*)$/.exec(String(tool ?? ""));
    if (!m) throw new Error(REFUSAL);
    const [, server, name] = m;
    const args = isObject(params) ? params : {};
    const registeredPeople = pessoas ?? lerPessoas(raiz);
    if (registeredPeople[person]?.dono !== true) throw new Error(REFUSAL);
    const i = (integracoes ? validarIntegracoes(integracoes) : lerIntegracoesAtivas(raiz))[server];
    if (!i || !i.tools.includes(name) || precisaDeSim(tool, args) || ehArriscada(tool, args)) throw new Error(REFUSAL);
    let reads = cache.get(server);
    if (!reads) {
      if (clienteIntegracao) reads = clienteIntegracao(server, i);
      else if (i.modo === "leitura") reads = (moduloLigado("pessoas", raiz) ? (o) => personReads(raiz, person, { ...o, toolkits: i.toolkits }) : leiturasComposio)({ tools: i.tools, chamar: clienteComposio({ url: expandir(i.url, env), headers: Object.fromEntries(Object.entries(i.headers ?? {}).map(([k, v]) => [k, expandir(v, env)])), buscar }) });
      else if (i.login === "oauth") reads = leiturasOauth({ tools: i.tools, rpc: clienteMcp({ url: i.url, ...cabecalhoDaConexao({ raiz, nome: server, buscar }) }) });
      else throw new Error(REFUSAL);
      cache.set(server, reads);
    }
    return unwrap(await reads.executar(name, args));
  };
}

// Level 3: the first run of each approved version is a rehearsal; the others first copy what the script writes.
export async function runSkillScript(root, { pessoa, skill, acao, entrada, ponte, agora = Date.now() }) {
  let def = null, refused = false;
  try { def = skillScript(root, skill, acao); } catch { /* the runner returns the error */ }
  const level = def?.nivel ?? null;
  const logUse = (resultado, modo = level === 3 ? "escrita" : "leitura") => registrarUso(root, { pessoa, alvo: `${skill}/${acao}`, tipo: "script", modo, resultado, args: entrada });
  const blockReason = scriptBlockReason(root, skill, acao);
  if (blockReason) { await logUse("barrado", "escrita"); return `Erro no script: ${blockReason}`; }
  const ensaio = level === 3 && needsRehearsal(root, skill, acao);
  let copy = null;
  if (level === 3 && !ensaio) {
    try { copy = copyBeforeRun(root, def, agora); } catch (e) { await logUse("erro"); return `Erro no script: ${e.message}`; }
  }
  const askBridge = ponte ?? personBridge(root, pessoa);
  const r = await runScript(root, {
    skill, acao, entrada, ensaio,
    ponte: async (tool, params) => { try { return await askBridge(tool, params); } catch (e) { if (e.message === REFUSAL) refused = true; throw e; } },
  });
  await logUse(r.ok ? "ok" : refused || level === null ? "barrado" : "erro");
  if (!r.ok) return `Erro no script: ${r.erro}`;
  const text = cut(JSON.stringify(r.saida ?? null, null, 2) ?? "null", MAX_TEXT_CHARS);
  if (ensaio) {
    markRehearsed(root, skill, acao);
    return `Ensaio: o script não mudou nada; abaixo está o que ele faria. Mostre à pessoa. A próxima execução vale de verdade.\n${text}`;
  }
  return copy ? `${text}\n(Antes de rodar, copiei o que o script grava para ${relative(root, copy).split(sep).join("/")}.)` : text;
}

// The level 3 "yes" lives in ops/skills/scripts.mjs; re-exported here for those already importing from here.
export { approvedScriptRuns, countScriptRun, releaseScript, revokeScript, scriptApprovalCard } from "./scripts.mjs";
