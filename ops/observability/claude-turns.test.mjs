// The per-reply line of what runs on Claude Code, by real criarClaudeCode with fake `claude`: chat, routine,
// Telegram, summary, card stage and event routine; failures, stop and refusal; and no text, command, path or secret.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarFluxo } from "../claude-code/stream.mjs";
import { custoDaChamada } from "../operations/spending.mjs";
import { lerPassos } from "../agent/steps.mjs";
import { criarClaudeCode } from "../../site/server/claude-code.mjs";
import { REASON_SENTENCES, memoryTurns, useTurns } from "./turns.mjs";
import { createClaudeTurn } from "./claude-turns.mjs";

const CONVERSATION = "7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f", AGENT = "zq-inventado-7";
const SECRETS = ["sk-ant-api03-SEGREDOSEGREDO", "SENHA_DO_BANCO=x1y2", "/home/ana/financas.xlsx", "C:\\Users\\ana", "rm -rf", "minha mensagem secreta", "resposta confidencial", "ana@exemplo.com"];
const EVERYTHING = SECRETS.join(" | "), REQUEST = "minha mensagem secreta: rm -rf em /home/ana/financas.xlsx";

function setUp(t, { rodar, estado = {}, login = async () => ({ estado: "logado", dica: "" }), env = {}, ...extra }) {
  const raiz = mkdtempSync(join(tmpdir(), "turnos-cc-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ ana: { nome: "Ana", dono: true } }));
  writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { [AGENT]: { nome: "Zq Inventado", personagem: "ideias", faz: "", instrucoes: "", contas: "todas" } } }));
  const memory = memoryTurns();
  useTurns(raiz, memory);
  const states = new Map(Object.entries(estado).map(([k, v]) => [k, typeof v === "function" ? v(raiz) : v]));
  const ciclo = {
    estadoDe: (c) => states.get(c) ?? null,
    preparar: async ({ conversa, repo }) => { const previous = states.get(conversa); states.set(conversa, { ...previous, nome: repo?.nome ?? null, cwd: raiz }); return { cwd: raiz, branch: "claude/x", primeira: !previous?.iniciada }; },
    iniciou: (c) => { states.get(c).iniciada = true; }, parou: () => {}, consumirParado: () => false, guardar: async () => ({ guardou: false }), fechar: async () => ({ mudou: false }), limparParadas: async () => [], navegador: () => "nenhum",
  };
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, home: raiz, reposDir: join(raiz, "repos"), env, login, ciclo, rodar, clonar: async () => {}, ...extra });
  const linhas = async () => { await new Promise((r) => setTimeout(r, 20)); return memory.linhas; };
  return { raiz, cc, linhas, passos: (id = CONVERSATION) => lerPassos(raiz, id, 0).eventos };
}
// Fake `claude`: passes stream-json lines through real reader, with events it would give dashboard.
const speak = (lines) => async (o) => {
  const stream = criarFluxo({ trace: true });
  for (const l of lines) { for (const e of stream.linha(JSON.stringify(l)) ?? []) o.aoEvento?.(e); await new Promise((r) => setTimeout(r, 2)); }
  const r = stream.resultado();
  return { ...r, sessao: o.sessao };
};
const toolUse = (id, name, input) => ({ type: "assistant", message: { id: `m-${id}`, content: [{ type: "tool_use", id, name, input }] } });
const toolResult = (id, content, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
const RESULT = { type: "result", subtype: "success", is_error: false, result: EVERYTHING, modelUsage: { x: { inputTokens: 1000, outputTokens: 50, cacheReadInputTokens: 9000, cacheCreationInputTokens: 10 } } };
const WHOLE_CONVERSATION = [
  toolUse("a", "Bash", { command: `echo ${EVERYTHING}`, description: EVERYTHING }), toolResult("a", EVERYTHING, true),
  toolUse("b", "Read", { file_path: "/home/ana/financas.xlsx" }), toolResult("b", EVERYTHING),
  toolUse("c", "mcp__servidor_novo__fazer", { x: EVERYTHING }), toolResult("c", "Recusado por quem aprova. Não fiz.", true),
  { type: "assistant", message: { id: "m-fim", content: [{ type: "text", text: EVERYTHING }] } }, RESULT,
];
const noSecret = (lines) => { for (const s of SECRETS) assert.ok(!JSON.stringify(lines).includes(JSON.stringify(s).slice(1, -1)), s); };

test("chat with invented agent: one line with `inicio` time, closed-list tools, tokens, no cost on subscription and no text", async (t) => {
  const m = setUp(t, { rodar: speak(WHOLE_CONVERSATION) });
  await m.cc.enviar({ texto: REQUEST, conversa: CONVERSATION, pessoa: "ana", agente: AGENT, modelo: "claude-code:haiku" });
  const lines = await m.linhas(), [l] = lines;
  assert.equal(lines.length, 1);
  assert.equal(l.quando.getTime(), m.passos().find((e) => e.tipo === "inicio").t);
  assert.deepEqual([l.pessoa, l.agente, l.canal, l.motor, l.modelo, l.sessao, l.conversa, l.resultado, l.motivo, l.erro], ["ana", AGENT, "painel", "claude-code", "claude-code:haiku", CONVERSATION, CONVERSATION, "ok", null, null]);
  assert.deepEqual([l.entrada, l.saida, l.cache_lido, l.cache_escrito, l.custo], [1000, 50, 9000, 10, null]);
  assert.ok(l.primeira_ms !== null && l.primeira_ms <= l.duracao_ms);
  assert.deepEqual(l.ferramentas.map((f) => [f.n, f.erros]), [[1, 1], [1, 0], [1, 0]], "a que ficou sem o sim não é erro");
  assert.equal(l.ferramentas[2].nome, "Trabalhando");
  noSecret(lines);
});

test("DeepSeek on Claude Code: cost is table's, summed as in Usage tab", async (t) => {
  const m = setUp(t, { env: { OPENCODE_API_KEY: "chave" }, rodar: speak([RESULT]) });
  await m.cc.enviar({ texto: "oi", conversa: CONVERSATION, pessoa: "ana", modelo: "claude-code-deepseek" });
  const [l] = await m.linhas();
  const expected = custoDaChamada("opencode-go/deepseek-v4.1-flash", { input: 1000, output: 50, cacheRead: 9000, cacheWrite: 10 });
  assert.ok(expected > 0);
  assert.equal(l.custo, Math.round(expected * 1e6) / 1e6);
});

test("channel: routine, Telegram, introduction and digest; probe does not count", async (t) => {
  const m = setUp(t, { rodar: speak([RESULT]) });
  const request = { texto: "oi", conversa: CONVERSATION, pessoa: "ana", agente: AGENT };
  await m.cc.enviar({ ...request, rotina: { id: "resumo-da-manha", versao: "abc123" } });
  await m.cc.enviar({ ...request, canal: "telegram" });
  await m.cc.enviar({ ...request, canal: "sistema" });
  await m.cc.enviar({ ...request, canal: null });
  await m.cc.resumir({ conversa: CONVERSATION, pessoa: "ana", agente: AGENT });
  assert.deepEqual((await m.linhas()).map((l) => [l.canal, l.rotina, l.agente, l.resultado]), [["rotina", "resumo-da-manha", AGENT, "ok"], ["telegram", null, AGENT, "ok"], ["sistema", null, AGENT, "ok"], ["sistema", null, AGENT, "ok"]]);
});

test("failure: sentence is what person saw, raw CLI text only picks reason", async (t) => {
  const cases = [
    [async () => { throw new Error(`Invalid API key · Please run /login ${EVERYTHING}`); }, "login"],
    [async () => ({ erro: `API Error: 529 overloaded ${EVERYTHING}`, texto: "" }), "modelo"],
    [async () => { throw new Error(`fetch failed ECONNRESET ${EVERYTHING}`); }, "conexao"],
    [async () => { throw Object.assign(new Error("limite"), { limite: { tipo: "five_hour", voltaEm: null } }); }, "limite"],
    [async () => { throw new Error(`o Claude Code ficou 30 min sem responder ${EVERYTHING}`); }, "tempo"],
    [async () => { throw new Error(EVERYTHING); }, "outro"],
  ];
  for (const [rodar, reason] of cases) {
    const m = setUp(t, { rodar });
    let seen = null;
    await m.cc.enviar({ texto: REQUEST, conversa: CONVERSATION, pessoa: "ana", agente: AGENT }).catch((e) => { seen = e.message; });
    const lines = await m.linhas();
    assert.deepEqual([lines.length, lines[0].resultado, lines[0].motivo, lines[0].erro], [1, "falhou", reason, seen.slice(0, 200)], reason);
    noSecret(lines);
  }
});

test("without login person got no answer: counts; request refused at door and busy agent: do not count", async (t) => {
  const signedOut = setUp(t, { rodar: speak([RESULT]), login: async () => ({ estado: "expirou", dica: "Entre de novo." }) });
  await assert.rejects(signedOut.cc.enviar({ texto: "oi", conversa: CONVERSATION, pessoa: "ana" }));
  assert.deepEqual((await signedOut.linhas()).map((l) => [l.resultado, l.motivo]), [["falhou", "login"]]);
  let release;
  const m = setUp(t, { rodar: () => new Promise((ok) => { release = () => ok({ texto: "a", erro: null }); }) });
  await assert.rejects(m.cc.enviar({ texto: "", conversa: CONVERSATION, pessoa: "ana" }));
  await assert.rejects(m.cc.enviar({ texto: "oi", conversa: "torta", pessoa: "ana" }));
  const firstTurn = m.cc.enviar({ texto: "oi", conversa: CONVERSATION, pessoa: "ana" });
  for (let i = 0; !release && i < 400; i++) await new Promise((r) => setTimeout(r, 5));
  await assert.rejects(m.cc.enviar({ texto: "de novo", conversa: CONVERSATION, pessoa: "ana" }), (e) => e.status === 503);
  release(); await firstTurn;
  assert.deepEqual((await m.linhas()).map((l) => l.resultado), ["ok"]);
});

test("person stopped: `parado`, without reason", async (t) => {
  const m = setUp(t, { rodar: ({ sinal }) => new Promise((_, reject) => sinal.addEventListener("abort", () => reject(Object.assign(new Error("cancelado"), { cancelado: true })))) });
  const p = m.cc.enviar({ texto: "oi", conversa: CONVERSATION, pessoa: "ana" });
  for (let i = 0; !m.passos().length && i < 400; i++) await new Promise((r) => setTimeout(r, 5));
  m.cc.cancelar({ conversa: CONVERSATION, pessoa: "ana" });
  assert.equal((await p).parado, true);
  assert.deepEqual((await m.linhas()).map((l) => [l.resultado, l.motivo, l.erro, l.primeira_ms]), [["parado", null, null, null]]);
});

test("card stage: fabrica channel with card and stage; two review sides are two lines; vanished session does not count", async (t) => {
  const card = { numero: 12, conversa: CONVERSATION, pessoa: "ana", agente: AGENT, repo: "acme/loja", titulo: EVERYTHING, modelo: "claude-code" };
  const m = setUp(t, { rodar: speak(WHOLE_CONVERSATION) });
  const stage = (which, extra = {}) => m.cc.rodarEtapa({ card, etapa: which, texto: EVERYTHING, sessao: crypto.randomUUID(), primeira: true, aoPergunta: () => {}, aoControle: () => {}, ...extra });
  await stage("dev");
  await Promise.all([stage("review"), stage("seguranca")]);
  const lines = await m.linhas();
  assert.deepEqual(lines.map((l) => [l.canal, l.card, l.etapa, l.agente, l.resultado, l.entrada]).sort(), [["fabrica", 12, "dev", AGENT, "ok", 1000], ["fabrica", 12, "review", AGENT, "ok", 1000], ["fabrica", 12, "seguranca", AGENT, "ok", 1000]]);
  noSecret(lines);
  const failing = setUp(t, { rodar: async (o) => (o.primeira ? { erro: `API Error: 500 ${EVERYTHING}` } : { erro: "No conversation found with session ID: x" }) });
  const r = (primeira) => failing.cc.rodarEtapa({ card, etapa: "dev", texto: "x", sessao: crypto.randomUUID(), primeira, aoPergunta: () => {}, aoControle: () => {} });
  await r(false); await r(true);
  const f = await failing.linhas();
  assert.deepEqual(f.map((l) => [l.resultado, l.motivo]), [["falhou", "modelo"]]);
  noSecret(f);
});

test("event routine run by Claude Code: rotina channel, with its id and tools", async () => {
  const memory = memoryTurns(), raiz = join(tmpdir(), "turnos-cc-nao-existe");
  const turn = createClaudeTurn({ raiz, base: { pessoa: "ana", agente: AGENT, canal: "rotina", rotina: "review-prs", sessao: crypto.randomUUID(), modelo: "claude-code" }, registrar: (x) => memory.registrar(x) });
  turn.abrir(1000);
  turn.evento({ tipo: "passo", fase: "fim", id: "a", tool: "Read", rotulo: "Lendo arquivos", ok: true, ms: 5 }, 1200);
  turn.acabou({ texto: EVERYTHING }); turn.gravar();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(memory.linhas.map((l) => [l.canal, l.rotina, l.agente, l.ferramentas.length, l.resultado]), [["rotina", "review-prs", AGENT, 1, "ok"]]);
});

test("observar never gets in way: crooked event, empty result, errorless failure and throwing registry", async () => {
  for (const registrar of [async () => { throw new Error("fora"); }, () => { throw new Error("fora"); }]) {
    const turn = createClaudeTurn({ raiz: ".", base: { canal: "painel" }, registrar });
    for (const e of [null, {}, { tipo: "passo" }, { tipo: "passo", fase: "fim" }]) assert.doesNotThrow(() => turn.evento(e));
    assert.doesNotThrow(() => { turn.gastou(null); turn.acabou(undefined); turn.falhou(null); turn.gravar(); });
  }
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(REASON_SENTENCES.outro);
});
