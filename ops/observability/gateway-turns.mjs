// The row per reply (turns.mjs) of what runs on the gateway (OpenClaw). The plugin (ops/agent/plugin/index.js) calls from here on each
// hook; none of this is awaited by it, and no text is kept: from the request only the mark of who asked, and from the provider
// error only the reason word.
//
// What OpenClaw 2026.9.6 gives (checked in its package):
// - `llm_input`, `agent_end` and `llm_output` come once per attempt, in this order; the retry of the same reply (another
//   model, empty reply) has the same runId. So the row waits a little before being written: one reply, one row.
// - `agent_end` with success false and without `error` is a cut turn: by the person or by time. The dashboard Stop arrives as a
//   `lifecycle` event with status "cancelled"; Telegram's and WhatsApp's "/stop" says nothing, and what gives it away is the message that
//   just arrived in the same conversation. Without either, it was the deadline.
import { custoDaChamada, estadoDoOpenClaw } from "../operations/spending.mjs";
import { agenteDaEntrada, ehRevyChamada, idDaEntrada, pessoaDaEntrada } from "../agent/agents.mjs";
import { chaveDaSessao, sessaoDelegada } from "../agent/delegation.mjs";
import { lerPassos, ultimaResposta } from "../agent/steps.mjs";
import { lerPessoas } from "../people/person.mjs";
import { REASON_SENTENCES, createCollector, failureReason, recordTurn, usageTokens, turnsOf } from "./turns.mjs";

export const REPLY_WAIT_MS = 3_000;
// OpenClaw waits up to 15 s between the failure and the next attempt.
export const FAILURE_WAIT_MS = 20_000;
const STOPPING_MESSAGE_MS = 10_000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FROM_DASHBOARD = new RegExp(`^agent:[^:]+:explicit:(${UUID})$`, "i");
const conversationOfKey = (key) => FROM_DASHBOARD.exec(String(key ?? ""))?.[1]?.toLowerCase() ?? null;
const FROM_MESSENGER = /^agent:[^:]+:(telegram|whatsapp):/i;

// A request that is nobody's speech starts with a fixed notice of the dashboard or timer. The texts live in whoever sends them
// (conversation-context.mjs, agent.mjs, presentation.mjs, midturn.mjs, crons.mjs, run.mjs); the test here checks them.
const MARKS = [
  ["avulsa", /^\[Painel: tarefa avulsa, fora de qualquer conversa\./m],
  ["sistema", /^\[Painel: (?:o dono vai continuar esta conversa numa conversa nova|você respondeu ao dono\. Agora siga o trabalho|o dono te perguntou no meio do trabalho e você não respondeu|o dono [^\n]{1,200} acabou de criar você e abriu a primeira conversa)/m],
  ["rotina", /^(?:\[[^\]\n]{0,60}\] )?\[Execução (?:agendada|disparada)/m],
];
export const requestMark = (text) => MARKS.find(([, re]) => re.test(String(text ?? "")))?.[0] ?? null;

/**
 * Through where the reply was requested: { canal, conversa, rotina }. `chave`, `gatilho` and `job` come from the gateway context; `vinculo`
 * is the routine bound to the session (ops/approval/routines.mjs), or null.
 */
export function turnOrigin({ raiz, entrada, sessao, chave, canalDoCtx, gatilho, job, marca, vinculo }) {
  const person = pessoaDaEntrada(entrada), conversa = conversationOfKey(chave);
  let registered = true;
  try { registered = Object.hasOwn(lerPessoas(raiz), person); } catch { /* unreadable registry: follow by the key */ }
  // The nightly reflection and skill test profiles belong to nobody.
  if (!registered || marca === "avulsa") return { canal: "sistema", conversa: null };
  if (marca === "sistema" || gatilho === "heartbeat") return { canal: "sistema", conversa };
  // Called by another agent or helper: the conversation is that of the person the chain started from.
  if (ehRevyChamada(entrada) || /^agent:[^:]+:subagent:/i.test(String(chave ?? "")) || sessaoDelegada(raiz, entrada, sessao)) return { canal: "agente", conversa: conversationOfKey(chaveDaSessao(raiz, entrada, sessao)) };
  if (vinculo || job || gatilho === "cron" || marca === "rotina") return { canal: "rotina", conversa, rotina: vinculo?.cron ?? null };
  const canal = conversa ? "painel" : FROM_MESSENGER.exec(String(chave ?? ""))?.[1]?.toLowerCase() ?? (/^(telegram|whatsapp)$/i.test(String(canalDoCtx ?? "")) ? String(canalDoCtx).toLowerCase() : "painel");
  return { canal, conversa };
}

const modelName = (m) => (typeof m?.provider === "string" && typeof m?.model === "string" && m.provider && m.model ? `${m.provider}/${m.model}` : null);
const total = (u) => (u ? u.entrada + u.saida + u.cacheLido + u.cacheEscrito : 0);
const merge = (a, b) => (!a ? b : !b ? a : Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]])));

