// Telegram of the registry people (piece 4 of phase 2). Only applies with `isMultiPersonTelegramOn(raiz)`, except an agent's bot (`sendThroughAgentBot`), which depends only on the telegramAgentes module. The bot owner goes on through the usual path (`para: "dono"`). A message outside the conversation to another person goes through `sendToPersonOnTelegram`, which rereads the registry. `BRAIN_TELEGRAM_SAIDA` is the tests' fake transport: only inside estado/ and never in a .env.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { agenteDaEntrada, contaDoBot, lerAgentes, pessoaDaEntrada, REVY, variavelDoBot } from "../agent/agents.mjs";
import { agentesComBot } from "../agent/config.mjs";
import { moduloLigado } from "../common/client.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { dentroDeEstado } from "../common/util.mjs";
import { agentesDaPessoa, lerPessoas } from "../people/person.mjs";
import { telegramConfig, telegramOwner, sendTelegram } from "./telegram.mjs";

const validId = (id) => (Number.isSafeInteger(id) && id > 0 ? id : null);

// Read on every call: turning the module on applies without restarting the engine.
export function isMultiPersonTelegramOn(root) {
  try {
    return moduloLigado("telegramMultipessoa", root);
  } catch {
    return false;
  }
}

// The bot owner's id: first `dono: true` in registry order, like `telegramConfig`.
function ownerId(people) {
  const [, profile] = telegramOwner(people) ?? [];
  return validId(profile?.telegram?.id);
}

function readRegistry(root) {
  try { return lerPessoas(root); } catch { return null; }
}

function chatId(chat) {
  const m = /(\d+)$/.exec(String(chat));
  return m ? validId(Number(m[1])) : null;
}

// Who gets a message outside the conversation addressed to the person.
export function personTarget(root, pessoa) {
  const people = readRegistry(root);
  if (!people) return null;
  const profile = people[pessoa];
  if (!profile) return null;
  const id = validId(profile?.telegram?.id);
  if (isMultiPersonTelegramOn(root) && id != null && id !== ownerId(people)) return { pessoa, chat: id };
  return profile.dono && profile.telegram ? { para: "dono" } : null;
}

// Who gets a message outside the conversation tied to a Telegram conversation.
// The `chat` arrives as a number, digit text or text with a prefix.
export function conversationTarget(root, pessoa, chat) {
  if (!isMultiPersonTelegramOn(root)) return { para: "dono" };
  const id = chatId(chat);
  if (id == null) return null;
  const people = readRegistry(root);
  if (!people) return null;
  if (id === ownerId(people)) return { para: "dono" };
  const personId = validId(people[pessoa]?.telegram?.id);
  return personId != null && id === personId ? { pessoa, chat: id } : null;
}

// Tests' fake transport: writes the line and returns true. Without the variable, returns false and sending goes on through the API.
function writeToOutput(root, environment, line) {
  const outputFile = environment.BRAIN_TELEGRAM_SAIDA;
  if (!outputFile) return false;
  const path = resolve(outputFile);
  if (!dentroDeEstado(root, path)) throw new Error("BRAIN_TELEGRAM_SAIDA fora de estado/");
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify({ quando: new Date().toISOString(), ...line }) + "\n");
  return true;
}

// Sending to the person: rereads the registry and only sends if the module is on, their registered id is the `chat`
// and that chat is not the bot owner's. The caller never passes a free id.
export async function sendToPersonOnTelegram(root, { pessoa, chat }, texto, { ambiente = process.env, buscar } = {}) {
  const people = readRegistry(root);
  if (!people || !isMultiPersonTelegramOn(root)) throw new Error("destino do Telegram fora do cadastro");
  const personId = validId(people[pessoa]?.telegram?.id);
  if (personId == null || personId !== chat || chat === ownerId(people)) throw new Error("destino do Telegram fora do cadastro");
  if (writeToOutput(root, ambiente, { pessoa, chat, texto })) return;
  const cfg = telegramConfig(ambiente, people);
  if (!cfg) throw new Error("Telegram não configurado");
  await sendTelegram(cfg, { para: "pessoa", chat, texto }, buscar ? { buscar } : undefined);
}

// The gateway account (agente-<id>) of the bot of the entry's agent, so the out-of-turn reply goes out through the same bot of the conversation.
// Follows montarConfig (ops/agent/config.mjs): the entry's account and binding only exist with the telegramAgentes module, an owner
// with Telegram, the agent in agentesComBot (bot in the registry, token in .env, no repeated bot) and the entry's person with Telegram and
// access to the agent. Otherwise, null: never names an account the gateway does not have. Revy is also null (default account).
export function telegramAccountOfEntry(root, entry) {
  if (typeof entry !== "string" || !entry.includes("--")) return null;
  const agent = agenteDaEntrada(entry), person = pessoaDaEntrada(entry);
  if (agent === REVY) return null;
  try {
    if (!moduloLigado("telegramAgentes", root)) return null;
    const people = lerPessoas(root);
    const owner = Object.keys(people).sort().find((p) => people[p]?.dono === true);
    if (!owner || !people[owner].telegram || !Object.hasOwn(people, person) || !people[person]?.telegram) return null;
    const agents = lerAgentes(root);
    if (!agentesDaPessoa(people[person], agents).includes(agent)) return null;
    return agentesComBot(agents, lerVariaveis(root), () => {}).includes(agent) ? contaDoBot(agent) : null;
  } catch {
    return null;
  }
}

// Sending through the bot of the entry's agent (conversation with its bot). Rereads the registry and only sends to the registered id of the entry's
// person, with the bot token in .env: never through Revy's. Works with telegramMultipessoa off, because the agent's bot
// talks to whoever uses the agent without it. The owner also talks to the bot, so their chat counts for their entry.
export async function sendThroughAgentBot(root, { entrada, chat }, texto, { ambiente = process.env, buscar, cru = false, botoes = null } = {}) {
  if (!telegramAccountOfEntry(root, entrada)) throw new Error("bot do agente desligado");
  const people = readRegistry(root);
  const pessoa = pessoaDaEntrada(entrada);
  const personId = validId(people?.[pessoa]?.telegram?.id);
  if (personId == null || String(chat) !== String(personId)) throw new Error("destino do Telegram fora do cadastro");
  if (writeToOutput(root, ambiente, { pessoa, entrada, chat: personId, texto, ...(botoes && { botoes }) })) return;
  let token;
  try { token = lerVariaveis(root)[variavelDoBot(agenteDaEntrada(entrada))]?.trim(); } catch { token = undefined; }
  if (!token) throw new Error("bot do agente sem token no .env");
  await sendTelegram({ token }, { para: "pessoa", chat: personId, texto, ...(cru && { cru }), ...(botoes && { botoes }) }, buscar ? { buscar } : undefined);
}
