// Connections screen, in this order: what is connected, one card per app (GET /api/estado); Composio's app catalog by category
// (GET /api/composio/apps), with only what can still be added; and the systems connected by their address (linked-systems.mjs), which do
// not depend on Composio. The search on top covers the whole catalog; without result, it falls to the full one (connect-app.mjs).
// "Connect" and "Connect by address" open the same connect-app.mjs in a dialog. A card opens the app on the Map, where its accounts are:
// who uses each one, rename and remove. Personal WhatsApp is the "WhatsApp" app of the catalog and opens its own dialog.
import { tx } from './language.mjs';
import { lerJson } from './reply.mjs';
import { criarLigarApp } from '/connect-app.mjs';
import { createLinkedSystems } from '/linked-systems.mjs';
import { esperarTela } from '/waiting.mjs';
import { criarPassoComposio } from '/composio-step.mjs';
import { elemento, nomeDoApp, pastilha, separarConexoes } from '/accounts-list.mjs';
import { agruparContas } from '/app-accounts.mjs';
import { pegarRapido, csrfDaRede } from '/quick-fetch.mjs';
import { filtrarApps, normalizar, vistaDoCatalogo, categoriasDoCatalogo, POPULARES } from '/apps-catalog.mjs';
import { ensinarNomes } from '/account-names.mjs';
import { criarWhatsappPessoal } from '/personal-whatsapp.mjs';
import { pronto as prontoDaConfig, partesDoGithub } from '/setup-model.mjs';