// Tokens and cost of model replies from `since` on, summed as in the Usage tab (ops/operations/spending.mjs).
function messagesUsage(messages, since, model) {
  let tokens = null, custo = null;
  for (const m of Array.isArray(messages) ? messages : []) {
    if (m?.role !== "assistant" || !Number.isFinite(m.timestamp) || m.timestamp < since || !m.usage) continue;
    tokens = merge(tokens, usageTokens(m.usage));
    const c = custoDaChamada(modelName(m) ?? model, m.usage);
    if (c !== null) custo = (custo ?? 0) + c;
  }
  return { tokens, custo };
}

const OFFLINE = /gateway (?:not reachable|is still starting|starting)|gateway não respondeu|ECONNREFUSED/i;
/**
 * The question the gateway did not get to open (down, restarting): the plugin saw nothing, and whoever asked records the failure.
 * `pos`: the size of the step file before the question; if the plugin wrote after it, the row is the plugin's and nothing is
 * written here. A routine that did not run opens no conversation. `espera`: slack for it to finish writing. `erro` only picks the reason; `frase` is what the person saw.
 */
export async function recordWithoutGateway({ raiz, estado = estadoDoOpenClaw(), pessoa, agente, sessao, desde, pos = 0, pedido = "", rotina = null, modelo = null, erro, frase = null, espera = 0, agora = Date.now() }) {
  try {
    if (!turnsOf(raiz)) return false;
    if (espera) await new Promise((r) => { setTimeout(r, espera).unref?.(); });
    if (lerPassos(estado, sessao, pos ?? 0).eventos.some((e) => ["inicio", "fim", "resumo"].includes(e.tipo))) return false;
    const entrada = idDaEntrada(pessoa, agente), motivo = OFFLINE.test(String(erro ?? "")) ? "conexao" : failureReason(erro);
    const origin = rotina ? { canal: "rotina", conversa: null, rotina } : turnOrigin({ raiz, entrada, sessao, chave: `agent:${entrada}:explicit:${sessao}`, marca: requestMark(pedido) });
    return await recordTurn(raiz, { quando: desde, pessoa, agente: agenteDaEntrada(entrada), ...origin, motor: "openclaw", modelo, sessao, duracaoMs: Math.max(0, agora - desde), resultado: "falhou", motivo, erro: frase ?? REASON_SENTENCES[motivo] });
  } catch { return false; }
}

/**
 * `vinculoDaSessao(sessao)`: the routine the timer bound to the session, from the database. `registrar` and `esperar` are swapped in tests.
 */
