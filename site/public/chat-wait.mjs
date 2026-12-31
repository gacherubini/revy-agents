// "Continue when it resets" (issue #158; server in site/server/chat-wait.mjs), without DOM: what the chat writes.

import { tx } from './language.mjs';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// The reset hour like the limit sentence (ops/claude-code/stream.mjs fraseDoLimite): "29 dez, 16h", "29 dez, 16h30"; in English "Dec 29, 4:00 PM".
export function horaDaVolta(ms, { idioma = 'pt', fuso } = {}) {
  const d = new Date(ms);
  if (idioma === 'en') return new Intl.DateTimeFormat('en-US', { timeZone: fuso, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${Number(p.day)} ${MESES[Number(p.month) - 1]}, ${Number(p.hour)}h${p.minute === '00' ? '' : p.minute}`;
}

// The short hour on the sidebar row: "16h", "16h30"; in English "4 PM".
export function horaCurta(ms, { idioma = 'pt', fuso } = {}) {
  const d = new Date(ms);
  if (idioma === 'en') return new Intl.DateTimeFormat('en-US', { timeZone: fuso, hour: 'numeric', minute: '2-digit' }).format(d).replace(':00', '');
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${Number(p.hour)}h${p.minute === '00' ? '' : p.minute}`;
}

// The button only shows on a limit the server said can be waited for, while its reset time has not passed.
export const podeEsperarAte = (pergunta, agora = Date.now()) => (Number.isFinite(pergunta?.voltaEm) && pergunta.voltaEm > agora ? pergunta.voltaEm : null);

// The banner by the text field. `hora` goes in as {0}: the screen puts it in bold.
export const textoDaEspera = ({ deNovo = false } = {}, hora) => (deNovo
  ? tx`O limite ainda vale; espero até ${hora}. Uma mensagem nova cancela.`
  : tx`Esperando até ${hora} para mandar sua mensagem de novo. Uma mensagem nova cancela.`);

export const avisoDaOutra = (titulo) => (titulo
  ? tx`A conversa ${titulo} já está esperando o limite voltar. Só uma conversa espera por vez: se esta esperar, aquela para de esperar.`
  : tx('Outra conversa já está esperando o limite voltar. Só uma conversa espera por vez: se esta esperar, aquela para de esperar.'));
