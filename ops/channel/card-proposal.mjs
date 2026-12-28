// The Developer's card proposal in the loose Telegram conversation. When the owner's message does not point at a card
// (site/server/telegram-dashboard.mjs returns "not from here"), it goes to the gateway and Dev talks normally. If it
// notices a work request on the repo, it writes the block at the end of the reply
//
//   ```card
//   {"pedido": "the request, as the owner would write it in New request"}
//   ```
//
// The plugin (ops/agent/plugin/index.js) removes the block from the reply, puts the fixed question in its place and keeps the proposal
// in process memory, per conversation. The owner's next message carries it to the dashboard: "sim" (or "pode abrir", "abre o
// card") creates the card through the same route as New request; anything else discards it. It is valid for 30 min and for one message only.
// Nothing here creates a card: without the owner's confirmation, the proposal vanishes.
// The owner sees everything that becomes a card: the question shows the whole request, and the saved request is the same text shown. So the
// request has a cap (what exceeds it does not become a proposal) and loses invisible characters, which would hide text on screen.
import { tx } from "../common/text.mjs";
export const PROPOSAL_LIFETIME_MS = 30 * 60_000;
export const MAX_REQUEST = 1500;
const BLOCK = /```card[ \t]*\n([\s\S]*?)\n?```/g;
// Controls (except line break and tab) and invisible formatting (zero width space, text direction swap).
const INVISIBLE = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const normalize = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
// "sim" and the variations that say yes. A loose conversation word ("ok", "isso", "beleza") does not open a card.
// The dashboard chat approves a request with the same list (site/public/chat-approval.mjs; the test there checks they are equal), and the
// Telegram and WhatsApp "sim" imports it (ops/approval/approval.mjs, respostaDeTexto).
export const YES_WORDS = new Set(["sim", "s", "pode", "pode sim", "sim pode", "yes"]);
// The ones that say to open the card: they count even with something else waiting for the owner (site/server/telegram-dashboard.mjs).
const OPEN_WORDS = new Set(["pode abrir", "abre", "abrir", "abre sim", "abre o card", "abra", "abra o card", "pode criar", "cria o card", "criar o card",
  "pode abrir o card", "pode criar o card", "sim abre", "sim abre o card", "sim pode abrir", "sim pode abrir o card", "sim pode criar",
  "open", "open it", "open the card", "create it", "create the card", "yes open it", "yes open the card"]);

/** The proposal's valid request (without invisible characters, without extra blank lines), or null. Too big: null. */
export function validRequest(p) {
  if (typeof p?.pedido !== "string") return null;
  const request = p.pedido.replace(/\r\n?/g, "\n").replace(INVISIBLE, (c) => (c === "\n" || c === "\t" ? c : "")).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return request && request.length <= MAX_REQUEST ? request : null;
}

const tooLongNotice = () => tx`(O Dev quis propor um card, mas o pedido passou de ${MAX_REQUEST} caracteres e não cabe inteiro aqui. Para abrir, escreva "novo pedido:" e o pedido.)`;

/** { text without the card blocks, request of the last valid block or null }. A malformed block leaves the text and does not count; a too long one warns. */
export function readCardProposal(speech) {
  const original = typeof speech === "string" ? speech : "";
  let pedido = null, matched = false, tooLong = false;
  const text = original.replace(BLOCK, (_, body) => {
    matched = true;
    try {
      const parsed = JSON.parse(body), valid = validRequest(parsed);
      if (valid) { pedido = valid; tooLong = false; } else if (typeof parsed?.pedido === "string" && parsed.pedido.trim()) tooLong = true;
    } catch { /* malformed: dropped from the text */ }
    return "";
  });
  if (!matched) return { texto: original, pedido: null };
  const clean = text.replace(/\n{3,}/g, "\n\n").trim();
  return { texto: !pedido && tooLong ? [clean, tooLongNotice()].filter(Boolean).join("\n\n") : clean, pedido };
}

/** The reply reaching the owner: the speech without the block and the fixed question with the whole request, as it will be on the card. */
export function textWithProposal(text, request) {
  return [text, `${tx("Posso abrir um card com este pedido:")}\n"${request}"\n\n${tx('Responda "sim" para abrir.')}`].filter(Boolean).join("\n\n");
}

/** The owner said yes to the proposal ("sim", "pode abrir", "abre o card"...). */
export const isConfirmation = (text) => { const n = normalize(text); return YES_WORDS.has(n) || OPEN_WORDS.has(n); };
/** The yes talks about opening the card ("abre o card", "pode abrir"), and is not a "yes" that could answer something else. */
export const confirmsOpening = (text) => OPEN_WORDS.has(normalize(text));

/** Is the stored proposal still valid (up to 30 min)? */
export const isProposalLive = (p, now = Date.now()) => Boolean(p && validRequest(p) && Number.isFinite(p.em) && now - p.em < PROPOSAL_LIFETIME_MS);

// The rule for Dev's prompt when the owner talks to it over Telegram.
export const PROPOSAL_RULE = `Conversa pelo Telegram com o dono. O trabalho de código (card, spec, PR) roda na esteira do painel, não aqui: você não mexe no repo por esta conversa.
Converse normalmente. Quando a mensagem for um pedido de trabalho num repo (corrigir, criar, mudar algo no código), não faça: proponha abrir um card. Para isso, termine a resposta com o bloco abaixo, com o pedido escrito como o dono escreveria (o repo ou a URL dele no texto, se você souber), e não pergunte você mesmo: o sistema mostra a pergunta e abre o card só se o dono disser sim.
\`\`\`card
{"pedido": "..."}
\`\`\`
Um bloco por resposta, só para pedido de trabalho. Para falar de um card que já existe, o dono começa a mensagem com # e o número (ex.: #12 muda a cor).`;
