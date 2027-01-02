// Search and connect a new application to the office, without leaving the screen. Used in People and the Connections tab.
//
// The catalog returns one app per search, and the first may take half a minute: the wait has its own face.
// Composio login happens in a new tab; on focus return, accounts update and `aoLigar` warns
// the screen. The login of a system by its address comes back in the other tab, which hands it over to the one that was waiting
// (BroadcastChannel) and closes; with nobody waiting, it goes on by itself.
//
//   criarLigarApp({ api, aoLigar, embutido, aoFechar, onTitle, context })   api(route, body) -> json or throws Error with the sentence for the person
//
// `embutido`: without own search field (the using screen already has search and catalog, and shows the component in a dialog).
// "Search another" and "Connect another" become "Back to apps" and "Done" and call `aoFechar`. `onTitle(text)`: the dialog's title at each step.
// `context()`: { enderecoNaInternet, guia } from /api/estado, for what the team's login needs.
import { anelHtml, ocupar } from './waiting.mjs';
import { listNames, tx } from './language.mjs';
const SUGESTOES = [tx('Notion'), tx('Slack'), tx('Trello'), 'HubSpot'];

function el(tag, classe, texto) { const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }
function botao(classe, texto) { const b = el('button', classe, texto); b.type = 'button'; return b; }
function marca(nome, url) {
  const chip = el('span', 'ligar-marca');
  if (url) { const i = el('img'); i.src = url; i.alt = ''; i.onerror = () => { i.remove(); chip.textContent = nome[0].toUpperCase(); }; chip.append(i); }
  else chip.textContent = nome[0].toUpperCase();
  return chip;
}
// The "the team uses it" switch. It flips by itself only when `aoTrocar` is given; the list decides after the server's answer.
export function teamSwitch(on, label, onToggle) {
  const b = botao('chave-equipe'); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on === true)); b.setAttribute('aria-label', label);
  if (onToggle) b.addEventListener('click', () => { const next = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(next)); onToggle(next); });
  return b;
}
// Who stops having access: [how many, who], or only the sentence when nobody had signed in.
export const accessLost = (names) => (!names.length ? [tx('Ninguém entrou ainda, então ninguém perde acesso.')]
  : [names.length === 1 ? tx('1 pessoa perde o acesso:') : tx`${names.length} pessoas perdem o acesso:`, ` ${listNames(names)}.`]);
const TAB_CHANNEL = 'revy-login-do-sistema', MAX_TOOLS = 8;
const LUPA = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';

