// The row per reply (turns.mjs) of what runs in Claude Code (site/server/claude-code.mjs): chat, card stage, routine and
// summary. Whoever runs the turn sends the same events that go to the steps and what `claude` spent; the row goes out at the end, with nobody
// waiting for it. The raw CLI text picks the reason word and is not stored.
import { ehClaudeCodeOpencode, PROVEDORES_CLAUDE_CODE } from "../agent/model.mjs";
import { ficouSemSim } from "../claude-code/approval-wait.mjs";
import { custoDaChamada } from "../operations/spending.mjs";
import { createCollector, REASON_SENTENCES, failureReason, recordTurn } from "./turns.mjs";

// What falhaDoClaude already knows of the failure. `outro` is decided by the raw text.
const REASON_OF_TYPE = { chave: "login", login: "login", modelo: "modelo" };
const FIELDS = ["entrada", "saida", "cacheLido", "cacheEscrito"];

// The name the price table knows the model by (that of the OpenCode key), or null on the Claude subscription.
export const priceRef = (model) => (ehClaudeCodeOpencode(model) ? `opencode-go/${PROVEDORES_CLAUDE_CODE[model].modelo}` : null);
// Dollars of what a process spent; null on the subscription and on a model without price.
export function usageCost(model, g) {
  const ref = priceRef(model);
  return ref && g ? custoDaChamada(ref, { input: g.entrada, output: g.saida, cacheRead: g.cacheLido, cacheWrite: g.cacheEscrito }) : null;
}

/**
 * `base`: { pessoa, agente, canal, modelo, sessao, conversa, rotina, card, etapa }. `canal: null` does not write (the probe).
 */
export function createClaudeTurn({ raiz, base, agora = Date.now, registrar = (t) => recordTurn(raiz, t) }) {
  let quando = null, end = null, collector = null, tokens = null, custo = null, why = null, resultado = "ok", forgotten = false, hasStart = false;
  const begin = (t) => { quando = t; collector = createCollector({ inicio: t, naoEErro: (e) => ficouSemSim(e.saida) }); };
  const safely = (fn) => (...a) => { try { fn(...a); } catch { /* observing never takes down the turn */ } };

  // Why it failed: what whoever ran the turn already said; otherwise, the error. The sentence only goes when it was written for the person.
  function readFailure(failure, thrown) {
    if (why) return why;
    const raw = String((thrown ? failure?.message : failure?.erro) ?? "");
    if (failure?.limite || failure?.status === 429) return { motivo: "limite", frase: failure.status === 429 ? raw : null };
    if (failure?.paraODono === true) return { motivo: failure.status === 503 ? "login" : failureReason(raw), frase: raw };
    return { motivo: failureReason(raw), frase: null };
  }

  return {
    // The turn was accepted. The time that counts is the steps' `inicio` line, when it comes.
    abrir: safely((t = agora()) => { if (quando === null) begin(t); }),
    evento: safely((e, t = agora()) => {
      if (e?.tipo === "inicio") { hasStart = true; return begin(t); }
      // The second side of the review goes into the already open block, without its own `inicio`: a moment later, so it is not the same row.
      if (e?.tipo === "etapa" && !hasStart) return begin(t + 1);
      if (e?.tipo === "fim") end = t;
      collector?.evento(e, t);
    }),
    // A `claude` process of the turn ended (the result, or its error).
    gastou: safely((r) => {
      const g = r?.gasto;
      if (!g || !FIELDS.some((k) => g[k] > 0)) return;
      tokens ??= Object.fromEntries(FIELDS.map((k) => [k, 0]));
      for (const k of FIELDS) tokens[k] += g[k] > 0 ? g[k] : 0;
      const c = usageCost(base.modelo, g);
      if (Number.isFinite(c)) custo = (custo ?? 0) + c;
    }),
    // The failure already read by falhaDoClaude ({ tipo, frase }), with its raw text.
    porque: safely(({ tipo, frase }, raw) => { why = { motivo: REASON_OF_TYPE[tipo] ?? failureReason(raw), frase }; }),
    // It was not a reply: the session that vanished, and that the caller starts again.
    esquecer: () => { forgotten = true; },
    acabou: safely((r) => {
      if (r?.parado) resultado = "parado";
      else if (r?.limite || r?.erro) { resultado = "falhou"; why = readFailure(r, false); }
    }),
    falhou: safely((e) => {
      if (e?.cancelado || e?.status === 499) { resultado = "parado"; return; }
      // A refusal is not a reply: the agent is busy, or the request did not even pass the door. No login or no key, yes: the person got no answer.
      if (e?.status === 409 || (quando === null && !(e?.paraODono === true || e?.status === 429))) { forgotten = true; return; }
      resultado = "falhou"; why = readFailure(e, true);
    }),
    gravar: safely(() => {
      if (forgotten || !base.canal) return;
      if (quando === null) begin(agora());
      const duracaoMs = Math.max(0, (end ?? agora()) - quando), motivo = resultado === "falhou" ? why?.motivo ?? "outro" : null;
      Promise.resolve(registrar({
        ...base, motor: "claude-code", quando, duracaoMs, primeiraMs: collector.primeira() ?? (resultado === "ok" ? duracaoMs : null), ...(tokens ?? collector.tokens() ?? {}), custo,
        ferramentas: collector.ferramentas(), resultado, motivo, erro: motivo && (why?.frase || REASON_SENTENCES[motivo]),
      })).catch(() => {});
    }),
  };
}
