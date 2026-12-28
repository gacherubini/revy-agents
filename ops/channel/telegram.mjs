// Sending through the Telegram Bot API (routines, alerts and the owner's approval questions)
// and messages to each person's private chat (piece 4).
// Pure: no network of its own, `buscar` (fetch) comes in by injection. The token never appears in an error.
import { randomBytes } from "node:crypto";

const API = "https://api.telegram.org";
export const TELEGRAM_LIMIT = 4096;

// The first owner in registry order (the bot owner), with slug and profile; undefined if there is none.
export function telegramOwner(people) {
  return Object.entries(people ?? {}).find(([, p]) => p?.dono);
}

// Owner config (the person with `dono: true` in config/pessoas.json). null if the token or `telegram` is missing.
// `grupo` and `topicos` are optional: without them, only "dono" sends.
export function telegramConfig(environment = process.env, people = {}) {
  const token = environment.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  const [, owner] = telegramOwner(people) ?? [];
  const tg = owner?.telegram;
  if (!tg) return null;
  return { token, dono: tg.id, grupo: tg.grupo, topicos: { ...tg.topicos } };
}

// Splits the text at the last space/line break before the limit; a word longer than the limit is cut by force.
export function splitText(text, max = TELEGRAM_LIMIT) {
  if (text.length <= max) return text ? [text] : [];
  const parts = [];
  let rest = text.trimStart();
  while (rest.length > max) {
    const chunk = rest.slice(0, max + 1);
    const space = chunk.search(/\s\S*$/);
    let cut = space > 0 ? space : max;
    if (space <= 0 && /[\ud800-\udbff]/.test(rest[cut - 1])) cut -= 1; // does not split a surrogate pair
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

// The agent writes Markdown (the direct conversation goes through OpenClaw, which already converts). Here, in cron delivery,
// only the piece routines use: **bold**, [text](https://…) and `code`. Everything else is escaped.
const MARKDOWN_PIECE = /(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|`[^`\n]+`)/;
const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function markdownToHtml(text) {
  return text.split(new RegExp(MARKDOWN_PIECE.source, "g")).map((p, i) => {
    if (i % 2 === 0) return escapeHtml(p);
    if (p.startsWith("**")) return `<b>${escapeHtml(p.slice(2, -2))}</b>`;
    if (p.startsWith("`")) return `<code>${escapeHtml(p.slice(1, -1))}</code>`;
    const [, label, url] = /^\[([^\]]+)\]\((.+)\)$/.exec(p);
    return `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
  }).join("");
}
// Splits with slack when going as HTML: tags add characters after the cut.
const MARKDOWN_LIMIT = 3500;

function destination(cfg, target, chat) {
  if (target === "dono") return { chat_id: cfg.dono };
  if (target === "pessoa") {
    if (!Number.isSafeInteger(chat) || chat <= 0) throw new Error("destino do Telegram sem chat válido");
    return { chat_id: chat };
  }
  if (target !== "rotinas" && target !== "alertas") throw new Error(`destino do Telegram desconhecido: ${target}`);
  const thread = cfg.topicos?.[target];
  if (cfg.grupo == null || thread == null) throw new Error("grupo do Telegram não configurado");
  return { chat_id: cfg.grupo, message_thread_id: thread };
}

// Sends in sequence; returns the message_ids. The error carries only the HTTP code and Telegram's description.
// Each part has `tempoMs` to answer: a hung api.telegram.org does not hold the alert or the delivery.
// `cru`: third-party text (event routine) always goes as plain text and without link preview: nothing in it becomes a link or bold.
export async function sendTelegram(cfg, { para, chat, texto, cru = false, botoes = null }, { buscar = fetch, tempoMs = 20_000 } = {}) {
  const base = { ...destination(cfg, para, chat), ...(cru && { link_preview_options: { is_disabled: true } }) };
  const ids = [];
  const withMarkdown = !cru && MARKDOWN_PIECE.test(texto);
  const send = async (requestBody) => {
    let resposta;
    try {
      resposta = await buscar(`${API}/bot${cfg.token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(tempoMs),
      });
    } catch (err) {
      throw new Error(err?.name === "TimeoutError" || err?.name === "AbortError" ? "Telegram: tempo esgotado" : "Telegram: falha de rede");
    }
    return { resposta, corpo: await resposta.json().catch(() => ({})) };
  };
  // `botoes`: [{ texto, dado }] or [{ texto, url }], in one row, under the last piece. A tap on `dado` comes back through the gateway as a message from whoever tapped; `url` opens in their browser.
  const pieces = splitText(texto, withMarkdown ? MARKDOWN_LIMIT : TELEGRAM_LIMIT);
  for (const [i, part] of pieces.entries()) {
    if (botoes?.length && i === pieces.length - 1) base.reply_markup = { inline_keyboard: [botoes.map((b) => ({ text: b.texto, ...(b.url ? { url: b.url } : { callback_data: b.dado }) }))] };
    let { resposta, corpo } = withMarkdown
      ? await send({ ...base, text: markdownToHtml(part), parse_mode: "HTML", link_preview_options: { is_disabled: true } })
      : await send({ ...base, text: part });
    // HTML refused (an entity Telegram does not understand): the message goes raw, but it goes.
    if (withMarkdown && resposta.status === 400) ({ resposta, corpo } = await send({ ...base, text: part }));
    if (!resposta.ok) throw new Error(`Telegram ${resposta.status}: ${corpo.description ?? "sem descrição"}`);
    const id = corpo.result?.message_id;
    if (id == null) throw new Error("Telegram: resposta inesperada");
    ids.push(id);
  }
  return { ids };
}

