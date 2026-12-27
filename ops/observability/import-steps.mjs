// Once per installation: the replies from before the `turnos` table existed, read from the step files, so the Monitor screen is not
// born empty. Runs in the background, after the dashboard opens, one file at a time and with pauses.
//
// Only what has a certain owner goes in: the conversation in the database, or the session the gateway links to a person on Telegram, WhatsApp
// or to another agent. The old file does not say model, cost or why it failed: they stay null, and the reason is `outro`.
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { agenteDaEntrada, idDaEntrada, pessoaDaEntrada, REVY } from "../agent/agents.mjs";
import { nomeDoArquivo } from "../agent/steps.mjs";
import { ficouSemSim } from "../claude-code/approval-wait.mjs";
import { arquivoCronsLog, arquivoTurnosImportados } from "../common/paths.mjs";
import { linhas } from "../common/lines.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { estadoDoOpenClaw } from "../operations/spending.mjs";
import { createCollector, RETENTION_DAYS, turnsOf } from "./turns.mjs";
import { turnOrigin } from "./gateway-turns.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINES_PER_BREATH = 500;

// The finished replies of a step file, in order: { quando, fim, ok, motor, etapa, sistema, coletor }. A crooked or
// cut line is skipped, and the reply left without `fim` (the process died) does not go in.
export async function readReplies(file, { folego = async () => {} } = {}) {
  const finished = [];
  let current = null, continued = false, n = 0;
  const open = (e) => ({ quando: e.t, run: e.run ?? null, motor: Object.hasOwn(e, "run") ? "openclaw" : "claude-code", etapa: null, sistema: continued, coletor: createCollector({ inicio: e.t, naoEErro: (x) => ficouSemSim(x.saida) }) });
  for await (const line of linhas(createReadStream(file))) {
    if (++n % LINES_PER_BREATH === 0) await folego();
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== "object" || !Number.isFinite(e.t)) continue;
    if (e.tipo === "inicio") {
      const last = finished.at(-1);
      // The dashboard restarted midway and ran the same turn again: the reply is one, from the first start.
      if (current?.retomada) { current.retomada = false; continue; }
      // The same reply retried by the gateway (the same run).
      if (e.run && last?.run === e.run) { current = finished.pop(); continue; }
      current = open(e); continued = false;
    } else if (e.tipo === "mais") continued = true; // the round that goes on with the work on its own is not another reply to the person
    else if (!current) continue;
    else if (e.tipo === "retomada") current.retomada = true;
    else if (e.tipo === "etapa") current.etapa ??= e.etapa;
    else if (e.tipo === "fim") { finished.push(Object.assign(current, { fim: e.t, ok: e.ok !== false })); current = null; }
    else current.coletor.evento(e, e.t);
  }
  return finished;
}

// The conversations a routine opened: conversation -> routine id (estado/crons.log).
function routinesByConversation(root) {
  const found = new Map();
  let text = "";
  try { text = readFileSync(arquivoCronsLog(root), "utf8"); } catch { return found; }
  for (const line of text.split("\n")) {
    try { const l = JSON.parse(line); if (typeof l?.id === "string" && UUID.test(l.conversa)) found.set(l.conversa.toLowerCase(), l.id); } catch { /* crooked line */ }
  }
  return found;
}

// The sessions the gateway knows: step file name -> { sessao, entrada, chave, canal }. Read only; without its database, nothing.
export async function gatewaySessions(stateFolder) {
  const found = new Map();
  let entries = [], DatabaseSync;
  try { entries = readdirSync(join(stateFolder, "agents")); ({ DatabaseSync } = await import("node:sqlite")); } catch { return found; }
  for (const entrada of entries) {
    let db = null;
    try {
      db = new DatabaseSync(join(stateFolder, "agents", entrada, "agent", "openclaw-agent.sqlite"), { readOnly: true });
      for (const l of db.prepare("select session_id, session_key, channel from session_windows").all()) {
        if (typeof l.session_id === "string" && typeof l.session_key === "string") found.set(nomeDoArquivo(l.session_id), { sessao: l.session_id, entrada, chave: l.session_key, canal: l.channel });
      }
    } catch { /* agent without database, or the database in use: stays without its own */ } finally { try { db?.close(); } catch { /* already closed */ } }
  }
  return found;
}

const readMark = (root) => { try { return JSON.parse(readFileSync(arquivoTurnosImportados(root), "utf8")); } catch { return null; } };