async function api(rota, corpo) {
  const token = await csrfDaRede();
  const r = await fetch(rota, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': token }, body: JSON.stringify(corpo || {}) });
  if (r.status === 401) { location.href = '/entrar'; throw new Error(tx('Sessão encerrada.')); }
  const j = await lerJson(r);
  if (!r.ok) throw new Error(j.erro);
  return j;
}

// Opening the page, the read comes from the stored copy (quick-fetch.mjs) and new network data arrives by `aoAtualizar`;
// after opening (returning to tab, connecting), the read is always from the network.
const daRede = (url) => fetch(url, { cache: 'no-store' });

// `leitura`: null when read; 'so-dono' on 403 (a collaborator does not read office accounts); 'falhou' on error or network down.
async function lerConexoes(r) {
  try {
    if (r.ok) { const e = await r.json(); return { todas: e.conexoes ?? [], leitura: null, composio: e.composioLigada !== false, enderecoNaInternet: e.enderecoNaInternet }; }
    return { todas: [], leitura: r.status === 403 ? 'so-dono' : 'falhou', composio: true };
  } catch { return { todas: [], leitura: 'falhou', composio: true }; }
}
async function conexoes(ler = daRede) {
  try { return await lerConexoes(await ler('/api/estado')); } catch { return { todas: [], leitura: 'falhou', composio: true }; }
}

let itens = [], soApps = [], leitura = null, lido = false;
const soDono = document.getElementById('so-dono');

// ---- catalog ----
const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>', FIRST = 6; // how many popular apps show before "Show more apps"
let catalogo = null, termo = new URLSearchParams(location.search).get('app')?.slice(0, 40) ?? '', composioLigada = null, escolhida = POPULARES, inteira = false; // chosen: the category pill; inteira: "Show more apps" was pressed
const caixa = document.getElementById('catalogo'), pilulas = document.getElementById('pilulas'), avisoCat = document.getElementById('catalogo-aviso'), filtro = document.getElementById('filtro');
filtro.value = termo; // /conexoes?app=github (the Monitor's "Reconnect") opens with the app already in search
const dialogo = document.getElementById('ligar');
const dialogTitle = document.getElementById('t-ligar');
let teamContext = {}; // what the team's login needs: an address on the internet
const ligar = criarLigarApp({ api, aoLigar: () => atualizar(), embutido: true, aoFechar: () => dialogo.close(), onTitle: (t, step) => { dialogTitle.textContent = t; document.getElementById('passo-ligar').textContent = step; }, context: () => teamContext });
dialogo.append(ligar);
document.getElementById('fechar-ligar').addEventListener('click', () => dialogo.close());
dialogo.addEventListener('click', (e) => { if (e.target === dialogo) dialogo.close(); });
// Opens the dialog and runs the step on the same click: login opens a new tab, and the browser only lets it within the click.
const abrirLigar = (passo) => { if (!dialogo.open) dialogo.showModal(); passo(); };
const linkedSystems = createLinkedSystems({ api, open: () => abrirLigar(() => ligar.manual()), refresh: () => atualizar() });
document.getElementById('sistemas').replaceWith(linkedSystems.element);

// GitHub is two accesses to the same account (the Developer's and the agents', via Composio), connected together on the GitHub
// step of Settings. Here the app shows the same state and leads there. Without the read (`null`), stays like other apps.
const GH = 'github', PASSO_GH = '/configuracoes#github';
let github = null;
async function lerGithub() {
  try {
    const r = await daRede('/api/configuracoes/github');
    if (r.ok) github = await r.json();
    else if (r.status === 403 || r.status === 404) github = null;
  } catch { /* network down: the last read stays */ }
}
function acaoDoGithub(a) {
  const pronto = prontoDaConfig(GH, github), { dev, agentes } = partesDoGithub(github);
  const parte = !pronto && (dev === 'pronto' || agentes === 'pronto');
  const link = elemento('a', undefined, pronto ? 'app-ja' : 'app-conectar'); link.href = PASSO_GH;
  if (pronto) { link.textContent = tx('Conectado'); link.setAttribute('aria-label', tx`${a.nome} conectado: ver o Desenvolvedor e os agentes`); }
  else { link.textContent = parte ? tx('Completar') : tx('Conectar'); link.setAttribute('aria-label', tx`${parte ? tx('Completar') : tx('Conectar')} ${a.nome}: Desenvolvedor e agentes`); }
  // The app line is narrow: what is missing, short (the Settings step explains each access).
  return { link, pronto, desc: parte ? (dev === 'pronto' ? tx('Falta: agentes') : tx('Falta: Desenvolvedor')) : null };
}

const ligados = () => {
  const ids = new Set([...itens.map((f) => f.toolkit), ...soApps.map((f) => f.toolkit ?? f.id)]), gh = github && acaoDoGithub({ nome: 'GitHub' });
  if (gh) ids[gh.pronto || gh.desc ? 'add' : 'delete'](GH);
  if (whatsapp.situacao() === 'ligada') ids.add(ZAP);
  return ids;
};
// Where personal WhatsApp exists, the catalog "WhatsApp" is it: the person's own number, not Composio's API.
const ZAP = 'whatsapp', DESC_ZAP = tx('Seu número: os agentes que você escolher leem e respondem as suas conversas.');
const marcaDoApp = (a) => `/marcas/composio/${a.id}.svg`;

// The logo comes from the server (the CSP does not let fetching outside); without logo, the initial on the tablet.
function chipDoApp(a) {
  const chip = elemento('span', undefined, 'app-chip'), img = document.createElement('img');
  chip.setAttribute('aria-hidden', 'true');
  img.src = marcaDoApp(a); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
  img.addEventListener('error', () => { chip.classList.add('sem-logo'); chip.textContent = a.nome.charAt(0).toUpperCase(); }, { once: true });
  chip.append(img);
  return chip;
}

function linhaApp(app, ja) {
  const zap = app.id === ZAP && whatsapp.situacao() !== null;
  const a = zap ? { ...app, nome: 'WhatsApp', descricao: DESC_ZAP } : app;
  const gh = app.id === GH && github ? acaoDoGithub(app) : null;
  const li = elemento('li', undefined, zap ? 'app app-zap' : 'app'), txt = elemento('div', undefined, 'app-txt'), desc = elemento('span', gh?.desc ?? a.descricao, 'app-desc');
  if (gh?.desc ?? a.descricao) desc.title = gh?.desc ?? a.descricao;
  txt.append(elemento('strong', a.nome), desc);
  li.append(chipDoApp(a), txt);
  const conectar = (nome, abrir) => { const b = elemento('button', tx('Conectar'), 'app-conectar'); b.type = 'button'; b.setAttribute('aria-label', nome); b.addEventListener('click', abrir); li.append(b); };
  if (gh) li.append(gh.link);
  else if (zap && whatsapp.situacao() === 'ligada') {
    const b = elemento('button', tx('Conectado'), 'app-ja'); b.type = 'button';
    b.setAttribute('aria-label', tx('WhatsApp conectado: escolher agentes ou desconectar'));
    b.addEventListener('click', abrirZap);
    li.append(b);
  } else if (zap) conectar(tx('Conectar WhatsApp'), abrirZap);
  else if (ja.has(a.id)) li.append(elemento('span', tx('Conectado'), 'app-ja'));
  else conectar(tx`Conectar ${a.nome}`, () => abrirLigar(() => ligar.ligar({ ...a, marca: marcaDoApp(a) })));
  return li;
}

// ---- connected: one card per app, with what it has; a tap opens where it is managed ----
const conectados = document.getElementById('conectados'), cartoes = document.getElementById('lista-conectados');
function cartao({ marca, nome, nota, falta, href, abrir }) {
  const li = elemento('li'), card = elemento(href ? 'a' : 'button', undefined, 'conectado'), txt = elemento('span'), seta = elemento('span', undefined, 'conectado-seta');
  if (href) card.href = href; else { card.type = 'button'; card.addEventListener('click', abrir); }
  seta.innerHTML = ARROW;
  txt.append(elemento('strong', nome), ' ', elemento('small', nota, falta ? 'falta' : ''));
  card.append(marca, txt, seta); li.append(card);
  return li;
}
function listaConectados() {
  const gh = github && acaoDoGithub({ nome: 'GitHub' }), noMapa = (f) => `/mapa?conexao=${encodeURIComponent(f.id)}`;
  const deApp = (f) => { const n = agruparContas(f.contas).length, nome = nomeDoApp(f.toolkit); return { marca: chipDoApp({ id: f.toolkit, nome }), nome, nota: n === 1 ? tx('1 conta') : tx`${n} contas`, href: noMapa(f) }; };
  return [
    ...itens.filter((f) => !(gh && f.toolkit === GH)).map(deApp),
    ...(whatsapp.situacao() === 'ligada' ? [{ marca: chipDoApp({ id: ZAP, nome: 'WhatsApp' }), nome: 'WhatsApp', nota: tx('Seu número'), abrir: abrirZap }] : []),
    ...(gh && (gh.pronto || gh.desc) ? [{ marca: chipDoApp({ id: GH, nome: 'GitHub' }), nome: 'GitHub', nota: gh.desc ?? tx('Desenvolvedor e agentes'), falta: Boolean(gh.desc), href: PASSO_GH }] : []),
    ...soApps.filter((f) => !f.sistema && f.id !== ZAP).map((f) => ({ marca: f.toolkit ? chipDoApp({ id: f.toolkit, nome: f.nome }) : pastilha(f), nome: f.nome || nomeDoApp(f.id), nota: tx('Conectado'), href: noMapa(f) })),
  ];
}
function desenharConectados() {
  const lista = listaConectados(), view = JSON.stringify(lista.map(({ marca: _, abrir: __, ...c }) => c));
  conectados.hidden = !lista.length || Boolean(normalizar(termo));
  if (cartoes.dataset.view === view) return;
  cartoes.dataset.view = view; cartoes.removeAttribute('aria-busy');
  const i = [...cartoes.children].findIndex((li) => li.contains(document.activeElement));
  cartoes.replaceChildren(...lista.map(cartao));
  if (i >= 0) cartoes.children[Math.min(i, lista.length - 1)]?.firstChild.focus();
}

const procurarFora = () => { const nome = filtro.value.trim(); if (nome.length >= 2) abrirLigar(() => ligar.procurar(nome)); };

// Pills: "Popular" and each category. While searching, search covers the whole catalog and no pill is marked.
function desenharPilulas(ja) {
  const buscando = Boolean(normalizar(termo)), categorias = categoriasDoCatalogo(catalogo, ja);
  if (!categorias.includes(escolhida)) escolhida = POPULARES;
  pilulas.replaceChildren(...categorias.map((c) => {
    const b = elemento('button', c, 'pilula'); b.type = 'button'; b.dataset.categoria = c;
    b.setAttribute('aria-pressed', String(!buscando && c === escolhida));
    b.addEventListener('click', () => {
      escolhida = c; inteira = false;
      if (termo) filtro.value = termo = '';
      desenharCatalogo();
      const nova = pilulas.querySelector(`[data-categoria="${CSS.escape(c)}"]`);
      nova?.focus(); nova?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return b;
  }));
  pilulas.hidden = !catalogo.length;
  const borda = () => pilulas.classList.toggle('transborda', pilulas.scrollLeft + pilulas.clientWidth < pilulas.scrollWidth - 4);
  requestAnimationFrame(borda);
  if (!pilulas.dataset.ouve) { pilulas.dataset.ouve = '1'; pilulas.addEventListener('scroll', borda, { passive: true }); addEventListener('resize', borda); }
}

// Reads arriving without changing anything do not rebuild the list: swapping buttons mid-click loses it.
let vistaDesenhada = '';
function desenharCatalogo() {
  if (!catalogo || composioLigada !== true) return; // without Composio (or before knowing) the screen is only the first step: no asking for logos
  desenharConectados();
  const ja = ligados(), vista = JSON.stringify([catalogo.length, termo, escolhida, inteira, [...ja].sort(), whatsapp.situacao(), github && partesDoGithub(github)]);
  if (vista === vistaDesenhada) return;
  vistaDesenhada = vista;
  caixa.removeAttribute('aria-busy'); // the skeleton leaves with the list and what is already connected, together
  desenharPilulas(ja);
  const { grupos, cabecalhos } = vistaDoCatalogo(catalogo, { termo, categoria: escolhida, connected: ja });
  if (!grupos.length) {
    const vazio = elemento('div', undefined, 'catalogo-vazio'), b = elemento('button', tx`Procurar “${filtro.value.trim()}” no catálogo completo`, 'acao');
    b.type = 'button'; b.addEventListener('click', procurarFora);
    vazio.append(elemento('p', catalogo.length ? tx`Nenhum app com “${filtro.value.trim()}” nesta lista.` : tx('A lista de apps não carregou.')), b);
    b.hidden = filtro.value.trim().length < 2;
    caixa.replaceChildren(vazio);
    return;
  }
  caixa.replaceChildren(...grupos.map((g) => {
    const sec = elemento('section', undefined, 'categoria'), id = `cat-${normalizar(g.categoria).replaceAll(' ', '-')}`;
    const ul = elemento('ul', undefined, 'catalogo-grade');
    const curta = !cabecalhos && g.categoria === POPULARES && !inteira && g.apps.length > FIRST;
    ul.append(...(curta ? g.apps.slice(0, FIRST) : g.apps).map((a) => linhaApp(a, ja)));
    if (cabecalhos) {
      const h = elemento('h3'); h.id = id;
      h.append(`${g.categoria} `, elemento('span', String(g.apps.length), 'loja-conta'));
      ul.setAttribute('aria-labelledby', id); sec.append(h);
    } else ul.setAttribute('aria-label', g.categoria === POPULARES ? tx('Apps populares') : tx`Apps de ${g.categoria}`);
    sec.append(ul);
    if (curta) {
      const mais = elemento('button', tx('Mostrar mais apps'), 'acao mais-apps'); mais.type = 'button';
      mais.addEventListener('click', () => { inteira = true; desenharCatalogo(); caixa.querySelectorAll('.app')[FIRST]?.querySelector('button,a').focus(); });
      sec.append(mais);
    }
    return sec;
  }));
}

filtro.addEventListener('input', () => { termo = filtro.value; desenharCatalogo(); });
filtro.addEventListener('keydown', (e) => { if (e.key === 'Escape' && filtro.value) { e.preventDefault(); filtro.value = termo = ''; desenharCatalogo(); } });
// Enter with nothing in the list: searches Composio's full catalog, like the old search.
document.getElementById('busca').addEventListener('submit', (e) => { e.preventDefault(); if (catalogo && !filtrarApps(catalogo, termo).length) procurarFora(); });

async function lerCatalogo() {
  try {
    const r = await fetch('/api/composio/apps', { cache: 'no-store' });
    if (r.status === 403) { document.querySelector('.catalogo').hidden = conectados.hidden = document.getElementById('busca').hidden = true; soDono.hidden = false; return; } // a collaborator does not connect office apps
    if (!r.ok) throw new Error();
    catalogo = (await r.json()).apps ?? [];
    ensinarNomes(catalogo);
  } catch {
    catalogo = [];
    avisoCat.textContent = tx('Não consegui carregar a lista de apps. Digite o nome e aperte Enter para procurar no catálogo completo.');
  }
  desenharCatalogo();
}

// Without Composio connected, its first step takes the place of the catalog; the linked systems stay.
const passo = document.getElementById('passo'), duas = document.getElementById('tela'), aviso = document.getElementById('aviso');
function mostrarPasso(sim) {
  if (sim && !passo.querySelector('.passo-composio')) {
    passo.append(criarPassoComposio({ api, aoLigar: async ({ aviso: a } = {}) => { await atualizar(); aviso.textContent = a ?? ''; aviso.hidden = !a; } }));
  }
  if (!sim) passo.replaceChildren();
  passo.hidden = !sim; duas.hidden = sim; document.getElementById('busca').hidden = sim;
  // WhatsApp does not depend on Composio: without it, stays beside the first step; with it, lives in the dialog.
  if (sim) { if (zapDialogo.open) zapDialogo.close(); passo.append(whatsapp.elemento); } else zapDialogo.append(whatsapp.elemento);
}
// A background reread does not redraw the catalog with focus inside it (the button would vanish under the keyboard).
const redesenhar = () => { if (!caixa.contains(document.activeElement)) desenharCatalogo(); else desenharConectados(); };
const whatsapp = criarWhatsappPessoal({ api, aoMudar: redesenhar });
const zapDialogo = document.getElementById('zap');
function abrirZap() { if (!zapDialogo.open) zapDialogo.showModal(); whatsapp.entrar(); }
document.getElementById('fechar-zap').addEventListener('click', () => zapDialogo.close());
zapDialogo.addEventListener('click', (e) => { if (e.target === zapDialogo) zapDialogo.close(); });
// Closed: the app shows the new state and focus returns to its button (the one that opened the dialog may have been swapped in the redraw).
zapDialogo.addEventListener('close', () => { desenharCatalogo(); (caixa.querySelector('.app-zap button') ?? cartoes.querySelector('button'))?.focus(); });

function aplicar({ todas, leitura: l, composio, enderecoNaInternet, guia }, { soSeMudou } = {}) {
  if (!(soSeMudou && l && !leitura && lido)) { if (!l) teamContext = { enderecoNaInternet, guia }; linkedSystems.show({ todas, leitura: l, ...teamContext }); }
  lido = true;
  composioLigada = composio;
  mostrarPasso(!composio);
  if (!composio) return;
  // A background reread (returning to tab) that fails does not swap the good list for the error.
  if (soSeMudou && l && !leitura) return;
  leitura = l;
  soDono.hidden = leitura !== 'so-dono';
  ({ itens, soApps } = separarConexoes(todas));
  redesenhar();
}
async function atualizar(opcoes) { const [c] = await Promise.all([conexoes(), lerGithub()]); aplicar(c, opcoes); }

const ja = {};
lerCatalogo(); // runs along with the accounts: the first read of Composio's list may take a few seconds
await esperarTela(async () => {
  // Personal WhatsApp reads state from the network (QR and connection cannot come from the stored copy), along with the other reads.
  const zap = whatsapp.atualizar().then(redesenhar);
  const gh = lerGithub().then(redesenhar);
  const c = await conexoes((u) => pegarRapido(u, async (r) => { ja.conexoes = true; aplicar(await lerConexoes(r), { soSeMudou: true }); }));
  if (!ja.conexoes) aplicar(c);
  await Promise.all([zap, gh]);
});
// Back from a system's login (/conexoes?fonte=<id> or ?fonte_erro=<id>).
const volta = new URLSearchParams(location.search), fonte = volta.get('fonte') ?? volta.get('fonte_erro');
if (fonte) { history.replaceState(null, '', '/conexoes'); abrirLigar(() => ligar.retornar(fonte, volta.has('fonte_erro'))); }
// OAuth done in another tab: returning to this one, reads again.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') atualizar({ soSeMudou: true }); });
window.addEventListener('focus', () => atualizar({ soSeMudou: true }));
