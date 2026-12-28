// Looks after Telegram conversations (and WhatsApp ones, with the channel on) without waiting for the next message (fast timer step):
// clears the one idle for more than 2 h (and tells the person), compacts the one past 400 thousand tokens and restarts that of an agent that lost
// a project (what it already read is in it).
// Reads the OpenClaw SQLite read only; the gateway is what clears and compacts.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { arquivoSessoesGuarda } from "../common/paths.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { vencerDaConversa } from "../approval/approval.mjs";
import { agenteDaEntrada, entradasDasPessoas, pessoaDaEntrada } from "../agent/agents.mjs";
import { JANELA_DE_COMPACTACAO } from "../agent/model.mjs";
import { anotarPerdas } from "../company/lost-project.mjs";
import { deslocamento } from "../common/timezone.mjs";
import { noIdiomaDe, tx } from "../common/text.mjs";

export const IDLE_MS = 2 * 3_600_000;
// The same point for every agent (model.mjs): above 400 thousand tokens the channel conversation is compacted.
export const TOKEN_LIMIT = JANELA_DE_COMPACTACAO;
export const IDLE_NOTICE = "Nossa conversa ficou parada por 2 horas, então comecei uma nova. Para começar do zero a qualquer hora, mande /new.";
export const EXPIRED_REQUEST_NOTICE = 'O pedido que esperava o seu "sim" venceu; se ainda quiser, é só pedir de novo.';
const TELEGRAM_KEY = /^agent:([a-z0-9_-]+):telegram:direct:(\d+)$/;
const WHATSAPP_KEY = /^agent:([a-z0-9_-]+):whatsapp:direct:(\+\d{10,15})$/;

// Pure: what to do with each conversation. Clearing wins over compacting. The guard prevents repeating the action
// while lastInteractionAt is the same (totalTokens only changes on the next model call).
// `perdas`: { <agent>: when it lost a project }. A session that started after that (a reset also starts it) goes on.
export function decide({ sessoes, guarda, agora, perdas = {} }) {
  const result = [];
  for (const s of sessoes) {
    const tg = TELEGRAM_KEY.exec(s.chave);
    const m = tg ?? WHATSAPP_KEY.exec(s.chave);
    if (!m || !Number.isFinite(s.lastInteractionAt)) continue;
    const done = guarda[s.chave] ?? {};
    const destination = tg ? { canal: "telegram", chat: m[2] } : { canal: "whatsapp", numero: m[2] };
    const base = { chave: s.chave, pessoa: m[1], ...destination, sessionId: s.sessionId, lastInteractionAt: s.lastInteractionAt };
    const lostAt = perdas[agenteDaEntrada(m[1])];
    if (lostAt && !(s.comecou > lostAt)) {
      result.push({ ...base, acao: "recomecar", avisar: false });
      continue;
    }
    if (agora - s.lastInteractionAt > IDLE_MS) {
      if (s.temMensagemDepoisDoReset && done.limpaEm !== s.lastInteractionAt) {
        const hour = new Date(agora + deslocamento(agora)).getUTCHours();
        result.push({ ...base, acao: "limpar", avisar: hour >= 8 && hour < 22 });
      }
      continue;
    }
    if (s.totalTokens > TOKEN_LIMIT && done.compactadaEm !== s.lastInteractionAt) result.push({ ...base, acao: "compactar", avisar: false });
  }
  return result;
}

// A person's conversations in the `canais` (default: Telegram only). `temMensagemDepoisDoReset`: there is a user message after the last
// reset event of the current session (an empty session after reset or /new has nothing to clear).
// The transcript only grows (OpenClaw reuses the session id on each reset), so it is only read
// for the conversation that is a candidate to clear: idle for more than 2 h and not yet cleared at that lastInteractionAt.
export function readSessions(sqliteFile, { abrir, descomprimir, guarda = {}, agora = Date.now(), canais = ["telegram"] }) {
  const db = abrir(sqliteFile);
  try {
    const filter = canais.filter((c) => c === "telegram" || c === "whatsapp").map((c) => `session_key like 'agent:%:${c}:direct:%'`).join(" or ") || "0";
    const nodes = db.prepare(`select session_key, current_session_id, entry_json, last_interaction_at from session_nodes where ${filter}`).all();
    const events = db.prepare("select event_json, event_zstd from transcript_events where session_id = ? order by seq");
    const result = [];
    for (const n of nodes) {
      let entry = {};
      try { entry = JSON.parse(n.entry_json) ?? {}; } catch {}
      const sessionId = String(entry.sessionId ?? n.current_session_id ?? "");
      const lastAt = Number(entry.lastInteractionAt ?? n.last_interaction_at);
      const candidate = agora - lastAt > IDLE_MS && guarda[n.session_key]?.limpaEm !== lastAt;
      let after = false;
      for (const l of candidate ? events.all(sessionId) : []) {
        let e;
        try { e = JSON.parse(l.event_json ?? descomprimir(l.event_zstd).toString("utf8")); } catch { continue; }
        if (e?.type === "reset") after = false;
        else if (e?.type === "message" && e.message?.role === "user") after = true;
      }
      result.push({ chave: n.session_key, sessionId, lastInteractionAt: lastAt, totalTokens: Number(entry.totalTokens ?? 0), temMensagemDepoisDoReset: after, ...(Number.isFinite(entry.sessionStartedAt) && { comecou: entry.sessionStartedAt }) });
    }
    return result;
  } finally {
    db.close();
  }
}

