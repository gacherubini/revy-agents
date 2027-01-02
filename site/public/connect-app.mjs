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
// "Search another" and "Connect another" become "Back to apps" and "Done" and call `aoFechar`. `onTitle(text, step)`: the dialog's title at each
// step, and "Passo 1 de 3" ('' when it is not one of the three).
// `context()`: { enderecoNaInternet } from /api/estado, for what the team's login needs.
import { anelHtml, ocupar } from './waiting.mjs';
import { listNames, tx } from './language.mjs';
import { guideButton } from './team-login-guide.mjs';
const SUGESTOES = [tx('Notion'), tx('Slack'), tx('Trello'), 'HubSpot'];

function el(tag, classe, texto) { const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }
function botao(classe, texto) { const b = el('button', classe, texto); b.type = 'button'; return b; }
const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
const CHECK = icon('<path d="m5 12.5 4.5 4.5L19 7.5"/>'), CROSS = icon('<path d="M6 6l12 12M18 6 6 18"/>'), KEY = icon('<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3 3 2.5 2.5"/>'), ARROW = icon('<path d="m9 6 6 6-6 6"/>');
export const PENCIL = icon('<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13 7 4 4"/>');
const EYE = icon('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>');
const PEOPLE = icon('<circle cx="9" cy="8" r="3.2"/><path d="M3 20v-1.5a6 6 0 0 1 12 0V20m1-15a3.2 3.2 0 0 1 0 6.2M21 20v-1.5a6 6 0 0 0-3.4-5.4"/>');
const HELP = icon('<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2.9-1.2 1.7M12 16.6v.1"/>');
const GLOBE = icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z"/>');
const REVY = '<svg viewBox="-80 -630 670 670" aria-hidden="true"><path d="M60 -60V-330A190 190 0 0 1 250 -520" fill="none" stroke="currentColor" stroke-width="120" stroke-linecap="round"/><circle cx="440" cy="-520" r="70" fill="currentColor"/></svg>';
// The logo, always on white; without one, or when the image fails, the first letter; without a name, a globe.
export function marca(nome, url) {
  const chip = el('span', 'ligar-marca'); chip.setAttribute('aria-hidden', 'true');
  const plain = () => { chip.classList.add('sem-logo'); if (nome) chip.textContent = [...nome][0].toUpperCase(); else chip.innerHTML = GLOBE; };
  if (!url) { plain(); return chip; }
  const i = el('img'); i.src = url; i.alt = ''; i.onerror = plain; chip.append(i);
  return chip;
}
// Revy, the system and the thread between them, which says how the connection is going: 'waiting' | 'failed' | 'token' | 'connected'.
function pair(state, r) {
  const box = el('div', 'ligar-par'), revy = el('span', 'ligar-marca revy'), thread = el('span', 'ligar-fio'), mark = { failed: CROSS, token: KEY, connected: CHECK }[state];
  box.dataset.state = state; revy.innerHTML = REVY;
  for (const e of [revy, thread]) e.setAttribute('aria-hidden', 'true');
  if (mark) { thread.append(el('i')); thread.firstChild.innerHTML = mark; }
  box.append(revy, thread, marca(r.nome, r.marca), el('b', null, 'Revy'), el('b', null, whatItIs(r)));
  return box;
}
// What is known of the system so far: its name, or where it is. Never a guess taken from the address.
const whatItIs = (r) => r.nome || r.host || tx('Sistema');
// A labelled field with a hint below; `fail(text)` puts the reason in its place, until the person writes again, and the focus on it. `hint` may be empty.
function field(id, label, hint, props) {
  const box = el('div', 'ligar-campo'), l = el('label', null, label), input = Object.assign(el('input'), { id, autocomplete: 'off', spellcheck: false, ...props }), note = el('small', null, hint);
  l.htmlFor = id; note.id = `${id}-nota`; note.hidden = !hint; input.setAttribute('aria-describedby', note.id);
  input.addEventListener('input', () => { if (!input.hasAttribute('aria-invalid')) return; input.removeAttribute('aria-invalid'); note.removeAttribute('role'); note.className = ''; note.textContent = hint; note.hidden = !hint; });
  box.append(l, input, note);
  return Object.assign(box, { input, fail(text) { note.hidden = false; note.className = 'erro'; note.setAttribute('role', 'alert'); note.textContent = text; input.setAttribute('aria-invalid', 'true'); input.focus(); } });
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
const TAB_CHANNEL = 'revy-login-do-sistema', MAX_TOOLS = 5;
// What the tab that began the login knows of the system, for the one that comes back with nobody waiting.
const KEPT_LOGIN = 'revy-ligando';
const forgetLogin = () => localStorage.removeItem(KEPT_LOGIN);
function keptLogin(id) {
  try { const kept = JSON.parse(localStorage.getItem(KEPT_LOGIN)); return kept?.r.id === id ? kept : null; } catch { return null; }
}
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
  const closeLoginTab = () => { if (!loginTab) return; loginTab.channel.close(); loginTab = null; forgetLogin(); };
  // The message goes along with the step's buttons, where it is always in sight; without a step, below everything.
  const mostrar = (...filhos) => { closeLoginTab(); onTitle(tx('Conectar app'), ''); palco.replaceChildren(...filhos); raiz.append(msg); atalhos.hidden = filhos.length > 0; };
  // A step of connecting a system: `step` 1 to 3 (address, sign-in, tools) or 0, its title, what it shows and the buttons at the foot. The title is
  // the dialog's or, outside a dialog, on top of the content. `submit`: what Enter and the submit button do.
  function stepView(step, titulo, filhos, botoes = [], submit = null) {
    const view = el('form', 'ligar-janela'), body = el('div', 'ligar-corpo'), count = step ? tx`Passo ${step} de 3` : '';
    view.noValidate = true; view.addEventListener('submit', (e) => { e.preventDefault(); submit?.(); });
    mostrar(view);
    if (embutido) onTitle(titulo, count);
    else { const top = el('div', 'ligar-topo'); top.append(el('strong', 'ligar-titulo', titulo), el('span', 'ligar-passo', count)); view.append(top); }
    body.append(...filhos.filter(Boolean)); view.append(body);
    if (botoes.length) { const foot = el('div', 'ligar-pe'); foot.append(msg, ...botoes.filter(Boolean)); view.append(foot); }
    return view;
  }
  const submitButton = (texto) => { const b = el('button', 'primary-button', texto); b.type = 'submit'; return b; };
  // `id`: the system whose login is given up half way. Its logo was already saved; one that is connected stays as it is (409).
  const cancelButton = (id) => { const b = botao('text-button', tx('Cancelar')); b.addEventListener('click', () => { if (id) api('/api/fontes/descartar', { id }).catch(() => {}); limpar(); }); return b; };
  // "The team uses it", with what is missing when the dashboard has no address on the internet and, with `guide`, how it works. `.isOn()`: the choice.
  function teamChoice(initial, guide) {
    let on = initial === true;
    const box = el('div', 'ligar-equipe'), text = el('div'), note = el('p', 'ligar-atencao'), why = el('span', null, tx('O painel não tem endereço na internet, então o link de entrada não sai. Você ainda pode colar o token de cada pessoa na ficha dela.'));
    why.append(' ', guideButton('', tx('Ver o que fazer'), 'address')); note.append(why);
    text.append(el('strong', null, tx('A equipe usa')), el('small', null, tx('Cada pessoa entra com a própria conta. Ninguém usa a sua.')));
    const update = () => { note.hidden = !on || context().enderecoNaInternet !== false; };
    const toggle = teamSwitch(on, tx('A equipe usa'), (next) => { on = next; update(); });
    update();
    const line = el('div', 'ligar-equipe-linha'); line.innerHTML = PEOPLE; line.append(text, toggle); box.append(line, note);
    if (guide) { const g = guideButton('ligar-guia-equipe', el('span', null, tx('Como funciona o login da equipe'))); g.insertAdjacentHTML('afterbegin', HELP); g.insertAdjacentHTML('beforeend', ARROW); box.append(g); }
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
      if (x.conectado) { aba?.close(); return readTools(r); }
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

  // A system by its address: the login follows the same path as a found app.
  function manual() {
    esperando = null; dizer('');
    const address = field('ligar-url', tx('Endereço MCP do sistema'), tx('Quem cuida do sistema sabe qual é. Costuma terminar em /mcp.'), { type: 'url', placeholder: 'https://…/mcp' }), equipe = teamChoice(false, true), ir = submitButton(tx('Entrar no sistema'));
    stepView(1, tx('Ligar pelo endereço'), [address, equipe], [el('small', null, tx('O login abre em outra aba.')), cancelButton(), ir], () => {
      const url = address.input.value.trim(), id = idFromAddress(url);
      if (!id) return address.fail(tx('O endereço começa com https://. Confira com quem cuida do sistema.'));
      const r = { id, host: new URL(url).host, tipo: 'mcp' };
      seguro(ir, () => entrar(r, { id, url, equipe: equipe.isOn() }))();
    });
    address.input.focus();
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
    const status = el('p', null, tx('Entre com a sua conta na aba que abriu. Esta janela segue sozinha quando você terminar.')); status.setAttribute('role', 'status');
    stepView(2, r.nome ? tx`Entre no ${r.nome}` : tx('Entre no sistema'), [pair('waiting', r), status], [cancelButton(r.id)]);
    const channel = new BroadcastChannel(TAB_CHANNEL); loginTab = { r, corpo, channel };
    localStorage.setItem(KEPT_LOGIN, JSON.stringify({ r, corpo }));
    channel.onmessage = ({ data }) => {
      if (data?.tipo !== 'voltou' || data.id !== r.id || !raiz.getClientRects().length) return; // a closed dialog does not go on
      channel.postMessage({ tipo: 'assumi', id: r.id, system: { nome: r.nome, host: r.host, marca: r.marca } });
      if (data.erro) loginFailed(r, corpo); else readTools(r);
    };
  }
  // In the tab that came back: does another one take it from here? What that one knows of the system, or null.
  async function otherTabTookOver(id, erro) {
    const channel = new BroadcastChannel(TAB_CHANNEL);
    const system = await new Promise((ok) => {
      channel.onmessage = ({ data }) => { if (data?.tipo === 'assumi' && data.id === id) ok(data.system ?? {}); };
      channel.postMessage({ tipo: 'voltou', id, erro }); setTimeout(ok, 500, null);
    });
    channel.close(); return system;
  }
  function loginFailed(r, corpo) {
    const ir = botao('primary-button', tx('Tentar de novo')), kept = corpo?.url && el('dl', 'ligar-guardado');
    if (kept) for (const [what, value] of [[tx('Endereço'), corpo.url], [tx('Quem vai usar'), corpo.equipe ? tx('Você e a equipe') : tx('Só você')]]) { const d = el('div'); d.append(el('dt', null, what), el('dd', null, value)); kept.append(d); }
    const said = kept ? tx`O ${whatItIs(r)} não confirmou a sua entrada, então nada foi ligado. O que você já escolheu continua guardado:`
      : r.nome ? tx`O ${r.nome} não confirmou a sua entrada. Nada foi ligado.` : tx('O sistema não confirmou a sua entrada. Nada foi ligado.');
    ir.addEventListener('click', corpo ? seguro(ir, () => entrar(r, corpo)) : () => manual());
    stepView(2, tx('O login não terminou'), [pair('failed', r), el('p', null, said), kept], [cancelButton(r.id), ir]);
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
    const own = field('ligar-token', tx`Seu token do ${whatItIs(r)}`, '', { type: 'password' }), ir = submitButton(tx('Conferir e ligar'));
    // The form stays until the token is known to work: a wrong one is corrected right here.
    stepView(2, tx`${whatItIs(r)} não tem login automático`, [pair('token', r), el('p', null, equipe ? tx`Gere um token na sua conta do ${whatItIs(r)} e cole aqui. O de cada pessoa você cola na ficha dela, em Pessoas.` : tx`Gere um token na sua conta do ${whatItIs(r)} e cole aqui.`), own], [cancelButton(r.id), ir], () => {
      const value = own.input.value.trim(), view = palco.firstChild;
      if (!value) return own.fail(tx('Cole o token para continuar.'));
      seguro(ir, async () => { await api('/api/fontes/token', { id: r.id, token: value }); const f = await api('/api/fontes/ferramentas', { id: r.id }); if (palco.firstChild === view) chooseTools(r, f); })();
    });
    own.input.focus();
  }

  const READS = () => [EYE, tx('Só leem'), tx('Consultam, sem mudar nada.')], CHANGES = () => [PENCIL, tx('Mudam algo'), tx('Continuam pedindo aprovação.')];
  // One of the two boxes of tools: five in sight, and the rest opens in place.
  function toolList([mark, titulo, said], ferramentas) {
    if (!ferramentas.length) return null;
    const c = el('section'), top = el('header'), ul = el('ul'), rest = ferramentas.slice(MAX_TOOLS);
    const item = (f) => el('li', null, f.titulo);
    top.innerHTML = mark; top.append(el('h3', null, titulo), el('span', null, ferramentas.length), el('small', null, said));
    ul.append(...ferramentas.slice(0, MAX_TOOLS).map(item)); c.append(top, ul);
    if (rest.length) {
      const more = botao('ligar-mais', tx`Ver mais ${rest.length}`);
      more.addEventListener('click', () => { const items = rest.map(item); ul.append(...items); more.remove(); items[0].tabIndex = -1; items[0].focus(); });
      c.append(more);
    }
    return c;
  }
  function toolBoxes(...boxes) { const d = el('div', 'ligar-ferramentas'); d.append(...boxes.filter(Boolean)); d.classList.toggle('uma', d.children.length === 1); return d; }
  // Reads what the system offers, with its name and logo in sight. A reading that fails says why, and can be tried again.
  async function readTools(r) {
    const who = el('div', 'ligar-quem-e'), text = el('div'), status = el('p', 'ligar-lendo'); status.setAttribute('role', 'status');
    status.innerHTML = anelHtml(20); status.append(tx('Lendo o que ele permite fazer…'));
    text.append(el('strong', null, whatItIs(r)), status); who.append(marca(r.nome, r.marca), text);
    const bones = ([mark, titulo], widths) => { const c = el('section'), top = el('header'), ul = el('ul'); top.innerHTML = mark; top.append(el('h3', null, titulo)); ul.setAttribute('aria-hidden', 'true'); ul.append(...widths.map((w) => { const b = el('li', 'osso'); b.style.width = `${w}%`; return b; })); c.append(top, ul); return c; };
    const again = botao('primary-button', tx('Tentar de novo')), boxes = toolBoxes(bones(READS(), [70, 52, 78, 60]), bones(CHANGES(), [70, 52, 78])); again.hidden = true;
    again.addEventListener('click', () => readTools(r));
    dizer('');
    const view = stepView(3, tx('O que os agentes podem fazer'), [who, boxes], [cancelButton(r.id), again]);
    try {
      const f = await api('/api/fontes/ferramentas', { id: r.id });
      if (palco.firstChild === view) chooseTools(r, f); // given up meanwhile, the answer changes nothing
    } catch (e) {
      if (palco.firstChild !== view) return;
      status.remove(); boxes.remove(); again.hidden = false; dizer(e.message || tx('Não foi possível concluir.'), true); again.focus();
    }
  }
  function chooseTools(r, f) {
    const found = f.nome || whatItIs(r), logo = f.marca ?? r.marca, mudam = f.ferramentas.filter((x) => x.muda), openSystem = f.podeEquipe === false;
    const name = field('ligar-nome', tx('Nome no Revy'), tx('É assim que você e a equipe vão ver o sistema.'), { maxLength: 40, value: found }), who = el('div', 'ligar-identidade');
    who.append(marca(found, logo), name);
    const nao = botao('text-button', tx('Cancelar'));
    nao.addEventListener('click', seguro(nao, async () => { if (!f.jaLigado) await api('/api/fontes/descartar', { id: r.id }); limpar(); }, tx('Cancelando…')));
    dizer('');
    const titulo = openSystem ? tx`O ${found} não pede login` : tx('O que os agentes podem fazer');
    if (!f.ferramentas.length) { stepView(3, titulo, [pair('failed', { ...r, nome: found, marca: logo }), el('p', null, tx('Este app não tem ferramentas para os agentes.'))], [nao]); nao.focus(); return; }
    // Marked already: taking the mark off is done in the list, which says who loses the access. Without a login, only the owner can use it.
    const equipe = f.jaEquipe || openSystem ? null : teamChoice(f.equipe), ok = submitButton(openSystem ? tx('Ligar só para mim') : tx('Liberar ferramentas'));
    stepView(3, titulo, [who, openSystem && el('p', null, tx('Dá para ligar, mas só para você. Sem login, ele não sabe quem está pedindo, e a equipe não teria como entrar cada um com a própria conta.')),
      toolBoxes(toolList(READS(), f.ferramentas.filter((x) => !x.muda)), toolList(CHANGES(), mudam)), equipe], [nao, ok], () => {
      const nome = name.input.value.replace(/\s+/g, ' ').trim();
      if (!nome) return name.fail(tx('Escreva um nome para o sistema.'));
      seguro(ok, async () => {
        // The name only goes when the owner changed it: from then on it is theirs, and nothing automatic touches it.
        const feito = await api('/api/fontes/confirmar', { id: r.id, ...(nome !== found && { nome }), ...(!f.jaEquipe && { equipe: equipe?.isOn() ?? false }) });
        await aoLigar(r.id); released({ ...r, nome, marca: logo }, { equipe: feito.equipe === true, soToken: feito.soToken === true, openSystem });
      })();
    });
    ok.focus();
  }

  // Who can already use it, and what is missing for the others.
  function released(r, { equipe, soToken, openSystem }) {
    // Without an address on the internet, or without an automatic login, no link is ever sent.
    const missing = equipe && (soToken || context().enderecoNaInternet === false), list = el('ul', 'ligar-quem');
    const line = (tone, mark, subject, said) => { const li = el('li', tone), text = el('div'); li.innerHTML = mark; text.append(el('strong', null, subject), el('p', null, said)); li.append(text); list.append(li); };
    line('pode', CHECK, tx('Você'), openSystem ? tx('Já pode pedir aos agentes.') : tx('Já pode pedir aos agentes. Eles usam a sua conta.'));
    if (openSystem) line('', PEOPLE, tx('A equipe'), tx('Não usa, porque o sistema não pede login.'));
    else if (!equipe) line('', PEOPLE, tx('A equipe'), tx('Ainda não usa. Para a equipe usar, ligue a chave “A equipe usa” em Conexões, em Sistemas ligados pelo endereço.'));
    else if (missing) line('falta', KEY, tx('A equipe'), tx('Falta colar o token de cada pessoa, na ficha dela em Pessoas.'));
    else line('pode', CHECK, tx('A equipe'), tx`Já pode pedir. Na primeira vez, cada pessoa recebe na conversa um link só dela para entrar no ${r.nome}.`);
    const doneButton = botao(missing ? 'secondary-button' : 'primary-button', tx('Concluir')), peopleLink = el('a', missing ? 'primary-button ligar-pessoas' : 'secondary-button', tx('Abrir Pessoas')); peopleLink.href = '/pessoas';
    doneButton.addEventListener('click', limpar); dizer('');
    stepView(0, tx`${r.nome} ligado`, [pair('connected', r), list], missing ? [doneButton, peopleLink] : [equipe && peopleLink, doneButton]);
    (missing ? peopleLink : doneButton).focus();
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
  raiz.manual = manual;
  // Another part of the screen may send a name to search (the list filter, when it finds nothing).
  raiz.procurar = (nome) => { campo.value = nome; raiz.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); procurar(); };
  raiz.focar = () => campo.focus();
  // Return from a system's login (?fonte=<id>, or ?fonte_erro=<id>, "1" when nobody knows which): the tab that was waiting goes on, or this one does.
  raiz.retornar = async (id, erro = false) => {
    if (!id || id === '1') { dizer(tx('O login não foi concluído. Tente de novo.'), true); return; }
    const other = await otherTabTookOver(id, erro);
    if (other) {
      stepView(0, tx('Continue na outra aba'), [pair(erro ? 'failed' : 'connected', other), el('p', null, tx('O login voltou para a aba em que você começou. Esta aqui pode ser fechada.'))]);
      window.close(); return;
    }
    const { r = { id, tipo: 'mcp' }, corpo } = keptLogin(id) ?? {};
    forgetLogin();
    if (erro) loginFailed(r, corpo); else await readTools(r);
  };
  return raiz;
}