// Asks Telegram who the bot is (getMe): proves the token is valid and the API answers. Never throws; the token
// does not leave here in any case. `bot` is the @username without the at sign.
export async function checkBot(token, { buscar = fetch, tempoMs = 5_000 } = {}) {
  if (!token) return { conectado: false, bot: null };
  try {
    const response = await buscar(`${API}/bot${token}/getMe`, { signal: AbortSignal.timeout(tempoMs) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.ok !== true) return { conectado: false, bot: null };
    return { conectado: true, bot: typeof body.result?.username === "string" ? body.result.username : null };
  } catch {
    return { conectado: false, bot: null };
  }
}

export const BOT_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{30,80}$/;

// Reads the bot behind the token (getMe). Never throws and never returns the token or the URL (it contains it).
// `motivo: "rede"` means it could not be checked (failing fetch, 429 or 5xx) and says nothing about the token; the rest is "recusado".
export async function readBot(token, { buscar = fetch, tempoMs = 5_000 } = {}) {
  if (typeof token !== "string" || !BOT_TOKEN.test(token)) return { ok: false, motivo: "formato" };
  try {
    const response = await buscar(`${API}/bot${token}/getMe`, { signal: AbortSignal.timeout(tempoMs) });
    if (response.status === 429 || response.status >= 500) return { ok: false, motivo: "rede" };
    const body = await response.json().catch(() => ({}));
    const bot = body?.result;
    if (!response.ok || body?.ok !== true || bot?.is_bot !== true || String(bot.id) !== token.split(":")[0]) {
      return { ok: false, motivo: "recusado" };
    }
    return {
      ok: true,
      id: bot.id,
      usuario: typeof bot.username === "string" ? bot.username : null,
      podeCriarBots: bot.can_manage_bots === true,
    };
  } catch {
    return { ok: false, motivo: "rede" };
  }
}

// Suggests a name and @ for an agent's bot: `<id>_<4 letters/digits>_bot`, at most 32 characters, starting with a letter.
export function suggestBot({ id, nome }, random = randomBytes) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const suffix = Array.from(random(4), (b) => alphabet[b % alphabet.length]).join("");
  const ending = `_${suffix}_bot`;
  let base = String(id ?? "").toLowerCase().replace(/[^a-z0-9]/g, "_").replace(/^[^a-z]+/, "");
  if (!base) base = "agente";
  base = base.slice(0, 32 - ending.length);
  return { nome, usuario: `${base}${ending}` };
}

// Reads the bot's pending messages (getUpdates) to pair the owner's account. `offset` confirms everything before it.
// Messages only: no edit, channel or callback. Never returns the token or the URL (it contains it). Errors by `motivo`:
// "conflito" (another reader on the same bot, 409), "recusado" (token), "rede" (the rest, including the cancelled signal).
export async function readUpdates(token, { offset, esperaS = 0, buscar = fetch, sinal } = {}) {
  if (typeof token !== "string" || !BOT_TOKEN.test(token)) return { ok: false, motivo: "recusado" };
  const parameters = new URLSearchParams({ timeout: String(Math.max(0, Math.min(50, Math.trunc(esperaS)))), limit: "100", allowed_updates: JSON.stringify(["message"]) });
  if (Number.isSafeInteger(offset)) parameters.set("offset", String(offset));
  try {
    const response = await buscar(`${API}/bot${token}/getUpdates?${parameters}`, { signal: sinal ? AbortSignal.any([sinal, AbortSignal.timeout(esperaS * 1000 + 15_000)]) : AbortSignal.timeout(esperaS * 1000 + 15_000) });
    if (response.status === 409) return { ok: false, motivo: "conflito" };
    if (response.status === 401 || response.status === 404) return { ok: false, motivo: "recusado" };
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body?.ok !== true || !Array.isArray(body.result)) return { ok: false, motivo: "rede" };
    return { ok: true, atualizacoes: body.result };
  } catch {
    return { ok: false, motivo: "rede" };
  }
}
