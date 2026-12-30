// The part of a long conversation the chat screen has (spec "Long chats load fast, no limit"): it opens with the newest JANELA and
// older pages come by `mid` (GET /api/conversas/mensagens). The screen's window and the list's copy of the end are joined by `mid`.
export const JANELA = 50;

// The window a conversation opens with. Without a `mid` where it cuts, there is nothing to ask older pages by: it opens whole.
export function abrirJanela(msgs) {
  const k = msgs.length - JANELA;
  if (k <= 0 || msgs[k].mid == null) return { mensagens: msgs, maisAntigas: false };
  return { mensagens: msgs.slice(k), maisAntigas: true };
}

// `depois` is a fresher read of the conversation's end; `antes` may reach further back. The result keeps what `antes` has before
// the first message both share, then `depois` from it. Nothing in common: `depois`.
export function emendar(antes, depois) {
  const onde = new Map(depois.map((m, k) => [m.mid, k]).filter(([mid]) => mid != null));
  const j = antes.findIndex(m => m.mid != null && onde.has(m.mid));
  return j < 0 ? depois : [...antes.slice(0, j), ...depois.slice(onde.get(antes[j].mid))];
}

// The messages of a page the screen does not have yet.
export function semRepetir(pagina, atuais) {
  const tem = new Set(atuais.map(m => m.mid).filter(mid => mid != null));
  return pagina.filter(m => !tem.has(m.mid));
}
