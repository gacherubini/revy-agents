// Pieces of the connected accounts list on the person sheet, one entry per email, and each app's mark, which the Connections screen also uses.
import { listNames, tx } from './language.mjs';
import { iconeFonte, marcaFonte } from '/galaxy.mjs';
import { nomeDoApp } from '/account-names.mjs';
import { agruparContas, chaveDaConta } from '/app-accounts.mjs';

export function elemento(tag, texto, classe) {
  const n = document.createElement(tag);
  if (texto !== undefined) n.textContent = texto;
  if (classe) n.className = classe;
  return n;
}

export { nomeDoApp };

export function pastilha(item) {
  const m = marcaFonte(item.id, item.modelo, item.marca), chip = elemento('span', undefined, 'brand-chip' + (m?.clara ? ' light' : ''));
  chip.innerHTML = m ? `<svg viewBox="${m.vb}" aria-hidden="true">${m.miolo}</svg>` : `<svg viewBox="0 0 24 24" aria-hidden="true" class="inline-icon">${iconeFonte(item.id)}</svg>`;
  return chip;
}

export { separarConexoes } from '/split-connections.mjs';

// An account nobody named comes with its id ("googledrive_blue-river"): it says nothing on screen.
const noName = (c, toolkit) => c.apelido === c.id || String(c.apelido).startsWith(`${toolkit}_`);

// One entry per account (email), with the nickname when there is one. Joins the same account's connections in different apps.
export function porEmail(itens) {
  const grupos = new Map();
  for (const item of itens) for (const c of agruparContas(item.contas)) {
    const k = chaveDaConta(c), g = grupos.get(k) ?? { chave: k, email: c.conta || '', apelido: '', ligacoes: [] };
    if (!g.apelido && c.apelido && !noName(c, item.toolkit) && c.apelido.toLowerCase() !== String(c.conta ?? '').toLowerCase()) g.apelido = c.apelido;
    g.ligacoes.push({ item, conta: c }); grupos.set(k, g);
  }
  return [...grupos.values()];
}

// An account line: the mark of its first app, the nickname or the email, and the marks of the other apps with the same account (`others`).
export function miolo(g, { others = true } = {}) {
  const [first, ...rest] = g.ligacoes.map(({ item }) => item), app = nomeDoApp(first.toolkit), nome = g.apelido || g.email;
  const txt = elemento('span', undefined, 'txt'); txt.append(elemento('strong', nome || app));
  const nota = g.apelido && g.email ? g.email : nome ? (others && rest.length ? '' : app) : '';
  if (nota) txt.append(elemento('small', nota));
  if (!others || !rest.length) return [pastilha(first), txt];
  const marcas = elemento('span', undefined, 'marcas'); marcas.setAttribute('role', 'img'); marcas.setAttribute('aria-label', tx`Também em ${listNames(rest.map((i) => nomeDoApp(i.toolkit)))}`);
  marcas.title = marcas.getAttribute('aria-label');
  marcas.append(...rest.map(pastilha));
  return [pastilha(first), txt, marcas];
}

// An app connected without account list. A system that only the owner uses says so.
export function linhaDoApp(item) {
  const li = elemento('li'), b = elemento('div', undefined, 'linha'), txt = elemento('span', undefined, 'txt');
  txt.append(elemento('strong', item.nome || nomeDoApp(item.id)));
  if (item.sistema) txt.append(elemento('small', tx('Só você')));
  b.append(pastilha(item), txt); li.append(b);
  return li;
}
