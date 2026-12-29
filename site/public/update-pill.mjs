// The pill at the bar foot (rail.html), like the Claude app's. Two news, one at a time:
// - "Update ready · Restart": the desktop app downloaded the new version (window.revyApp, from the app's preload.cjs).
//   On Mac, when the app cannot replace itself (running from the dmg, without folder permission), "New version · Download":
//   the app opens the release page.
// - "New version · Reload": the server put up another dashboard version after this page opened. The page asks
//   /api/versao-painel on opening, on returning to the tab and every few seconds (the service worker uses the answer); the first answer is the starting version, and only
//   a different one lights the pill. The HTML's data-versao (set by the server) does not serve as start: the service worker
//   opens the stored page before the new one (sw-cache.js), and the stored one brings the version before the last deploy, which
//   lit the pill right on opening. With the chat field filled it waits: reloading would lose what the person writes.
// The app comes first: restarting the app already brings the new dashboard.
import { tx } from './language.mjs';
// Short on purpose: the answer goes to the service worker, which only opens at once the stored page of a version confirmed recently.
export const CONFERIR_A_CADA_MS = 10_000;
const ESPERA_DIGITANDO_MS = 2000;
// The service worker page cache (sw-cache.js): the stored page opens before the new, so reloading without
// erasing it would show the old one again.
const CACHE_DE_PAGINAS = 'painel-v1-paginas';

// What the pill shows now, or null. `app`: the app's ready version (or null); `appAcao`: "reiniciar" or "baixar";
// `base`: the version the page left with; `atual`: the server's on the last check; `digitando`: the chat field has text.
export function oQueMostrar({ app = null, appAcao = 'reiniciar', base = '', atual = '', digitando = false } = {}) {
  if (app && appAcao === 'baixar') return { tipo: 'app', texto: tx('Nova versão'), botao: tx('Baixar'), dica: tx`Saiu a versão ${app} do Revy Agents. Baixar a versão nova` };
  if (app) return { tipo: 'app', texto: tx('Atualização pronta'), botao: tx('Reiniciar'), dica: tx`A versão ${app} do Revy Agents está pronta. Reiniciar para atualizar` };
  if (base && atual && base !== atual && !digitando) return { tipo: 'painel', texto: tx('Nova versão'), botao: tx('Recarregar'), dica: tx('Saiu uma versão nova do painel. Recarregar a página') };
  return null;
}

// "Restart now?" with what Restart would cut (the app's list, already in words), "Wait" first and focused. Text only, never markup.
// Resolves true for "Restart anyway"; Wait, Esc or closing is false.
function perguntar(doc, itens) {
  const mk = (tag, texto, classe) => { const n = doc.createElement(tag); if (texto) n.textContent = texto; if (classe) n.className = classe; return n; };
  const d = mk('dialog', '', 'sb-certeza'), titulo = mk('h2', tx('Reiniciar agora?')), frase = mk('p', tx('Reiniciar para o que está em andamento:'));
  titulo.id = 'sb-certeza-titulo'; frase.id = 'sb-certeza-frase';
  d.setAttribute('aria-labelledby', titulo.id); d.setAttribute('aria-describedby', frase.id);
  const lista = mk('ul');
  for (const i of itens.slice(0, 6)) {
    const li = mk('li'), texto = mk('div');
    texto.append(mk('b', String(i.quem ?? '')), ' ', mk('span', String(i.o ?? '')));
    li.append(mk('span', '', 'sb-certeza-ponto'), texto); lista.append(li);
  }
  const esperar = mk('button', tx('Esperar'), 'cheio'), sim = mk('button', tx('Reiniciar mesmo assim')), pe = mk('div', '', 'sb-certeza-pe');
  esperar.type = sim.type = 'button'; pe.append(esperar, sim);
  const topo = mk('div', '', 'sb-certeza-topo'); topo.append(titulo, frase);
  d.append(topo, lista, mk('p', tx('Se esperar, a versão nova entra quando você sair do app.'), 'sb-certeza-dica'), pe);
  return new Promise((resolve) => {
    d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'sim'); });
    esperar.addEventListener('click', () => d.close('nao'));
    sim.addEventListener('click', () => d.close('sim'));
    doc.body.append(d); d.showModal(); esperar.focus();
  });
}