// Reads, decides and executes. A failure in one conversation goes to `falhas` and does not stop the others.
// `enviar` receives `{ para: "dono", texto }` (sendTelegram shape, ops/channel/telegram.mjs) on Telegram and
// `{ canal: "whatsapp", numero, texto }` on WhatsApp: the notice goes to the conversation that was cleared. With `telegramPorPessoa`
// (telegramMultipessoa, piece 4) the Telegram one takes `{ canal: "telegram", pessoa, chat, texto }`. The conversation with an agent's bot
// always takes `{ canal: "telegram", pessoa, entrada, chat, texto }`.
// Cleanup: reset first (if it fails, nothing else), then expires the requests, notifies and writes the guard.
// `so`: only the decisions of that action (the dashboard restarts conversations the moment the owner removes a project).
export async function tendSessions({ raiz, agora = Date.now(), pessoas, estado, abrir, descomprimir, chamar, enviar, registro, lerSessoes: read = readSessions, canais = ["telegram"], telegramPorPessoa = false, so = null }) {
  const file = arquivoSessoesGuarda(raiz);
  const guarda = lerJson(file, {}) ?? {};
  const limpas = [], compactadas = [], falhas = [];
  const sessions = [];
  for (const pessoa of entradasDasPessoas(pessoas, estado)) {
    const sqlite = join(estado, "agents", pessoa, "agent", "openclaw-agent.sqlite");
    if (!existsSync(sqlite)) continue;
    try { sessions.push(...read(sqlite, { abrir, descomprimir, guarda, agora, canais })); } catch (err) { falhas.push({ pessoa, causa: err.message }); }
  }
  let perdas = {};
  try { perdas = anotarPerdas(raiz, agora); } catch (err) { falhas.push({ causa: `projetos dos agentes: ${err.message}` }); }
  // d.pessoa is the gateway entry (the calls' agentId); approval and notice are the person's.
  for (const d of decide({ sessoes: sessions.filter((s) => pessoas.includes(pessoaDaEntrada(s.chave.split(":")[1]))), guarda, agora, perdas }).filter((x) => canais.includes(x.canal) && (!so || x.acao === so))) {
    try {
      if (d.acao === "compactar") {
        await chamar("sessions.compact", { key: d.chave, agentId: d.pessoa });
        compactadas.push(d.chave);
        guarda[d.chave] = { ...guarda[d.chave], compactadaEm: d.lastInteractionAt };
      } else {
        // The gateway only accepts reason "new" or "reset" (SessionsResetParamsSchema, OpenClaw 2026.9.9).
        await chamar("sessions.reset", { key: d.chave, agentId: d.pessoa, reason: "reset", expectedSessionId: d.sessionId });
        limpas.push(d.chave);
        // Reset done: from here on any failure still writes the guard, so as not to clear twice.
        guarda[d.chave] = { ...guarda[d.chave], limpaEm: d.lastInteractionAt };
        const expired = registro ? await vencerDaConversa(registro, d.pessoa, d.chave, agora).catch(() => 0) : 0;
        if (d.avisar) {
          // Conversation with an agent's bot (person--agent entry): the notice takes the entry and goes out through the same bot, with or without
          // telegramPorPessoa. It never goes to the owner's private chat through the Revy bot.
          const telegram = d.pessoa.includes("--") ? { canal: "telegram", pessoa: pessoaDaEntrada(d.pessoa), entrada: d.pessoa, chat: d.chat }
            : telegramPorPessoa ? { canal: "telegram", pessoa: pessoaDaEntrada(d.pessoa), chat: d.chat } : { para: "dono" };
          // On WhatsApp, the conversation with an agent's number takes the entry: the notice goes out through its account.
          const whatsapp = { canal: "whatsapp", numero: d.numero, ...(d.pessoa.includes("--") ? { pessoa: pessoaDaEntrada(d.pessoa), entrada: d.pessoa } : {}) };
          await enviar({ ...(d.canal === "whatsapp" ? whatsapp : telegram), texto: noIdiomaDe(d.pessoa, () => (expired ? `${tx(IDLE_NOTICE)}\n${tx(EXPIRED_REQUEST_NOTICE)}` : tx(IDLE_NOTICE))) }).catch((err) => { falhas.push({ chave: d.chave, causa: `aviso: ${err.message}` }); });
        }
      }
    } catch (err) {
      falhas.push({ chave: d.chave, causa: err.message });
    }
  }
  if (limpas.length || compactadas.length) gravarAtomico(file, JSON.stringify(guarda, null, 2) + "\n");
  return { limpas, compactadas, falhas };
}
