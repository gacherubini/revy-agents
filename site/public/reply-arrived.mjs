// Did this turn's question get its answer in what the server saved? Decided by the exchange itself, never by how many messages
// there are: the server only sends the last 100, so at that ceiling a conversation that grew looks the same size (29 Dec 2026).
// `salvas`: the saved conversation (each message with its `mid`). `local`: the screen's conversation, with `pergunta` in it.
// Returns { indice, resposta } (where the question is in `salvas` and the answer right after it), or null.
const mesmo = (x, y) => String(x ?? '').trim() === String(y ?? '').trim();

function acharPergunta(salvas, local, pergunta) {
  if (pergunta.mid != null) return salvas.findIndex(m => m.mid === pergunta.mid);
  // The question may be in the list as a copy (marked unanswered): the last question with its text.
  let k = local.lastIndexOf(pergunta);
  if (k < 0) k = local.findLastIndex(m => m.role === 'user' && mesmo(m.texto, pergunta.texto));
  if (k < 0) k = local.length;
  // The newest message the screen had that the database has too: the question is after it.
  let desde = 0, a = -1;
  for (let i = k - 1; i >= 0 && a < 0; i--) {
    const j = local[i].mid == null ? -1 : salvas.findIndex(m => m.mid === local[i].mid);
    if (j >= 0) { desde = j + 1; a = i; }
  }
  // Questions the screen wrote since then, this one included (sent here, still without `mid`): with a repeated text, it is the n-th.
  const minhas = [...local.slice(a + 1, k), pergunta].filter(m => m.role === 'user');
  const delas = salvas.map((m, i) => i).filter(i => i >= desde && salvas[i].role === 'user');
  const n = minhas.filter(m => mesmo(m.texto, pergunta.texto)).length;
  // The server may keep the text another way: then its place among the questions counts.
  return delas.filter(i => mesmo(salvas[i].texto, pergunta.texto))[n - 1] ?? delas[minhas.length - 1] ?? -1;
}

export function respondeu(salvas, local, pergunta) {
  const indice = acharPergunta(salvas, local, pergunta), resposta = indice >= 0 ? salvas[indice + 1] : null;
  return resposta?.role === 'assistant' ? { indice, resposta } : null;
}