// Wires the pill into the page (called by rail.js). `win`: the window (in tests, the browser one itself).
export function ligarPilula(win = globalThis.window) {
  const doc = win?.document, caixa = doc?.getElementById('sb-atualizar');
  if (!caixa) return;
  const texto = caixa.querySelector('.sb-atualizar-texto'), botao = caixa.querySelector('.sb-atualizar-botao'), rotulo = botao.querySelector('span');
  // `base` stays empty until the server's first answer; `data-versao` only says the server knows the pill.
  const estado = { app: null, appAcao: 'reiniciar', base: '', atual: '' };
  const conhece = Boolean(caixa.dataset.versao);
  let espera = null;
  const digitando = () => Boolean(doc.getElementById('pedido')?.value.trim());

  function pintar() {
    const m = oQueMostrar({ ...estado, digitando: digitando() });
    caixa.hidden = !m;
    doc.getElementById('sb-abrir')?.toggleAttribute('data-novidade', Boolean(m));
    // Waiting for the field to empty: sending clears the field without an input event, so checks again shortly.
    win.clearTimeout(espera);
    if (!m && estado.atual && estado.atual !== estado.base) espera = win.setTimeout(pintar, ESPERA_DIGITANDO_MS);
    if (!m) return;
    caixa.dataset.tipo = m.tipo;
    texto.textContent = m.texto;
    rotulo.textContent = m.botao;
    botao.title = `${m.texto} · ${m.botao}`;
    botao.setAttribute('aria-label', m.dica);
  }

  // Tells the service worker the current version. The bar screens go along when version or bar change: it fetches in
  // background those it lacks (or from before the deploy), for the click to open at once and only once.
  let avisadas = '';
  function avisarWorker(versao) {
    const worker = win.navigator?.serviceWorker?.controller;
    if (!worker) return;
    const paginas = [...doc.querySelectorAll('.sb a[href^="/"]:not([hidden])')].map((a) => a.getAttribute('href'));
    const cara = `${versao} ${paginas.join(' ')}`;
    worker.postMessage({ tipo: 'painel-versao', versao, ...(cara !== avisadas && { paginas }) });
    avisadas = cara;
  }

  async function recarregar() {
    try { await win.caches?.delete(CACHE_DE_PAGINAS); } catch { /* without service worker: reload is enough */ }
    win.location.reload();
  }
  // The app answers { ok: true } (restarting), { ok: false, emAndamento } (work would be cut: the page asks), or false (refused, or
  // only opened the download page): then the button returns. An older app answers true or false.
  const pedir = (o) => Promise.resolve(o ? win.revyApp?.atualizacao?.reiniciar?.(o) : win.revyApp?.atualizacao?.reiniciar?.()).catch(() => false);
  const reiniciando = () => { botao.disabled = true; rotulo.textContent = tx('Reiniciando…'); };
  botao.addEventListener('click', async () => {
    if (caixa.dataset.tipo !== 'app') return recarregar();
    botao.disabled = true;
    let r = await pedir();
    if (r?.emAndamento?.length) r = (await perguntar(doc, r.emAndamento)) ? (reiniciando(), await pedir({ mesmoAssim: true })) : false;
    else if (r && r.ok !== false) reiniciando();
    if (!r || r.ok === false) { botao.disabled = false; pintar(); }
  });

  const app = win.revyApp?.atualizacao;
  if (typeof app?.aoPronto === 'function') app.aoPronto((versao, acao) => { estado.app = String(versao || 'nova'); estado.appAcao = acao === 'baixar' ? 'baixar' : 'reiniciar'; pintar(); });

  let conferindo = false;
  async function conferir() {
    if (doc.hidden || conferindo || !conhece) return;
    conferindo = true;
    try {
      const r = await win.fetch('/api/versao-painel', { cache: 'no-store' });
      if (!r.ok || !String(r.headers.get('content-type')).includes('json')) return; // no session or server down: try later
      const { versao } = await r.json();
      if (typeof versao === 'string' && versao) { estado.base ||= versao; estado.atual = versao; pintar(); avisarWorker(versao); }
    } catch { /* network down: try later */ } finally { conferindo = false; }
  }
  doc.addEventListener('input', (e) => { if (e.target?.id === 'pedido') pintar(); });
  doc.addEventListener('visibilitychange', conferir);
  win.setInterval(conferir, CONFERIR_A_CADA_MS);
  conferir();
}
