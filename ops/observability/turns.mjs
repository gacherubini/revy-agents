// One row per agent reply, on both engines (`turnos` table, migration 043), for the Monitor screen: who, which agent, through
// where, on which model, how long it took and cost, which tools it used and, on failure, why.
//
// Only numbers, ids, names from the closed label list and the product failure sentence go in. Conversation text, command, path and
// tool output never get here: what does not have the expected shape comes out null, and a tool outside the list becomes "Trabalhando".
//
// Writers: the gateway plugin (gateway-turns.mjs) and Claude Code (site/server/claude-code.mjs). As in the usage log
// (ops/operations/usage-log.mjs), writing is best effort: without database does nothing, and no failure here disturbs or holds the reply.
import { resolve } from "node:path";
import { nomeDoArquivo, ROTULOS_DAS_TOOLS, rotuloDaTool, usoDe } from "../agent/steps.mjs";
import { ROTULOS_DO_CLAUDE, rotuloDoClaude } from "../claude-code/stream.mjs";
import { bancoPreguicoso, urlDoBanco } from "../common/database.mjs";
import { limparFrase } from "../common/errors.mjs";

export const CHANNELS = ["painel", "telegram", "whatsapp", "rotina", "agente", "fabrica", "sistema"];
export const ENGINES = ["openclaw", "claude-code"];
export const RESULTS = ["ok", "falhou", "parado"];
export const REASONS = ["limite", "login", "modelo", "tempo", "conexao", "teto", "outro"];
// A year and a month: allows comparing with the same month of last year. It is a few hundred rows a month.
export const RETENTION_DAYS = 400;

// What the screen shows when whoever failed has no product sentence of its own (the gateway, which only gives the provider's raw text).
export const REASON_SENTENCES = {
  limite: "O modelo chegou ao limite de uso.",
  login: "O modelo recusou o acesso.",
  modelo: "O modelo não conseguiu responder.",
  tempo: "O modelo demorou demais.",
  conexao: "A conexão com o modelo caiu.",
  teto: "O limite de gasto do dia acabou.",
  outro: "O agente não conseguiu responder.",
};