/**
 * `consultar(sql, values)`: the dashboard database. Returns how many rows went in, or null if it was not the time (already done, no database).
 * The cut (only what is older than the first row written live goes in) is kept on disk before starting: a dashboard that
 * restarts midway goes on with the same, and the repeated row does not go in again.
 */
export async function importSteps({ raiz, consultar, estado = estadoDoOpenClaw(), turnos = turnsOf(raiz), agora = Date.now, pausaMs = 25, sessoes = gatewaySessions }) {
  const mark = readMark(raiz);
  if (!turnos || mark?.feito) return null;
  const corte = Number.isFinite(mark?.corte) ? mark.corte : (await turnos.maisVelho()) ?? agora();
  const writeMark = (feito, count) => gravarAtomico(arquivoTurnosImportados(raiz), JSON.stringify({ corte, feito, ...(feito && { linhas: count, quando: new Date(agora()).toISOString() }) }) + "\n");
  writeMark(false);
  const conversations = new Map((await consultar("select id, pessoa, agente from conversas where canal = 'painel'")).rows.map((c) => [String(c.id).toLowerCase(), c]));
  const cards = new Map((await consultar("select numero, conversa, pessoa, agente from esteira_cards")).rows.map((c) => [String(c.conversa).toLowerCase(), c]));
  const routines = routinesByConversation(raiz), gateway = await sessoes(estado);
  const folego = () => new Promise((r) => { setTimeout(r, pausaMs); });
  const folder = join(estado, "passos"), oldest = agora() - RETENTION_DAYS * 86_400_000;
  let names = [], imported = 0;
  try { names = readdirSync(folder).filter((n) => n.endsWith(".jsonl")); } catch { /* there were never steps */ }

  // Whose file it is, and through where each of its replies was requested. null: cannot know.
  function ownerOf(name) {
    const card = cards.get(name), conversation = conversations.get(name), session = gateway.get(name);
    if (card) return { sessao: name, pessoa: card.pessoa, agente: card.agente, origem: (r) => ({ canal: r.etapa ? "fabrica" : "painel", conversa: name, card: r.etapa ? Number(card.numero) : null, etapa: r.etapa }) };
    if (conversation) {
      const agente = conversation.agente ?? REVY, entrada = idDaEntrada(conversation.pessoa, agente), rotina = routines.get(name);
      // The routine opens the conversation: the first reply is its own, and the rest is the person continuing.
      return { sessao: name, pessoa: conversation.pessoa, agente, origem: (r, i) => (rotina && i === 0 ? { canal: "rotina", conversa: name, rotina } : { ...turnOrigin({ raiz, entrada, sessao: name, chave: `agent:${entrada}:explicit:${name}` }), conversa: name }) };
    }
    if (!session) return null;
    const origin = turnOrigin({ raiz, entrada: session.entrada, sessao: session.sessao, chave: session.chave, canalDoCtx: session.canal });
    // Dashboard session outside the database: deleted conversation, eval or old routine. Cannot say which.
    return origin.canal === "painel" ? null : { sessao: session.sessao, pessoa: pessoaDaEntrada(session.entrada), agente: agenteDaEntrada(session.entrada), origem: () => origin };
  }

  for (const file of names) {
    const name = file.slice(0, -".jsonl".length), owner = ownerOf(name.toLowerCase()) ?? ownerOf(name);
    if (!owner) continue;
    await folego();
    let replies = [];
    try { if (statSync(join(folder, file)).mtimeMs < oldest) continue; replies = await readReplies(join(folder, file), { folego }); } catch { continue; }
    for (const [i, r] of replies.entries()) {
      if (r.quando >= corte || r.quando < oldest) continue;
      const origin = owner.origem(r, i);
      try {
        if (await turnos.registrar({
          quando: r.quando, sessao: owner.sessao, pessoa: owner.pessoa, agente: owner.agente ?? REVY, ...origin, ...(r.sistema && origin.canal !== "fabrica" && { canal: "sistema" }), motor: r.motor,
          duracaoMs: Math.max(0, r.fim - r.quando), primeiraMs: r.coletor.primeira(), ...(r.coletor.tokens() ?? {}), ferramentas: r.coletor.ferramentas(), resultado: r.ok ? "ok" : "falhou", motivo: "outro",
        })) imported++;
      } catch (e) { if (e?.status === 503) throw e; /* the database went down: the next start continues; crooked line: go on */ }
    }
  }
  writeMark(true, imported);
  return imported;
}
