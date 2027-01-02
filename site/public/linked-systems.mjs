// "Systems connected by address", at the end of the Connections screen: each one with its logo and its name (the owner changes it right
// there), what its tools do, who has signed in and the "the team uses it" switch. It does not depend on Composio. Taking the mark off asks
// first, and says who loses the access.
//
//   createLinkedSystems({ api, open, refresh })
//     open()      opens "connect by address"
//     refresh()   rereads the state and calls `show` with it
//   .show({ todas, leitura, enderecoNaInternet })   `leitura`: null | 'so-dono' | 'falhou'
import { listNames, tx } from './language.mjs';
import { PENCIL, accessLost, marca, teamSwitch } from './connect-app.mjs';
import { guideButton } from './team-login-guide.mjs';
import { anelHtml, ocupar } from './waiting.mjs';

const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
function el(tag, className, ...children) { const e = document.createElement(tag); if (className) e.className = className; e.append(...children.filter((c) => c != null)); return e; }
function button(className, text) { const b = el('button', className, text); b.type = 'button'; return b; }

export function toolSummary({ leem, mudam }) {
  const reads = leem === 1 ? tx('1 lê') : tx`${leem} leem`, changes = mudam === 1 ? tx('1 muda dados') : tx`${mudam} mudam dados`;
  return !mudam ? reads : !leem ? changes : `${reads}, ${changes}`;
}