// The raw error text only serves to pick the word: it is not stored itself. The first that matches counts.
const RULES = [
  ["teto", /limite de (?:uso|gasto) de hoje/i],
  ["limite", /\b(?:429|402)\b|rate.?limit|too many requests|usage.?limit|hit your [\w ]*limit|quota|insufficient.{0,3}(?:balance|credit|fund)|billing|bateu o limite|chegou ao limite/i],
  ["modelo", /issue with the selected model|is not available with the Claude|\bmodel\b[^.\n]{0,80}?(?:not[\s_-]?found|has been (?:deprecated|retired|removed)|no longer (?:available|supported)|does not exist)|unknown model|saiu do ar/i],
  ["login", /\b40[13]\b|unauthori[sz]ed|forbidden|api.?key|credential|authenticat|oauth|\blogin\b|recusou o acesso/i],
  ["conexao", /ECONN|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|connect ETIMEDOUT|socket hang up|fetch failed|network|connection (?:error|closed|reset|refused|lost|terminated)|gateway (?:closed|not running|unreachable)|websocket/i],
  ["tempo", /tim(?:ed|e)[\s-]?out|ETIMEDOUT|deadline exceeded|passou do tempo|sem responder|demorou/i],
  ["modelo", /(?:^|HTTP |API Error:? |status(?: code)?:? |\()(?:400|404|410|5\d\d)\b|overloaded|service unavailable|internal server error|bad gateway|context.?(?:length|window|overflow)|prompt is too long|LLM request|request (?:failed|rejected)|model_|empty response|incomplete/i],
];
export function failureReason(text) {
  const t = String(text ?? "").slice(0, 4000);
  return RULES.find(([, re]) => re.test(t))?.[0] ?? "outro";
}

// ---- tools, first signal and tokens, from the same events that go to the step file ----

const CLOSED_LIST = new Set([...ROTULOS_DAS_TOOLS, ...ROTULOS_DO_CLAUDE, "Trabalhando"]);
const GENERIC = "Trabalhando";
const DELEGATION = "Perguntando a um agente";
// The step label is almost always one from the list. Those with a name ("Perguntei ao Finanças") go back to the list one; that of old
// versions, which carried the command, comes out by the tool name; the rest is "Trabalhando".
export function closedLabel(label, tool) {
  if (CLOSED_LIST.has(label)) return label;
  if (/^(?:Perguntei|Não consegui perguntar) ao /.test(String(label ?? ""))) return DELEGATION;
  const byName = [rotuloDaTool(tool), rotuloDoClaude(tool)].find((r) => r !== GENERIC);
  return byName && CLOSED_LIST.has(byName) ? byName : GENERIC;
}

// The step a midway message made the model skip, same as site/public/steps.mjs. Repeated here because the gateway loads this
// file, and importing from the screen would make it restart on every screen change.
const SKIPPED_FOR_MIDTURN = "Skipped to process an incoming message.";

// Counts kept beside `erros`, only when there is some.
const OF_FAILURE = ["answered", "login"];

const noTokens = () => ({ entrada: 0, saida: 0, cacheLido: 0, cacheEscrito: 0 });
const addUp = (sum, u) => { for (const k of Object.keys(sum)) sum[k] += Number.isFinite(u?.[k]) && u[k] > 0 ? u[k] : 0; return sum; };
const hasTokens = (u) => Object.keys(noTokens()).some((k) => u?.[k] > 0);
export const usageTokens = (usage) => { const u = usoDe(usage); return hasTokens(u) ? addUp(noTokens(), u) : null; };

/**
 * Follows a reply through its step events. `evento(e, t)`: each one, with the time. `inicio`: the start time.
 * `naoEErro(e)`: the end with error that is not a tool failure (the refused "yes" in Claude Code). Keeps no text at all.
 * `failure` in the event (tool-failure.mjs): `answered` is counted apart and is not an error; `login` is an error that connecting again solves.
 */
export function createCollector({ inicio, naoEErro = () => false }) {
  const byLabel = new Map(), names = new Map(), finished = new Set(), blocked = new Set(), calls = new Map();
  const sum = noTokens();
  let first = null, tokens = false;
  const signal = (t) => { if (first === null && Number.isFinite(t)) first = Math.max(0, t - inicio); };
  const closeCalls = () => { for (const u of calls.values()) { addUp(sum, u); tokens = true; } calls.clear(); };
  function stepEnded(e) {
    const id = typeof e.id === "string" ? e.id : "", tool = e.tool || names.get(id);
    // The search mode envelope: the inner tool goes through the hooks again, with its own step.
    if (tool === "tool_call" || e.saida === SKIPPED_FOR_MIDTURN) return;
    if (id) { if (finished.has(id)) return; finished.add(id); }
    const nome = closedLabel(e.rotulo, tool), f = byLabel.get(nome) ?? { nome, n: 0, erros: 0, ms: 0 };
    f.n++;
    // Waiting for or not receiving the person's "yes" is not the tool failing.
    if (e.ok === false && !e.sim && !blocked.has(id) && !naoEErro(e)) {
      if (e.failure !== "answered") f.erros++;
      if (OF_FAILURE.includes(e.failure)) f[e.failure] = (f[e.failure] ?? 0) + 1;
    }
    if (Number.isFinite(e.ms) && e.ms > 0) f.ms += e.ms;
    byLabel.set(nome, f);
  }
  return {
    evento(e, t) {
      if (!e || typeof e !== "object") return;
      if (e.tipo === "passo" && e.fase === "inicio") { signal(t); if (typeof e.id === "string" && typeof e.tool === "string") names.set(e.id, e.tool); }
      else if (e.tipo === "passo" && e.fase === "fim") stepEnded(e);
      else if ((e.tipo === "parcial" || e.tipo === "texto") && typeof e.texto === "string" && e.texto.trim()) signal(t);
      // The call repeats on each of its blocks, with the same id: the last counts. The summary is already the sum of the calls.
      else if (e.tipo === "modelo" && e.fase === "fim") { if (hasTokens(e)) calls.set(`${e.id}:${e.desde}`, e); }
      else if (e.tipo === "resumo") { if (hasTokens(e)) { calls.clear(); addUp(sum, e); tokens = true; } else closeCalls(); }
    },
    barrou(id) { if (typeof id === "string" && id) blocked.add(id); },
    ferramentas: () => [...byLabel.values()].map((f) => ({ ...f, ms: Math.round(f.ms) })),
    primeira: () => first,
    tokens: () => { const r = addUp(noTokens(), sum); for (const u of calls.values()) addUp(r, u); return tokens || calls.size ? r : null; },
  };
}

// ---- the row ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_INT = 2_147_483_647;
const ifMatches = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
const toInteger = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v)) : null);
const toDate = (v) => { const d = v instanceof Date ? v : new Date(typeof v === "number" ? v : NaN); if (Number.isNaN(d.getTime())) throw new Error("turno sem hora"); return d; };

