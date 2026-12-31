// WhatsApp channel of the registry people (piece 3 of phase 2). Only applies with `isRevyWhatsappOn(raiz)`. Every engine send over WhatsApp goes through `sendWhatsapp`. `BRAIN_WHATSAPP_SAIDA` is the tests' fake transport: only inside estado/ and never in a .env.
// The number form WhatsApp uses for each person. An old Brazilian mobile account is still
// identified without the ninth digit (+55 51 0000-0001), and sending to the form with 9 is accepted and reaches
// nobody (measured on 24 Oct 2026). WhatsApp does not say which form exists, so the plugin
// notes the one that arrived in a message and sending uses it. Lives in the profile state, outside the repo.
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { moduloLigado } from "../common/client.mjs";
import { ambienteComRaizes, scriptDoMotor } from "../common/roots.mjs";
import { dentroDeEstado, gravarAtomico } from "../common/util.mjs";
import { agentesDaPessoa, lerPessoas } from "../people/person.mjs";
import { REVY, lerAgentes, tipoDoAgente } from "../agent/agents.mjs";

export function numberForms(number) {
  const m = /^\+55(\d{2})9(\d{8})$/.exec(number);
  return m ? [number, `+55${m[1]}${m[2]}`] : [number];
}

// ---- Number form ----

const numbersFile = (stateFolder) => join(stateFolder, "whatsapp-numeros.json");

function read(stateFolder) {
  try { const d = JSON.parse(readFileSync(numbersFile(stateFolder), "utf8")); return d && typeof d === "object" ? d : {}; } catch { return {}; }
}

// Notes the form of `remetente` if it is one of the forms of someone's number in the registry. Returns whether it changed.
export function noteNumber(stateFolder, people, sender) {
  const r = String(sender ?? "");
  if (!/^\+\d{10,15}$/.test(r)) return false;
  const number = Object.values(people ?? {}).map((p) => p?.numero).find((n) => typeof n === "string" && numberForms(n).includes(r));
  if (!number) return false;
  const current = read(stateFolder);
  if ((current[number] ?? number) === r) return false;
  const updated = { ...current };
  if (r === number) delete updated[number]; else updated[number] = r;
  gravarAtomico(numbersFile(stateFolder), JSON.stringify(updated, null, 2) + "\n");
  return true;
}

export function sendingNumber(stateFolder, number) {
  return read(stateFolder)[number] ?? number;
}

// ---- Predicate and sending ----

const NUMBER = /^\+[1-9]\d{7,14}$/;

// Slugs with a number in the registry, in registry order.
export function peopleWithWhatsapp(people) {
  return Object.entries(people ?? {})
    .filter(([, p]) => typeof p?.numero === "string" && NUMBER.test(p.numero))
    .map(([person]) => person);
}

// The Revy channel (the gateway's default account). Read on every call: turning on the module or registering a number applies without
// restarting the engine. Every engine send without an account goes out through it, so whoever sends without an account checks this one, not the agent one.
export function isRevyWhatsappOn(root) {
  try {
    return moduloLigado("whatsapp", root) && peopleWithWhatsapp(lerPessoas(root)).length > 0;
  } catch {
    return false;
  }
}

// ---- One number per agent ----
// Revy stays on the default account ("default", the usual session folder). Another agent gets the account agente-<id>, turned on by
// `whatsapp: true` on its sheet. A pipeline or prospecting agent does not get in: it does not work over WhatsApp.
export const DEFAULT_ACCOUNT = "default";
export const whatsappAccount = (agent) => (agent === REVY ? DEFAULT_ACCOUNT : `agente-${agent}`);
export const isWhatsappOnSheet = (sheet) => sheet?.whatsapp === true && tipoDoAgente(sheet) === "comum";

// Pure. The agent accounts that go into the gateway: sheet with WhatsApp on, an owner in the registry and someone with a number
// among those who use the agent (owner first). `usam` is the list of who may write, as in the agent's Telegram bot.
export function agentAccounts(people, agents) {
  const names = Object.keys(people ?? {}).sort();
  const owner = names.find((p) => people[p]?.dono === true);
  if (!owner) return [];
  const registry = Object.fromEntries(Object.entries(agents ?? {}).filter(([id]) => !id.startsWith("__")));
  const withNumber = new Set(peopleWithWhatsapp(people));
  return Object.keys(registry).sort().filter((a) => a !== REVY && isWhatsappOnSheet(registry[a])).flatMap((agente) => {
    const usam = [owner, ...names.filter((p) => p !== owner)].filter((p) => withNumber.has(p) && agentesDaPessoa(people[p], registry).includes(agente));
    return usam.length ? [{ agente, conta: whatsappAccount(agente), usam }] : [];
  });
}

// Is an agent's WhatsApp on the gateway? Revy is the usual channel; the others, `agentAccounts`.
export function isAgentWhatsappOn(root, agent) {
  if (agent === REVY) return isRevyWhatsappOn(root);
  try { return agentAccounts(lerPessoas(root), lerAgentes(root)).some((c) => c.agente === agent); } catch { return false; }
}

// Any WhatsApp on the gateway, Revy's or an agent's: history, sessions and each person's field.
export function isAnyWhatsappOn(root) {
  if (isRevyWhatsappOn(root)) return true;
  try { return agentAccounts(lerPessoas(root), lerAgentes(root)).length > 0; } catch { return false; }
}

// The account of a person--agent entry whose WhatsApp is on the gateway and that the person uses; null for Revy (default account,
// without --account, as always) and for an agent outside the gateway. Whoever gets null in an agent conversation sends nothing:
// never through Revy's number.
export function whatsappAccountOfEntry(root, entry) {
  const i = typeof entry === "string" ? entry.indexOf("--") : -1;
  if (i < 0) return null;
  const person = entry.slice(0, i), agent = entry.slice(i + 2);
  try { return agentAccounts(lerPessoas(root), lerAgentes(root)).find((c) => c.agente === agent && c.usam.includes(person))?.conta ?? null; } catch { return null; }
}

export async function sendWhatsapp({ chat, conta }, texto, { raiz, env = process.env, executar = execFile } = {}) {
  const outputFile = env.BRAIN_WHATSAPP_SAIDA;
  if (outputFile) {
    const path = resolve(outputFile);
    if (!dentroDeEstado(raiz, path)) throw new Error("BRAIN_WHATSAPP_SAIDA fora de estado/");
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify({ quando: new Date().toISOString(), chat, ...(conta && { conta }), texto }) + "\n");
    return;
  }
  await new Promise((ok, reject) => {
    executar("bash", [scriptDoMotor("ops/agent/gateway.sh", { barra: true }), "message", "send", "--channel", "whatsapp", "--target", chat, "--message", texto, ...(conta ? ["--account", conta] : [])], { cwd: raiz, env: { ...ambienteComRaizes(raiz), BRAIN_CONFIG_GERAR: "0" }, timeout: 180_000 }, (err) => (err ? reject(err) : ok()));
  });
}
