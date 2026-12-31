// "Linked systems" on the Connections screen: each system connected by its address, what its tools do, who has signed in and the "the team
// uses it" switch. It does not depend on Composio. Taking the mark off asks first, and says who loses the access.
//
//   createLinkedSystems({ api, open, refresh })
//     open()      opens "connect by address"
//     refresh()   rereads the state and calls `show` with it
//   .show({ todas, leitura, enderecoNaInternet, guia })   `leitura`: null | 'so-dono' | 'falhou'
import { listNames, tx } from './language.mjs';
import { accessLost, teamSwitch } from './connect-app.mjs';
import { anelHtml, ocupar } from './waiting.mjs';

const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function el(tag, className, ...children) { const e = document.createElement(tag); if (className) e.className = className; e.append(...children.filter((c) => c != null)); return e; }
function button(className, text) { const b = el('button', className, text); b.type = 'button'; return b; }

export function toolSummary({ leem, mudam }) {
  const reads = leem === 1 ? tx('1 lê') : tx`${leem} leem`, changes = mudam === 1 ? tx('1 muda algo') : tx`${mudam} mudam algo`;
  return !mudam ? reads : !leem ? changes : `${reads}, ${changes}`;
}

export function createLinkedSystems({ api, open, refresh }) {
  const root = el('section', 'sistemas'), title = el('h2', null, tx('Sistemas ligados')), top = el('div', 'sis-topo', title), body = el('div');
  title.id = 't-sistemas'; root.setAttribute('aria-labelledby', title.id);
  const guide = el('a', 'sis-guia', tx('Como funciona o login da equipe')); guide.target = '_blank'; guide.rel = 'noopener noreferrer'; guide.hidden = true;
  const connect = button('acao sis-ligar'); connect.id = 'ligar-endereco'; connect.innerHTML = PLUS; connect.append(el('span', null, tx('Ligar pelo endereço')));
  connect.addEventListener('click', open);
  top.append(guide, connect); root.append(top, body);
  const stop = el('dialog', 'ligar-dialogo sis-parar'); root.append(stop);
  stop.addEventListener('click', (e) => { if (e.target === stop) stop.close(); });

  let data = null, drawn = '';
  const busy = new Set(), notes = new Map(); // by id: { error, text }

  const note = (className, ...parts) => el('p', `sis-nota ${className}`, el('span', null, ...parts));
  const anchor = (text, href, outside) => { const a = el('a', null, text); a.href = href; if (outside) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; };

  function noAddress() {
    const [before, between, after = ''] = tx('O painel não tem endereço na internet, então o link de entrada não sai. Em {0} você cola o token de cada pessoa, ou veja {1}.').split(/\{\d\}/);
    return note('atencao caixa', before, anchor(tx('Pessoas'), '/pessoas'), ...(data.guia ? [between, anchor(tx('como dar um endereço ao painel'), data.guia, true), after] : [tx(' você cola o token de cada pessoa.')]));
  }

  function logo(f) {
    const chip = el('span', 'sis-marca'); chip.setAttribute('aria-hidden', 'true');
    const initial = f.nome.charAt(0).toUpperCase();
    if (!f.marca) { chip.textContent = initial; return chip; }
    const img = el('img'); img.src = f.marca; img.alt = ''; img.addEventListener('error', () => { chip.textContent = initial; }, { once: true });
    chip.append(img); return chip;
  }

  function row(f) {
    const s = f.sistema, n = s.entraram.length, waiting = busy.has(s.id), said = notes.get(s.id);
    const desc = el('small', null, s.podeEquipe ? s.endereco : tx('Não pede login, então a equipe não pode usar')); desc.id = `sis-${s.id}`;
    const who = el('span', 'sis-quem', !s.equipe ? tx('Só você') : anchor(!n ? tx('Ninguém entrou ainda') : n === 1 ? tx`1 de ${s.pessoas} entrou` : tx`${n} de ${s.pessoas} entraram`, '/pessoas'));
    const toggle = teamSwitch(s.equipe, tx`A equipe usa ${f.nome}`);
    toggle.dataset.sistema = s.id; toggle.setAttribute('aria-describedby', desc.id);
    // The mark comes off even from a system that lost its login; putting it on needs one.
    toggle.disabled = waiting || (!s.podeEquipe && !s.equipe);
    toggle.addEventListener('click', () => flip(f));
    const side = el('div', 'sis-chave', el('span', 'sis-rotulo', tx('A equipe usa')));
    if (waiting) side.insertAdjacentHTML('beforeend', anelHtml(18));
    side.append(toggle);
    const li = el('li', 'sis-linha', el('div', 'sis-nome', logo(f), el('div', null, el('strong', null, f.nome), desc)), el('span', 'sis-faz', toolSummary(s)), who, side);
    if (said) { const p = note(said.error ? 'erro' : 'atencao', said.text); p.setAttribute('role', 'status'); li.append(p); }
    return li;
  }

  function draw() {
    if (!data) return;
    root.hidden = data.leitura === 'so-dono';
    guide.hidden = !data.guia; if (data.guia) guide.href = data.guia;
    const systems = data.todas.filter((f) => f.sistema), view = JSON.stringify([systems, data.leitura, data.enderecoNaInternet, data.guia, [...busy], [...notes]]);
    if (view === drawn) return; // a reread that changed nothing does not swap the switch under the finger
    drawn = view;
    const focus = body.contains(document.activeElement) ? document.activeElement.dataset.sistema : null;
    if (data.leitura === 'falhou') {
      const b = button('acao', tx('Tentar de novo')); b.addEventListener('click', () => ocupar(b, tx('Carregando'), refresh));
      body.replaceChildren(el('div', 'sis-vazio', note('erro', tx('Não deu para carregar os sistemas ligados. Quem já usa continua usando.')), b));
    } else if (!systems.length) {
      body.replaceChildren(el('div', 'sis-vazio', el('p', null, tx('Nenhum sistema ligado ainda. Cole o endereço MCP de um sistema da empresa e escolha se a equipe também usa, cada pessoa com a própria conta.'))));
    } else {
      const head = el('div', 'sis-cabeca', ...['Sistema', 'Ferramentas', 'Quem usa', 'A equipe usa'].map((t) => el('span', null, tx(t)))); head.setAttribute('aria-hidden', 'true');
      const ul = el('ul', 'sis-lista', ...systems.map(row)); ul.setAttribute('aria-labelledby', title.id);
      body.replaceChildren(...(data.enderecoNaInternet ? [] : [noAddress()]), head, ul);
    }
    if (focus) focusOn(focus);
  }

  const focusOn = (id) => body.querySelector(`[data-sistema="${id}"]`)?.focus();
  // Rereads before letting go of the switch, so it never shows the old position in between.
  async function change({ nome, sistema: { id } }, equipe) {
    notes.delete(id); busy.add(id); draw();
    try {
      const r = await api('/api/fontes/equipe', { id, equipe });
      if (r.unconfirmed?.length) notes.set(id, { text: tx`Os acessos foram apagados aqui, mas o ${nome} não confirmou o corte de ${listNames(r.unconfirmed)}. Confira lá se o acesso saiu.` });
    } catch (e) { notes.set(id, { error: true, text: e.message || tx('Não foi possível concluir.') }); }
    await refresh().catch(() => {});
    busy.delete(id); draw(); focusOn(id);
  }

  async function flip(f) {
    const { id } = f.sistema;
    if (!f.sistema.equipe) return change(f, true);
    // Who has signed in may have changed since the page opened: the question is about who is in now.
    busy.add(id); draw();
    await refresh().catch(() => {});
    busy.delete(id); draw(); focusOn(id);
    const now = data.todas.find((x) => x.sistema?.id === id);
    if (now?.sistema.equipe) ask(now);
  }

  function ask(f) {
    const { entraram } = f.sistema, n = entraram.length;
    const h = el('h2', null, tx`Parar de usar o ${f.nome} com a equipe?`), x = button('ligar-fechar'); h.id = 't-parar'; x.innerHTML = CLOSE; x.setAttribute('aria-label', tx('Fechar'));
    const [count, names] = accessLost(entraram), who = el('p', null, names ? el('strong', null, count) : count, names);
    const no = button('acao fantasma', tx('Cancelar')), yes = button('acao sis-tirar', n ? tx('Tirar o acesso da equipe') : tx('Tirar da equipe'));
    stop.setAttribute('aria-labelledby', h.id);
    stop.replaceChildren(el('div', 'ligar-dialogo-topo', h, x), who, el('p', null, tx`O Revy apaga os acessos aqui e pede ao ${f.nome} para cortar também. Você continua usando com a sua conta.`), el('div', 'sis-pe', no, yes));
    for (const b of [x, no]) b.addEventListener('click', () => stop.close());
    yes.addEventListener('click', () => { stop.close(); change(f, false); });
    stop.showModal(); no.focus();
  }

  const bone = (w, h = 12, r = 6) => { const s = el('span', 'osso'); Object.assign(s.style, { width: `${w}px`, height: `${h}px`, borderRadius: `${r}px`, maxWidth: '100%' }); return s; };
  const boneRow = () => el('div', 'sis-linha', el('div', 'sis-nome', bone(36, 36, 10), bone(150)), bone(120), bone(100), el('div', 'sis-chave', bone(44, 26, 13)));
  const loading = el('div', 'sis-espera', boneRow(), boneRow()); loading.setAttribute('aria-hidden', 'true');
  body.append(loading);
  return { element: root, show(next) { data = next; draw(); } };
}