function toolsOf(list) {
  const merged = new Map();
  for (const f of Array.isArray(list) ? list : []) {
    const n = toInteger(f?.n), nome = closedLabel(f?.nome);
    if (!n) continue;
    const j = merged.get(nome) ?? { nome, n: 0, erros: 0, ms: 0 };
    merged.set(nome, { nome, n: j.n + n, erros: j.erros + Math.min(n, toInteger(f.erros) ?? 0), ms: j.ms + (toInteger(f.ms) ?? 0), ...Object.fromEntries(OF_FAILURE.map((k) => [k, (j[k] ?? 0) + Math.min(n, toInteger(f[k]) ?? 0)]).filter(([, v]) => v > 0)) });
  }
  return [...merged.values()];
}

// { quando, pessoa, agente, canal, motor, modelo, sessao, conversa, rotina, card, etapa, duracaoMs, primeiraMs, entrada, saida,
// cacheLido, cacheEscrito, custo, ferramentas, resultado, motivo, erro } -> the columns. Throws on what is required and came wrong.
function rowOf(e) {
  const pessoa = ifMatches(e.pessoa, SLUG), agente = ifMatches(e.agente ?? "revy", SLUG);
  if (!pessoa || !agente) throw new Error("turno sem pessoa ou agente");
  for (const [field, list] of [["canal", CHANNELS], ["motor", ENGINES], ["resultado", RESULTS]]) if (!list.includes(e[field])) throw new Error(`${field} de turno inválido`);
  if (typeof e.sessao !== "string" || !e.sessao) throw new Error("turno sem sessão");
  const failed = e.resultado === "falhou", card = toInteger(typeof e.card === "string" && /^\d+$/.test(e.card) ? Number(e.card) : e.card);
  return {
    quando: toDate(e.quando), pessoa, agente, canal: e.canal, motor: e.motor, modelo: ifMatches(e.modelo, /^[\w./:@-]{1,120}$/), sessao: nomeDoArquivo(e.sessao),
    conversa: ifMatches(e.conversa, UUID)?.toLowerCase() ?? null, rotina: ifMatches(e.rotina, /^[\w:.-]{1,80}$/), card: card || null, etapa: ifMatches(e.etapa, /^[a-z][\w-]{0,39}$/i),
    duracao_ms: toInteger(e.duracaoMs, MAX_INT), primeira_ms: toInteger(e.primeiraMs, MAX_INT), entrada: toInteger(e.entrada), saida: toInteger(e.saida), cache_lido: toInteger(e.cacheLido), cache_escrito: toInteger(e.cacheEscrito),
    custo: Number.isFinite(e.custo) && e.custo >= 0 && e.custo < 1e6 ? Math.round(e.custo * 1e6) / 1e6 : null, ferramentas: toolsOf(e.ferramentas), resultado: e.resultado,
    motivo: !failed ? null : REASONS.includes(e.motivo) ? e.motivo : "outro", erro: failed && e.erro ? limparFrase(e.erro) || null : null,
  };
}
const COLUMNS = ["quando", "pessoa", "agente", "canal", "motor", "modelo", "sessao", "conversa", "rotina", "card", "etapa", "duracao_ms", "primeira_ms", "entrada", "saida", "cache_lido", "cache_escrito", "custo", "ferramentas", "resultado", "motivo", "erro"];
const INSERT = `insert into turnos (${COLUMNS.join(", ")}) values (${COLUMNS.map((_, i) => `$${i + 1}`).join(", ")}) on conflict (sessao, quando) do nothing`;