export function createGatewayTurns({ raiz, registrar = (t) => recordTurn(raiz, t), vinculoDaSessao = async () => null, agora = Date.now, esperar = (fn, ms) => { const r = setTimeout(fn, ms); r.unref?.(); return () => clearTimeout(r); } }) {
  const live = new Map(); // session -> reply in progress
  const held = new Map(); // run -> finished reply, waiting to see whether the same run retries
  const arrivals = new Map(); // conversation key -> time of the person's last message
  const safely = (fn) => (...a) => { try { return fn(...a); } catch { return undefined; } }; // observing never takes down the turn

  function newTurn(sessao, ctx, { quando, prompt, modelo = null }) {
    const entrada = String(ctx.agentId ?? "");
    const marca = requestMark(prompt);
    // The routine is looked up now: the timer releases the link when it ends. Whoever writes waits for this; the turn does not.
    const vinculo = marca && marca !== "rotina" ? Promise.resolve(null) : Promise.resolve().then(() => vinculoDaSessao(sessao)).catch(() => null);
    return {
      quando, sessao, entrada, run: ctx.runId ?? null, modelo, coletor: createCollector({ inicio: quando }), vinculo, ok: true, fim: null,
      ctx: { chave: ctx.sessionKey, canalDoCtx: ctx.messageProvider ?? ctx.channel, gatilho: ctx.trigger, job: ctx.jobId, marca },
      daTentativa: null, custoDaTentativa: null, dasMensagens: { tokens: null, custo: null },
    };
  }
  const turnOfRun = (run) => (run ? held.get(run)?.turno ?? [...live.values()].find((t) => t.run === run) ?? null : null);

  async function write(t) {
    const { tokens, custo } = total(t.dasMensagens.tokens) >= total(t.daTentativa) ? t.dasMensagens : { tokens: t.daTentativa, custo: t.custoDaTentativa };
    const { canal, conversa, rotina = null } = turnOrigin({ raiz, entrada: t.entrada, sessao: t.sessao, ...t.ctx, vinculo: await t.vinculo });
    // In a routine there is nobody to stop it: what cuts is the timer deadline.
    const unattended = t.parado && canal === "rotina", resultado = t.ok ? "ok" : t.parado && !unattended ? "parado" : "falhou";
    const motivo = resultado !== "falhou" ? null : unattended ? "tempo" : t.motivo ?? "outro";
    const duracaoMs = Math.max(0, t.fim - t.quando);
    return registrar({
      quando: t.quando, pessoa: pessoaDaEntrada(t.entrada), agente: agenteDaEntrada(t.entrada), canal, motor: "openclaw", modelo: t.modelo, sessao: t.sessao, conversa, rotina, duracaoMs,
      // A model that does not stream text: it appears whole at the end.
      primeiraMs: t.coletor.primeira() ?? (resultado === "ok" ? duracaoMs : null), ...(tokens ?? t.coletor.tokens() ?? {}), custo, ferramentas: t.coletor.ferramentas(), resultado, motivo, erro: motivo && (t.frase ?? REASON_SENTENCES[motivo]),
    });
  }
  const store = (t) => { Promise.resolve().then(() => write(t)).catch(() => {}); };

  // Why it did not work, from what the gateway said: the word stays, the text does not.
  function readFailure(t, ev) {
    const lastReply = ultimaResposta(ev.messages);
    const thisReply = lastReply && !(lastReply.timestamp < t.quando) ? lastReply : null;
    t.ok = ev.success !== false && thisReply?.stopReason !== "error" && thisReply?.stopReason !== "aborted";
    if (t.ok) { t.motivo = null; return; }
    const text = ev.error || (thisReply?.stopReason === "error" ? thisReply.errorMessage || "LLM request failed" : "");
    if (text) { t.motivo = failureReason(text); return; }
    const arrivedAt = arrivals.get(t.ctx.chave) ?? 0;
    if (!t.motivo && arrivedAt > t.quando && agora() - arrivedAt < STOPPING_MESSAGE_MS) t.parado = true;
    t.motivo ??= "tempo";
  }

  return {
    // Start of the reply (llm_input). `quando` is the time of the steps' `inicio` line: the screen finds the steps by it.
    abrir: safely((session, ctx, ev, quando = agora()) => {
      const modelo = modelName(ev), heldTurn = ctx.runId ? held.get(ctx.runId) : null;
      if (heldTurn) {
        heldTurn.soltar(); held.delete(ctx.runId);
        Object.assign(heldTurn.turno, { modelo: modelo ?? heldTurn.turno.modelo, motivo: null, fim: null });
        live.set(session, heldTurn.turno);
        return;
      }
      live.set(session, newTurn(session, ctx, { quando, prompt: ev?.prompt, modelo }));
    }),
    passo: safely((session, event, t = agora()) => { live.get(session)?.coletor.evento(event, t); }),
    barrou: safely((session, id) => { live.get(session)?.coletor.barrou(id); }),
    // llm_output: the `usage` of the whole attempt and the model that actually answered.
    saida: safely((session, ev) => {
      const t = live.get(session);
      if (!t) return;
      t.modelo = modelName(ev) ?? t.modelo;
      const usage = usageTokens(ev?.usage) ? ev.usage : ev?.lastAssistant?.usage, tokens = usageTokens(usage);
      if (!tokens) return;
      t.daTentativa = merge(t.daTentativa, tokens);
      const c = custoDaChamada(t.modelo, usage);
      if (c !== null) t.custoDaTentativa = (t.custoDaTentativa ?? 0) + c;
    }),
    // agent_end: reads what it needs from the messages and does not keep them. Without a start (the request fell before reaching the model), opens here.
    acabou: safely((session, ctx, ev) => {
      let t = live.get(session);
      if (!t) {
        if (ctx.runId && held.has(ctx.runId)) return;
        t = newTurn(session, ctx, { quando: agora() - (Number.isFinite(ev.durationMs) && ev.durationMs > 0 ? Math.round(ev.durationMs) : 0) });
        live.set(session, t);
      }
      readFailure(t, ev);
      t.modelo ??= modelName(ultimaResposta(ev.messages));
      t.dasMensagens = messagesUsage(ev.messages, t.quando, t.modelo);
    }),
    // The `fim` row was written: the reply is done, unless the same run retries.
    fechar: safely((session, end = agora()) => {
      const t = live.get(session);
      if (!t) return;
      live.delete(session);
      t.fim = end;
      if (!t.run) return store(t);
      const soltar = esperar(() => { held.delete(t.run); store(t); }, t.ok ? REPLY_WAIT_MS : FAILURE_WAIT_MS);
      held.set(t.run, { turno: t, soltar });
    }),
    // The run's `lifecycle` event: who cut it (the person, time, the gateway restarting) and the error OpenClaw showed.
    ciclo: safely((ev) => {
      const d = ev?.data, t = ev?.stream === "lifecycle" ? turnOfRun(ev.runId) : null;
      if (!t || !d) return;
      if (d.stopReason === "restart") t.motivo = "outro";
      else if (d.stopReason === "timeout" || d.timeoutPhase) t.motivo = "tempo";
      else if (d.status === "cancelled") t.parado = true;
      else if (d.phase === "error" && typeof d.error === "string" && !t.motivo) t.motivo = failureReason(d.error);
    }),
    // The person's message on Telegram or WhatsApp: only the time, to know whether it was it that cut the turn in progress.
    chegou: safely((key) => {
      if (typeof key !== "string" || !key) return;
      arrivals.delete(key); arrivals.set(key, agora());
      if (arrivals.size > 200) arrivals.delete(arrivals.keys().next().value);
    }),
    // The day's spend ran out: the person receives the fixed sentence and the model is not even called (before_agent_reply).
    teto: safely((session, ctx, ev, frase) => {
      const quando = agora(), t = newTurn(session, ctx, { quando, prompt: ev?.cleanedBody });
      store(Object.assign(t, { fim: quando, ok: false, motivo: "teto", frase }));
    }),
  };
}
