// What the owner's Telegram conversation with a dashboard agent remembers (estado/telegram-cards.json, outside git):
// - `foco[agent]`: the card being talked about now (that of the last notification sent by the bot, or the last the owner created or
//   touched there) and when. The next message goes to it (site/server/telegram-dashboard.mjs).
// - `cards[number]`: the card whose last message from the owner came from Telegram. The speeches answering the owner and the card
//   questions go there too. A message from the owner through the dashboard removes the mark: the reply stays where they wrote last.
// - `conversas[agent]`: the day's Prospecting conversation over Telegram ({ id, dia }).
// A broken file counts as empty; writing is atomic. Only the dashboard writes here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gravarAtomico } from "../common/util.mjs";

const cardsFile = (root) => join(root, "estado", "telegram-cards.json");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function read(root) {
  try {
    const d = JSON.parse(readFileSync(cardsFile(root), "utf8"));
    return { foco: isObject(d?.foco) ? d.foco : {}, cards: isObject(d?.cards) ? d.cards : {}, conversas: isObject(d?.conversas) ? d.conversas : {} };
  } catch {
    return { foco: {}, cards: {}, conversas: {} };
  }
}
const write = (root, d) => gravarAtomico(cardsFile(root), JSON.stringify(d) + "\n");
const validNumber = (n) => Number.isSafeInteger(n) && n > 0;

/** The agent's focused card: { numero, quando } or null. */
export function readFocus(root, agent) {
  const f = read(root).foco[agent];
  return f && validNumber(f.numero) && Number.isFinite(f.quando) ? { numero: f.numero, quando: f.quando } : null;
}

export function setFocus(root, agent, numero, now = Date.now()) {
  if (typeof agent !== "string" || !agent || !validNumber(numero)) return;
  const d = read(root);
  d.foco[agent] = { numero, quando: now };
  write(root, d);
}

/** The owner's last message to the card came from Telegram. */
export function linkCard(root, number, now = Date.now()) {
  if (!validNumber(number)) return;
  const d = read(root);
  d.cards[String(number)] = { quando: now };
  write(root, d);
}

/** The owner wrote to the card through the dashboard: replies stay on the dashboard. */
export function unlinkCard(root, number) {
  if (!validNumber(number)) return;
  const d = read(root);
  if (!Object.hasOwn(d.cards, String(number))) return;
  delete d.cards[String(number)];
  write(root, d);
}

export const isCardLinked = (root, number) => validNumber(number) && Object.hasOwn(read(root).cards, String(number));

/** The agent's conversation of the day ({ id, dia }) over Telegram, or null if there is none for this day. */
export function conversationOfDay(root, agent, day) {
  const c = read(root).conversas[agent];
  return c && c.dia === day && typeof c.id === "string" ? c.id : null;
}

export function storeConversationOfDay(root, agent, dia, id) {
  const d = read(root);
  d.conversas[agent] = { id, dia };
  write(root, d);
}