export function databaseTurns(openDatabase) {
  const q = async (sql, values) => (await openDatabase()).consultar(sql, values);
  return {
    // true if it wrote; false if the reply was already there.
    async registrar(record) {
      const l = rowOf(record);
      return ((await q(INSERT, COLUMNS.map((c) => (c === "ferramentas" ? JSON.stringify(l[c]) : l[c])))).rowCount ?? 0) > 0;
    },
    // The time of the oldest row, or null with an empty table.
    async maisVelho() { return (await q("select min(quando) as q from turnos")).rows[0]?.q?.getTime() ?? null; },
    // Where the person last spoke in a messenger: { agente, canal }, or null.
    async lastChat(person) { return (await q("select agente, canal from turnos where pessoa = $1 and canal in ('telegram', 'whatsapp') order by quando desc limit 1", [person])).rows[0] ?? null; },
    async limparAntigos({ dias = RETENTION_DAYS } = {}) {
      return (await q("delete from turnos where quando < now() - make_interval(days => $1)", [Math.min(Math.max(1, Number(dias) || RETENTION_DAYS), 3650)])).rowCount ?? 0;
    },
  };
}

// The same interface, in memory, for tests that do not want Postgres. `linhas` has the table columns.
export function memoryTurns({ agora = Date.now } = {}) {
  const linhas = [];
  return {
    linhas,
    async registrar(record) {
      const l = rowOf(record);
      if (linhas.some((x) => x.sessao === l.sessao && x.quando.getTime() === l.quando.getTime())) return false;
      linhas.push(l);
      return true;
    },
    async maisVelho() { return linhas.length ? Math.min(...linhas.map((l) => l.quando.getTime())) : null; },
    async lastChat(person) {
      const [l] = linhas.filter((x) => x.pessoa === person && ["telegram", "whatsapp"].includes(x.canal)).sort((a, b) => b.quando - a.quando);
      return l ? { agente: l.agente, canal: l.canal } : null;
    },
    async limparAntigos({ dias = RETENTION_DAYS } = {}) {
      const before = linhas.length;
      for (let i = linhas.length - 1; i >= 0; i--) if (linhas[i].quando.getTime() < agora() - dias * 86_400_000) linhas.splice(i, 1);
      return before - linhas.length;
    },
  };
}

// One recorder per root, opened on first use. Without BRAIN_DB_URL does not write (tests, machine without database).
const byRoot = new Map();
export function turnsOf(raiz) {
  const key = resolve(raiz);
  if (!byRoot.has(key)) byRoot.set(key, urlDoBanco({ raiz }) ? databaseTurns(bancoPreguicoso({ raiz })) : null);
  return byRoot.get(key);
}
export function useTurns(root, turns) { byRoot.set(resolve(root), turns); }

// Best effort, without throwing: true if it wrote. Whoever answers the person calls without waiting. The failure goes to the log once per reason:
// silent, the Monitor stayed stopped and nothing said why.
const warned = new Set();
export async function recordTurn(root, record, { avisar = console.error } = {}) {
  try { return (await turnsOf(root)?.registrar(record)) === true; } catch (e) {
    const reason = [e?.message, e?.cause?.code].filter(Boolean).join(" ");
    if (!warned.has(reason) && warned.size < 20) { warned.add(reason); avisar(`Monitor: a resposta não foi registrada: ${limparFrase(reason)}`); }
    return false;
  }
}