export function criarLigarApp({ api, aoLigar = () => {}, embutido = false, aoFechar = () => {}, onTitle = () => {}, context = () => ({}) }) {
  const OUTRO = embutido ? tx('Voltar aos apps') : tx('Buscar outro'), LIGAR_OUTRO = embutido ? tx('Concluir') : tx('Ligar outro');
  const raiz = el('div', embutido ? 'ligar embutido' : 'ligar');
  const form = el('form', 'ligar-busca'); form.setAttribute('role', 'search');
  form.innerHTML = LUPA;
  const campo = el('input'); campo.type = 'search'; campo.placeholder = tx('Buscar app'); campo.setAttribute('aria-label', tx('Buscar app para ligar ao escritório'));
  campo.autocomplete = 'off'; campo.spellcheck = false; campo.maxLength = 40;
  const buscar = el('button', 'ligar-ir', tx('Buscar')); buscar.type = 'submit';
  form.append(campo, buscar);
  const atalhos = el('div', 'ligar-atalhos');
  atalhos.append(el('span', null, tx('Por exemplo')));
  for (const nome of SUGESTOES) { const b = botao('ligar-atalho', nome); b.addEventListener('click', () => { campo.value = nome; procurar(); }); atalhos.append(b); }
  const palco = el('div', 'ligar-palco'), msg = el('p', 'ligar-msg'); msg.setAttribute('role', 'status');
  if (embutido) raiz.append(palco, msg); else raiz.append(form, atalhos, palco, msg);

  let esperando = null; // Composio app whose login is open in another tab
  let loginTab = null; // { r, corpo, channel }: the system whose login is open in another tab
  const dizer = (texto, erro = false) => { msg.textContent = texto ?? ''; msg.classList.toggle('erro', erro); };
  const closeLoginTab = () => { loginTab?.channel.close(); loginTab = null; };
  const mostrar = (...filhos) => { closeLoginTab(); onTitle(tx('Conectar app')); palco.replaceChildren(...filhos); atalhos.hidden = filhos.length > 0; };
  // A step with its own title: the dialog's, or, outside a dialog, on top of the content.
  function stepView(titulo, ...filhos) {
    mostrar(el('div', 'ligar-janela'));
    if (embutido) onTitle(titulo); else palco.firstChild.append(el('strong', 'ligar-titulo', titulo));
    palco.firstChild.append(...filhos.filter(Boolean));
  }
  const footer = (...botoes) => { const d = el('div', 'ligar-pe'); d.append(...botoes.filter(Boolean)); return d; };
  // `id`: the system whose login is given up half way. Its logo was already saved; one that is connected stays as it is (409).
  const cancelButton = (id) => { const b = botao('text-button', tx('Cancelar')); b.addEventListener('click', () => { if (id) api('/api/fontes/descartar', { id }).catch(() => {}); limpar(); }); return b; };
  function guideLink() {
    const { guia } = context(); if (!guia) return null;
    const a = el('a', 'ligar-guia-equipe', tx('Como funciona o login da equipe')); a.href = guia; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  }
  // "The team uses it", with what is missing when the dashboard has no address on the internet. `.isOn()`: the choice.
  function teamChoice(initial, locked) {
    let on = initial === true;
    const box = el('div', 'ligar-equipe'), text = el('div'), note = el('p', 'ligar-atencao', tx('O painel não tem endereço na internet, então o link de entrada não sai. Você ainda pode colar o token de cada pessoa na ficha dela.'));
    text.append(el('strong', null, tx('A equipe usa')), el('small', null, locked ? tx('Desligado: o sistema não pede login.') : tx('Cada pessoa entra com a própria conta. Ninguém usa a sua.')));
    const update = () => { note.hidden = !on || context().enderecoNaInternet !== false; };
    const toggle = teamSwitch(on, tx('A equipe usa'), (next) => { on = next; update(); });
    toggle.disabled = Boolean(locked); update();
    const line = el('div', 'ligar-equipe-linha'); line.append(text, toggle); box.append(line, note);
    return Object.assign(box, { isOn: () => on });
  }
  const limpar = () => { esperando = null; mostrar(); dizer(''); campo.value = ''; if (embutido) aoFechar(); else campo.focus(); };
  const seguro = (b, fn, frase = tx('Conectando…')) => () => {
    dizer('');
    return ocupar(b, frase, async () => { try { await fn(); } catch (e) { dizer(e.message || tx('Não foi possível concluir.'), true); } });
  };

  async function procurar() {
    const nome = campo.value.trim();
    if (nome.length < 2) { dizer(tx('Digite pelo menos duas letras do nome do app.'), true); campo.focus(); return; }
    form.classList.add('buscando'); campo.disabled = buscar.disabled = true; buscar.textContent = tx('Buscando…'); dizer(''); mostrar(...(embutido ? [el('p', 'ligar-procurando', tx`Procurando “${nome}” no catálogo completo…`)] : [])); atalhos.hidden = true;
    const lento = setTimeout(() => dizer(tx('Procurando no catálogo oficial de apps. A primeira busca pode levar meio minuto.')), 3000);
    try {
      const r = await api('/api/fontes/buscar', { nome });
      clearTimeout(lento); dizer('');
      r.achado ? cartao(r) : naoAchou(nome, r.mensagem);
    } catch (e) { clearTimeout(lento); mostrar(); dizer(e.message || tx('A busca falhou. Tente de novo.'), true); }
    form.classList.remove('buscando'); campo.disabled = buscar.disabled = false; buscar.textContent = tx('Buscar');
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); procurar(); });
  campo.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (campo.value || palco.children.length)) { e.preventDefault(); limpar(); } });

  // Opens the tab before waiting for the server: after await the browser blocks the new window. Without `opener`: the login site is outside
  // and cannot swap the dashboard page for another.
  async function entrar(r, corpo) {
    const aba = window.open('', '_blank');
    if (aba) aba.opener = null;
    try {
      const x = await api('/api/fontes/entrar', corpo);
      if (x.id) r = { ...r, id: x.id, nome: x.nome ?? r.nome, marca: x.marca ?? r.marca }; // the name and the logo the system gives itself
      if (x.pedeToken) { aba?.close(); return token(r, corpo.equipe); }
      if (x.conectado) { aba?.close(); return confirmar(r); }
      if (aba) aba.location = x.url; else location.href = x.url;
      aguardando(r, corpo);
    } catch (e) { aba?.close(); throw e; }
  }

  // An app Composio only connects with the person's own developer app: says before the click what is missing and where it is done.
  // Who already registered theirs on their dashboard enters via "Try anyway".
  function semLogin(r) {
    const c = el('div', 'ligar-cartao'), guia = el('a', 'primary-button ligar-guia', tx('Ver como na Composio')), tentar = botao('text-button', tx('Tentar mesmo assim'));
    guia.href = `https://docs.composio.dev/toolkits/${encodeURIComponent(r.id)}`; guia.target = '_blank'; guia.rel = 'noopener noreferrer';
    tentar.addEventListener('click', seguro(tentar, () => entrar(r, pedido(r))));
    const acoes = el('div', 'ligar-acoes'); acoes.append(guia, tentar);
    c.append(marca(r.nome, r.marca), el('p', 'ligar-falta', tx`${r.nome} só conecta com um app de desenvolvedor seu, criado no site dele e cadastrado no painel da Composio.`), acoes);
    mostrar(c); guia.focus();
  }
  const pedido = (r) => ({ id: r.id, ...(r.catalogo && { catalogo: true }) });

  function cartao(r) {
    if (r.semLogin) return semLogin(r);
    const c = el('div', 'ligar-cartao'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, r.nome), el('span', `ligar-selo${r.selo === 'oficial' ? ' oficial' : ''}`, r.selo === 'oficial' ? tx('Servidor oficial do app') : tx('Pela Composio')));
    const ir = botao('primary-button ligar-entrar', tx`Entrar com ${r.nome}`), outro = botao('text-button', OUTRO);
    ir.addEventListener('click', seguro(ir, () => entrar(r, pedido(r))));
    outro.addEventListener('click', limpar);
    const acoes = el('div', 'ligar-acoes'); acoes.append(ir, outro);
    c.append(marca(r.nome, r.marca), txt, acoes, el('p', 'ligar-nota', tx('Você entra com a conta do escritório numa aba nova. O agente só usa o que você liberar para cada pessoa.')));
    mostrar(c); ir.focus();
  }

  function naoAchou(nome, mensagem) {
    const c = el('div', 'ligar-cartao vazio');
    c.append(el('strong', null, tx`"${nome}" não está no catálogo`), el('p', 'ligar-nota', mensagem || tx('Ainda não dá para conectar este app pelo painel.')));
    const endereco = botao('text-button', tx('Ligar pelo endereço')); endereco.addEventListener('click', () => manual()); c.append(endereco);
    const outro = botao('text-button', OUTRO); outro.addEventListener('click', limpar); c.append(outro);
    mostrar(c);
  }

  // A system by its address: the login follows the same path as a found app. `typed`: what was typed, when coming back to it.
  function manual(typed = {}) {
    esperando = null; dizer('');
    const f = el('form', 'ligar-form'); f.noValidate = true;
    const rotulo = el('label', null, tx('Endereço MCP do sistema')), url = el('input'), erro = el('p', 'ligar-erro'), equipe = teamChoice(typed.equipe);
    url.type = 'url'; url.placeholder = 'https://…/mcp'; url.autocomplete = 'off'; url.spellcheck = false; url.id = 'ligar-url'; rotulo.htmlFor = url.id; url.value = typed.url ?? '';
    erro.id = 'ligar-url-erro'; erro.setAttribute('role', 'alert'); erro.hidden = true;
    const ir = el('button', 'primary-button', tx('Entrar no sistema')); ir.type = 'submit';
    f.append(rotulo, url, erro, equipe, ...[guideLink()].filter(Boolean), footer(cancelButton(), ir));
    f.addEventListener('submit', (e) => { e.preventDefault(); const endereco = url.value.trim(), id = idFromAddress(endereco);
      erro.hidden = Boolean(id); erro.textContent = id ? '' : tx('O endereço começa com https://. Confira com quem cuida do sistema.');
      if (id) url.removeAttribute('aria-invalid'); else { url.setAttribute('aria-invalid', 'true'); url.setAttribute('aria-describedby', erro.id); url.focus(); return; }
      // Until the system says its name, what is known is where it is.
      const r = { id, nome: new URL(endereco).host, tipo: 'mcp' };
      seguro(ir, () => entrar(r, { id, url: endereco, equipe: equipe.isOn() }))();
    });
    stepView(tx('Ligar pelo endereço'), f); url.focus();
  }
  // The connection's id, out of its address: "mcp.almoxa.example" is "almoxa". '' when it is not an https address.
  function idFromAddress(endereco) {
    try {
      const { protocol, hostname } = new URL(endereco), partes = hostname.split('.').filter((x) => !['www', 'mcp', 'api'].includes(x));
      return protocol === 'https:' ? (partes.at(-2) || partes[0] || '').replace(/[^a-z0-9]/g, '_') : '';
    } catch { return ''; }
  }

  // The login of a system: this window waits, and goes on when the other tab comes back.
  function waitForSystem(r, corpo) {
    const waiting = el('div', 'ligar-esperando'); waiting.setAttribute('role', 'status'); waiting.innerHTML = anelHtml(28);
    waiting.append(el('p', null, tx('Entre com a sua conta na aba que abriu. Esta janela segue sozinha quando você terminar.')));
    stepView(tx`Entre no ${r.nome}`, waiting, footer(cancelButton(r.id)));
    const channel = new BroadcastChannel(TAB_CHANNEL); loginTab = { r, corpo, channel };
    channel.onmessage = ({ data }) => {
      if (data?.tipo !== 'voltou' || data.id !== r.id || !raiz.getClientRects().length) return; // a closed dialog does not go on
      channel.postMessage({ tipo: 'assumi', id: r.id });
      if (data.erro) loginFailed(r, corpo); else confirmar(r).catch((e) => dizer(e.message, true));
    };
  }
  // In the tab that came back: does another one take it from here?
  async function otherTabTookOver(id, erro) {
    const channel = new BroadcastChannel(TAB_CHANNEL);
    const tookOver = await new Promise((ok) => {
      channel.onmessage = ({ data }) => { if (data?.tipo === 'assumi' && data.id === id) ok(true); };
      channel.postMessage({ tipo: 'voltou', id, erro }); setTimeout(ok, 500, false);
    });
    channel.close(); return tookOver;
  }
  function loginFailed(r, corpo) {
    const ir = botao('primary-button', tx('Tentar de novo'));
    ir.addEventListener('click', corpo ? seguro(ir, () => entrar(r, corpo)) : () => manual());
    stepView(tx('O login não terminou'), el('p', null, corpo ? tx`O ${r.nome} não confirmou a sua entrada. Nada foi ligado, e o endereço e a escolha da equipe continuam guardados.` : tx`O ${r.nome} não confirmou a sua entrada. Nada foi ligado.`), footer(cancelButton(r.id), ir));
    ir.focus();
  }

  function aguardando(r, corpo) {
    if (r.tipo === 'mcp') return waitForSystem(r, corpo);
    const c = el('div', 'ligar-cartao espera'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, tx`Entre no ${r.nome} na aba que abriu`), el('span', 'ligar-nota', tx('Quando voltar para cá, ele aparece na lista para você escolher o acesso.')));
    const sair = botao('text-button', tx('Cancelar')); sair.addEventListener('click', limpar);
    c.append(marca(r.nome, r.marca), txt, sair);
    mostrar(c); esperando = r;
  }
  addEventListener('focus', async () => {
    const r = esperando; if (!r) return;
    esperando = null; dizer(tx('Conferindo o login…'));
    try { await api('/api/composio/atualizar', { toolkit: r.id }); await aoLigar(r.id); pronto(r); } catch (e) { dizer(e.message || tx('Não consegui conferir o login.'), true); esperando = r; }
  });

  function pronto(r) {
    const c = el('div', 'ligar-cartao ok'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, tx`${r.nome} ligado ao escritório`), el('span', 'ligar-nota', tx('Ele já está na lista. Escolha o acesso de cada pessoa.')));
    const outro = botao('text-button', LIGAR_OUTRO); outro.addEventListener('click', limpar);
    c.append(marca(r.nome, r.marca), txt, outro); mostrar(c); dizer('');
  }

  function token(r, equipe) {
    const f = el('form', 'ligar-form'), rotulo = el('label', null, tx`Seu token do ${r.nome}`), t = el('input');
    t.type = 'password'; t.required = true; t.autocomplete = 'off'; t.id = 'ligar-token'; rotulo.htmlFor = t.id;
    const ir = el('button', 'primary-button', tx('Conferir e ligar')); ir.type = 'submit'; f.append(rotulo, t, footer(cancelButton(r.id), ir));
    f.addEventListener('submit', (e) => { e.preventDefault(); seguro(ir, async () => { await api('/api/fontes/token', { id: r.id, token: t.value.trim() }); await confirmar(r); })(); });
    stepView(tx`${r.nome} não tem login automático`, el('p', null, equipe ? tx`Gere um token na sua conta do ${r.nome} e cole aqui. O de cada pessoa você cola na ficha dela, em Pessoas.` : tx`Gere um token na sua conta do ${r.nome} e cole aqui.`), f);
    t.focus();
  }

  function toolList(titulo, ferramentas) {
    if (!ferramentas.length) return null;
    const c = el('div'), ul = el('ul');
    for (const f of ferramentas.slice(0, MAX_TOOLS)) ul.append(el('li', null, f.titulo));
    if (ferramentas.length > MAX_TOOLS) ul.append(el('li', 'mais', tx`e mais ${ferramentas.length - MAX_TOOLS}`));
    c.append(el('h3', null, titulo), ul); return c;
  }
  async function confirmar(r) {
    dizer(tx('Lendo o que o app permite fazer…'));
    const f = await api('/api/fontes/ferramentas', { id: r.id }); dizer('');
    const nome = f.nome || r.nome, tem = f.ferramentas.length > 0, mudam = f.ferramentas.filter((x) => x.muda), openSystem = f.podeEquipe === false;
    const columns = el('div', 'ligar-ferramentas');
    columns.append(...[toolList(tx('Só leem'), f.ferramentas.filter((x) => !x.muda)), toolList(tx('Mudam algo'), mudam)].filter(Boolean));
    const rule = [mudam.length && tx('As que mudam algo continuam pedindo aprovação.'), !openSystem && tx('A lista vale para você e para a equipe.')].filter(Boolean).join(' ');
    // Marked already: taking the mark off is done in the list, which says who loses the access.
    const equipe = f.jaEquipe ? null : teamChoice(f.equipe, openSystem);
    const nao = botao('text-button', tx('Cancelar')), ok = botao('primary-button', openSystem ? tx('Ligar só para mim') : tx('Liberar ferramentas'));
    nao.addEventListener('click', seguro(nao, async () => { if (!f.jaLigado) await api('/api/fontes/descartar', { id: r.id }); limpar(); }, tx('Cancelando…')));
    ok.addEventListener('click', seguro(ok, async () => {
      const feito = await api('/api/fontes/confirmar', { id: r.id, ...(equipe && { equipe: equipe.isOn() }) });
      await aoLigar(r.id); released({ ...r, nome, marca: f.marca ?? r.marca }, { equipe: feito.equipe === true, soToken: feito.soToken === true, openSystem });
    }));
    stepView(openSystem ? tx`${nome} não pede login` : tx`O que os agentes podem fazer no ${nome}`,
      openSystem && el('p', null, tx`Dá para ligar, mas só para você. Sem login, o ${nome} não sabe quem está pedindo, e a equipe não teria como entrar cada um com a própria conta.`),
      tem ? columns : el('p', null, tx('Este app não tem ferramentas para os agentes.')), tem && rule && el('p', 'ligar-quieto', rule), tem && equipe, footer(nao, tem && ok));
    (tem ? ok : nao).focus();
  }

  function released(r, { equipe, soToken, openSystem }) {
    if (!embutido && !equipe) return pronto(r); // on the person sheets, the next step is each one's access
    const doneButton = botao('primary-button', tx('Concluir')), peopleLink = el('a', 'secondary-button', tx('Abrir Pessoas')); peopleLink.href = '/pessoas';
    doneButton.addEventListener('click', limpar); dizer('');
    stepView(tx`${r.nome} ligado`, el('p', null, openSystem ? tx('Só você usa este sistema.') : !equipe ? tx('Só você usa, com a sua conta. Para a equipe usar, ligue a chave “A equipe usa” na lista.')
      // Without an address on the internet, or without an automatic login, no link is ever sent.
      : soToken || context().enderecoNaInternet === false ? tx('Falta colar o token de cada pessoa, na ficha dela em Pessoas.')
      : tx`A equipe já pode pedir. Na primeira vez, cada pessoa recebe na conversa um link só dela para entrar no ${r.nome}.`), footer(equipe && peopleLink, doneButton));
    doneButton.focus();
  }

  // Screen catalog: "Connect" goes straight to login, without search by name. Called on click (the new tab opens before await).
  raiz.ligar = (app) => {
    const r = { id: app.id, nome: app.nome, marca: app.marca, tipo: 'composio', catalogo: true, semLogin: app.semLogin === true };
    esperando = null; dizer(''); mostrar();
    if (r.semLogin) return semLogin(r);
    aguardando(r);
    // Failed: the app card, with "Sign in with" to try again, and the error below.
    entrar(r, pedido(r)).catch((e) => { cartao({ ...r, selo: tx('via Composio') }); dizer(e.message || tx('Não foi possível abrir o login.'), true); });
  };
  // "Connect by address": a system that is not in the catalog.
  raiz.manual = () => manual();
  // Another part of the screen may send a name to search (the list filter, when it finds nothing).
  raiz.procurar = (nome) => { campo.value = nome; raiz.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); procurar(); };
  raiz.focar = () => campo.focus();
  // Return from a system's login (?fonte=<id>, or ?fonte_erro=<id>, "1" when nobody knows which): the tab that was waiting goes on, or this one does.
  raiz.retornar = async (id, erro = false) => {
    if (!id || id === '1') { dizer(tx('O login não foi concluído. Tente de novo.'), true); return; }
    const r = { id, nome: id.replace(/^./, (l) => l.toUpperCase()), tipo: 'mcp' };
    if (await otherTabTookOver(id, erro)) {
      stepView(tx('Continue na outra aba'), el('p', null, tx('O login voltou para a aba em que você começou. Esta aqui pode ser fechada.')));
      window.close(); return;
    }
    if (erro) loginFailed(r); else await confirmar(r).catch((e) => dizer(e.message, true));
  };
  return raiz;
}
