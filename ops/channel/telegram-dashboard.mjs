// The Telegram of agents working in the dashboard. The Developer (pipeline) chat and the Prospecting one run in the dashboard's Claude Code,
// not in the gateway (the same rule as ops/routines/in-chat.mjs). When the owner writes to one of their bots, the plugin hook
// (ops/agent/plugin/index.js) hands the message to the dashboard over this bridge, before the gateway model: the dashboard creates or touches the
// card through the same routes as the screen (site/server/telegram-dashboard.mjs) or runs the Prospecting turn with the same tools.
// Whoever is not the owner (collaborator) goes on through the gateway, as always. With the dashboard down, the bridge returns null and the gateway
// answers as before.
//
// The bridge is a dashboard loopback route (/api/canal/telegram) with a token. The dashboard writes { porta, token } in
// estado/canal-interno.json (0600) when it opens the port; the plugin reads it on every message. estado/ stays outside git and the agent does not read it.
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REVY, agenteDaEntrada, lerAgentes, pessoaDaEntrada, tipoDoAgente } from "../agent/agents.mjs";
import { moduloLigado } from "../common/client.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { lerPessoas } from "../people/person.mjs";
import { OPEN_SOURCE } from "../open-source/config.mjs";

export const TELEGRAM_CHANNEL_ROUTE = "/api/canal/telegram";
export const CHANNEL_LIMIT = 16 * 1024;
const channelFile = (root) => join(root, "estado", "canal-interno.json");

// The agent type that works on the dashboard through Telegram, with its module on: "desenvolvedor", "prospeccao", "open-source" or null.
export function dashboardAgentType(root, agent) {
  const type = tipoDoAgente(agent);
  if (type === "desenvolvedor") return moduloLigado("desenvolvedor", root) ? type : null;
  if (type === "prospeccao") return moduloLigado("prospeccao", root) ? type : null;
  // Always: the dashboard answers that it does not chat, without going through any model.
  if (type === OPEN_SOURCE) return type;
  return null;
}

// The gateway entry (`person--agent`) that goes to the dashboard: the person is the owner and the agent works in the dashboard. Otherwise null.
// Reads the registry on every call: changing the agent type or owner applies without restarting.
export function dashboardEntry(root, entry) {
  if (typeof entry !== "string" || !entry.includes("--")) return null;
  const pessoa = pessoaDaEntrada(entry), agente = agenteDaEntrada(entry);
  if (agente === REVY) return null;
  try {
    if (lerPessoas(root)[pessoa]?.dono !== true) return null;
    const agents = lerAgentes(root);
    if (!Object.hasOwn(agents, agente)) return null;
    const tipo = dashboardAgentType(root, agents[agente]);
    return tipo ? { pessoa, agente, tipo } : null;
  } catch {
    return null;
  }
}

/** The dashboard, on opening the port: a new token on every start. `host`: the address it listens on (::1 counts; otherwise 127.0.0.1). */
export function openInternalChannel(root, porta, token = randomBytes(32).toString("base64url"), host = "127.0.0.1") {
  const file = channelFile(root);
  gravarAtomico(file, JSON.stringify({ porta, token, ...(host === "::1" && { host: "::1" }) }) + "\n");
  if (process.platform !== "win32") { try { chmodSync(file, 0o600); } catch { /* the file stayed; only the mode did not */ } }
  return token;
}

export function readInternalChannel(root) {
  try {
    const d = JSON.parse(readFileSync(channelFile(root), "utf8"));
    return Number.isInteger(d?.porta) && d.porta > 0 && d.porta < 65536 && typeof d.token === "string" && d.token.length >= 32 ? d : null;
  } catch {
    return null;
  }
}

const callDashboard = async (channel, body, fetcher, timeoutMs) => {
  const r = await fetcher(`http://${channel.host === "::1" ? "[::1]" : "127.0.0.1"}:${channel.porta}${TELEGRAM_CHANNEL_ROUTE}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${channel.token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return r.ok ? r.json().catch(() => null) : null;
};

/**
 * The plugin side: hands the message to the dashboard. Returns { tratada, resposta?, manterProposta? } or null (dashboard down, old
 * token, error, or the message is not for the dashboard): with null the gateway goes on as before. `proposta`: the card proposal Dev made
 * in the previous reply (ops/channel/card-proposal.mjs); `manterProposta`: the dashboard asked which card the "sim" means, and the
 * proposal counts for the next message. Never throws.
 */
export async function deliverToDashboard({ raiz, entrada, texto, proposta = null, buscar = fetch, tempoMs = 25_000 }) {
  const channel = readInternalChannel(raiz);
  if (!channel || typeof texto !== "string" || !texto.trim()) return null;
  try {
    const d = await callDashboard(channel, { entrada, texto, ...(proposta && { proposta }) }, buscar, tempoMs);
    if (d?.tratada !== true) return null;
    return { tratada: true, ...(typeof d.resposta === "string" && d.resposta.trim() && { resposta: d.resposta }), ...(d.manterProposta === true && { manterProposta: true }) };
  } catch {
    return null;
  }
}

/** The dashboard note for Dev's prompt in the loose conversation (the cards in progress). "" if the dashboard does not answer. Never throws. */
export async function dashboardContext({ raiz, entrada, buscar = fetch, tempoMs = 3000 }) {
  const channel = readInternalChannel(raiz);
  if (!channel) return "";
  try {
    const d = await callDashboard(channel, { entrada, contexto: true }, buscar, tempoMs);
    return typeof d?.nota === "string" ? d.nota : "";
  } catch {
    return "";
  }
}