export function createLinkedSystems({ api, open, refresh }) {
  const root = el('section', 'sistemas'), title = el('h2', null, tx('Sistemas ligados pelo endereço')), top = el('div', 'sis-topo', title), body = el('div');
  title.id = 't-sistemas'; root.setAttribute('aria-labelledby', title.id);
  const guide = guideButton('sis-guia', tx('Como funciona o login da equipe')), connect = button('acao sis-ligar'); connect.id = 'ligar-endereco'; connect.innerHTML = PLUS; connect.append(el('span', null, tx('Ligar pelo endereço')));
  connect.addEventListener('click', open);
  top.append(guide, connect); root.append(top, body);
  const stop = el('dialog', 'ligar-dialogo sis-parar'); root.append(stop);
  stop.addEventListener('click', (e) => { if (e.target === stop) stop.close(); });

  let data = null, drawn = '', editing = null; // editing: { id, form, input, reason }, the one name being changed
  const busy = new Set(), notes = new Map(); // by id: { error, text }

  const note = (className, ...parts) => el('p', `sis-nota ${className}`, el('span', null, ...parts));
  const anchor = (text, href) => { const a = el('a', null, text); a.href = href; return a; };

  function noAddress() {
    const [before, between, after = ''] = tx('O painel não tem endereço na internet, então o link de entrada não sai. Em {0} você cola o token de cada pessoa, ou veja {1}.').split(/\{\d\}/);
    return note('atencao caixa', before, anchor(tx('Pessoas'), '/pessoas'), between, guideButton('', tx('como dar um endereço ao painel'), 'address'), after);
  }

  // The same form stays through the redraws: a reread in the middle does not take what is being written.
  function rename({ nome, sistema: { id } }) {
    const input = Object.assign(el('input'), { value: nome, maxLength: 40, autocomplete: 'off', spellcheck: false }), save = button('acao pri', tx('Salvar')), cancel = button('acao fantasma', tx('Cancelar'));
    const form = el('form', 'sis-troca', input, save, cancel), reason = note('erro', ''), mine = { id, form, input, reason };
    form.noValidate = true; save.type = 'submit'; input.setAttribute('aria-label', tx('Nome do sistema')); reason.id = `sis-erro-${id}`; reason.hidden = true; reason.setAttribute('role', 'alert');
    const fail = (text) => { reason.firstChild.textContent = text; reason.hidden = false; input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', reason.id); if (editing === mine) input.focus(); };
    const clear = () => { reason.hidden = true; input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); };
    const leave = () => { if (editing !== mine) return; editing = null; draw(); pencilOf(id)?.focus(); };
    input.addEventListener('input', clear);
    cancel.addEventListener('click', leave);
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing && !cancel.disabled) { e.preventDefault(); leave(); } });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const typed = input.value.trim();
      if (!typed) return fail(tx('Escreva um nome para o sistema.'));
      ocupar(save, tx('Salvando'), async () => {
        clear(); input.readOnly = cancel.disabled = true;
        try {
          await api('/api/fontes/renomear', { id, nome: typed });
          await refresh().catch(() => {});
          leave();
        } catch (e) { fail(e instanceof TypeError ? tx('O nome não foi salvo. O painel não respondeu. Tente de novo.') : e.message); } // TypeError: the network is down
        finally { input.readOnly = cancel.disabled = false; }
      });
    });
    editing = mine; draw(); input.focus(); input.select();
  }

  function nameCell(f, desc) {
    if (editing?.id === f.sistema.id) return editing.form;
    const name = el('strong', null, f.nome), change = button('sis-lapis'); name.title = f.nome;
    change.innerHTML = PENCIL; change.title = tx('Trocar o nome'); change.setAttribute('aria-label', tx`Trocar o nome do ${f.nome}`); change.dataset.nome = f.sistema.id;
    change.addEventListener('click', () => rename(f));
    return el('div', null, el('div', 'sis-titulo', name, change), desc);
  }

  function row(f) {
    // The owner counts too: who connected the system has signed in to it.
    const s = f.sistema, n = s.entraram.length + (s.podeEquipe ? 1 : 0), total = s.pessoas + 1, waiting = busy.has(s.id), said = notes.get(s.id);
    const desc = el('small', null, s.podeEquipe ? s.endereco : tx('Não pede login, então a equipe não pode usar')); desc.id = `sis-${s.id}`;
    const who = el('span', 'sis-quem', !s.equipe ? tx('Só você') : anchor(!n ? tx('Ninguém entrou ainda') : n === 1 ? tx`1 de ${total} entrou` : tx`${n} de ${total} entraram`, '/pessoas'));
    const toggle = teamSwitch(s.equipe, tx`A equipe usa ${f.nome}`);
    toggle.dataset.sistema = s.id; toggle.setAttribute('aria-describedby', desc.id);
    // The mark comes off even from a system that lost its login; putting it on needs one.
    toggle.disabled = waiting || (!s.podeEquipe && !s.equipe);
    toggle.addEventListener('click', () => flip(f));
    const side = el('div', 'sis-chave', el('span', 'sis-rotulo', tx('A equipe usa')));
    if (waiting) side.insertAdjacentHTML('beforeend', anelHtml(18));
    side.append(toggle);
    const li = el('li', 'sis-linha', el('div', 'sis-nome', marca(f.nome, f.marca), nameCell(f, desc)), el('span', 'sis-faz', toolSummary(s)), who, side);
    if (said) { const p = note(said.error ? 'erro' : 'atencao', said.text); p.setAttribute('role', 'status'); li.append(p); }
    if (editing?.id === s.id) li.append(editing.reason);
    return li;
  }

  function draw() {
    if (!data) return;
    root.hidden = data.leitura === 'so-dono';
    const systems = data.todas.filter((f) => f.sistema), view = JSON.stringify([systems, data.leitura, data.enderecoNaInternet, [...busy], [...notes], editing?.id]);
    if (view === drawn) return; // a reread that changed nothing does not swap the switch under the finger
    drawn = view;
    const active = body.contains(document.activeElement) ? document.activeElement : null, { sistema, nome } = active?.dataset ?? {}, caret = editing && [editing.input.selectionStart, editing.input.selectionEnd];
    const empty = !data.leitura && !systems.length;
    // With no system there is one button, and it is in the box.
    connect.className = empty ? 'acao pri sis-ligar' : 'acao sis-ligar';
    if (!empty && !top.contains(connect)) top.append(guide, connect);
    if (data.leitura === 'falhou') {
      const b = button('acao', tx('Tentar de novo')); b.addEventListener('click', () => ocupar(b, tx('Carregando'), refresh));
      body.replaceChildren(el('div', 'sis-vazio', note('erro', tx('Não deu para carregar os sistemas ligados. Quem já usa continua usando.')), b));
    } else if (empty) {
      body.replaceChildren(el('div', 'sis-vazio', el('p', null, el('strong', null, tx('Nenhum sistema ligado ainda')), tx('Ligue um sistema da empresa, como o estoque ou os chamados, e peça a ele pelos agentes. A equipe também pode usar, cada pessoa com a própria conta.')), el('div', 'sis-vazio-pe', connect, guide)));
    } else {
      const head = el('div', 'sis-cabeca', ...['Sistema', 'Ações', 'Quem entrou', 'A equipe usa'].map((t) => el('span', null, tx(t)))); head.setAttribute('aria-hidden', 'true');
      const ul = el('ul', 'sis-lista', ...systems.map(row)); ul.setAttribute('aria-labelledby', title.id);
      body.replaceChildren(...(data.enderecoNaInternet ? [] : [noAddress()]), head, ul);
    }
    if (sistema) focusOn(sistema); else if (nome) pencilOf(nome)?.focus();
    else if (active && editing?.form.contains(active)) { active.focus(); editing.input.setSelectionRange(...caret); }
  }

  const pencilOf = (id) => body.querySelector(`[data-nome="${id}"]`);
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
  const boneRow = () => el('div', 'sis-linha', el('div', 'sis-nome', bone(40, 40, 10), el('div', null, bone(120), bone(180))), bone(130), bone(100), el('div', 'sis-chave', bone(44, 26, 13)));
  const loading = el('div', 'sis-espera', boneRow(), boneRow(), boneRow()); loading.setAttribute('aria-hidden', 'true');
  body.append(loading);
  return { element: root, show(next) { data = next; draw(); } };
}
