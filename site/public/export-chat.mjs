// A chat as a Markdown file, made in the browser (conversation.js, Export in the list). Only the conversation goes in: the
// person's messages and the answers, as the screen shows them. Steps, reasoning, approvals, attachments and server paths stay out. No DOM.
import { comNotas, tx } from './language.mjs';
import { lerBlocos } from './blocks.mjs';
import { semFormatoDoPainel } from './dashboard-format.mjs';
import { extrairMedia, separarFontes } from './markdown.mjs';
import { fontesVisiveis } from './preferences.mjs';

const oneLine = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

// A reply stopped in the middle of a code block would turn the rest of the file into code.
function closeCode(text) {
  let fence = null;
  for (const line of text.split('\n')) {
    const mark = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!mark) continue;
    if (!fence) fence = mark[1];
    else if (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
  }
  return fence ? `${text}\n${fence}` : text;
}

function answerText(text) {
  const blocks = lerBlocos(comNotas(text));
  const { corpo, fontes } = separarFontes(extrairMedia(blocks.texto).texto);
  return [
    closeCode(corpo.trim()),
    // A question with buttons on screen: the question and its options, so the answer below makes sense.
    ...blocks.opcoes.map((q) => [q.pergunta, q.opcoes.map((o) => `- ${o}`).join('\n')].filter(Boolean).join('\n\n')),
    ...fontesVisiveis(fontes, false).map((parts) => parts.map((p) => p.texto).join('')),
  ].filter(Boolean).join('\n\n');
}

function questionText({ texto, skill }) {
  return closeCode([typeof skill === 'string' && skill && `/${skill}`, semFormatoDoPainel(texto).trim()].filter(Boolean).join(' '));
}

function author({ role, resumo, rotina }, agent) {
  if (role === 'user') return typeof rotina?.nome === 'string' ? tx`Rotina · ${oneLine(rotina.nome)}` : tx('Você');
  return resumo === true ? tx('Resumo da conversa anterior') : agent;
}

// `max`: how many messages the dashboard loads of each chat. With that many here, older ones may exist, and the file says so.
export function chatToMarkdown({ title, messages, agent, max }) {
  const spoken = (messages ?? []).filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.texto === 'string');
  const parts = spoken.map((m) => [m, m.role === 'user' ? questionText(m) : answerText(m.texto)])
    .filter(([, text]) => text).map(([m, text]) => `## ${author(m, agent)}\n\n${text}`);
  const notice = spoken.length >= max ? [`> ${tx`Só as últimas ${max} mensagens estão aqui. Se a conversa é mais longa, o começo ficou de fora.`}`] : [];
  return `${[`# ${oneLine(title) || tx('Conversa')}`, ...notice, ...parts].join('\n\n')}\n`;
}

// The title without what Windows, macOS or Linux refuse in a file name.
export function chatFileName(title) {
  const name = String(title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  return `${name || tx('Conversa')}.md`;
}
