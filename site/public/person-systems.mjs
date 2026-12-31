// "Team systems", at the top of the Access tab of a person's sheet: whether they have signed in to each system the team uses, and what the
// owner does there: send the link again, paste a token, disconnect. Only states and dates come from the server. On the owner's own sheet it
// only shows the state. With no system the team uses, the block does not appear.
//
//   createPersonSystems({ api, refresh })
//     refresh()   rereads the people and calls `show` with them
//   .show({ person, address, guide })   `address`: does the dashboard have one on the internet?; `guide`: the page that explains it
import { locale, tx } from './language.mjs';
import { FUSO } from './timezone.mjs';
import { mostrarAviso } from './toast.mjs';
import { ocupar } from './waiting.mjs';

const CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const CHANNEL = { whatsapp: 'WhatsApp', telegram: 'Telegram' };
function el(tag, className, ...children) { const e = document.createElement(tag); if (className) e.className = className; e.append(...children.filter((c) => c != null)); return e; }
// `key`: how the button is found again after a redraw.
function button(className, text, key, onClick) { const b = el('button', className, text); b.type = 'button'; if (key) b.dataset.key = key; if (onClick) b.addEventListener('click', () => onClick(b)); return b; }
export const joined = (names) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);

const TIME = new Intl.DateTimeFormat(locale, { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const yearOf = (at) => new Intl.DateTimeFormat('en-US', { timeZone: FUSO, year: 'numeric' }).format(at);
const dateOf = (at) => new Intl.DateTimeFormat(locale, { timeZone: FUSO, day: 'numeric', month: 'short', ...(yearOf(at) !== yearOf(Date.now()) && { year: 'numeric' }) }).format(at).replace(/\./g, '').replace(/ de /g, ' ');

function stateOf({ estado, desde, expira, viaToken }) {
  const line = (tone, text, detail) => el('span', `sys-state ${tone}`, el('span', null, text, detail && ' ', detail && el('small', null, detail)));
  if (estado === 'entrou') return line('ok', tx('Entrou'), desde ? (viaToken ? tx`com token em ${dateOf(desde)}` : tx`em ${dateOf(desde)}`) : viaToken ? tx('com token') : null);
  if (estado === 'confirmar') return line('wait', tx('Falta confirmar'), tx`Autorizou às ${TIME.format(desde)}`);
  const sent = expira && tx`Link mandado às ${TIME.format(desde)}, vale até ${TIME.format(expira)}`;
  if (estado === 'precisa-entrar') return line('wait', tx('Precisa entrar de novo'), sent || tx`O login venceu em ${dateOf(desde)}`);
  return line('', tx('Não entrou'), sent);
}

export function createPersonSystems({ api, refresh }) {
  const title = el('h3', null, tx('Sistemas da equipe')), open = el('a', null, tx('Abrir Conexões')), body = el('div'), root = el('section', 'cartao', el('div', 'cartao-cabeca', title, open), body);
  title.id = 'team-systems-title'; root.id = 'team-systems'; root.setAttribute('aria-labelledby', title.id); root.hidden = true; open.href = '/conexoes';
  const ask = el('dialog', 'janela'); ask.id = 'disconnect-window'; ask.setAttribute('aria-labelledby', 'disconnect-title'); document.body.append(ask);

  let data = null, drawn = '', pasting = null; // pasting: { id, error }, the system whose token field is open
  const busy = new Set(), notes = new Map(); // by `${person}/${system}`; a note is { error, text }
  const nameOf = () => data.person.nome.split(' ')[0];

  function note(id, { error, text }) {
    const p = el('p', `sys-note${error ? ' erro' : ''}`, el('span', null, text)); p.setAttribute('role', 'status');
    if (!error) p.append(button('text-button', tx('Já conferi'), `seen-${id}`, () => { notes.delete(`${data.person.id}/${id}`); draw(); focusOn(id); }));
    return p;
  }
  // Why no link can be sent, once for the whole block.
  function reason(noAddress) {
    const text = el('span'), p = el('p', 'sys-note', text); p.id = 'team-systems-reason';
    if (!noAddress) text.append(tx`O link não tem para onde ir: ${nameOf()} ainda não fala com a Revy pelo WhatsApp nem pelo Telegram. Ligue um dos dois em Permissões.`);
    else if (!data.guide) text.append(tx('O painel não tem endereço na internet, então o link não sai. Cole aqui o token de cada sistema.'));
    else {
      const [before, after = ''] = tx('O painel não tem endereço na internet, então o link não sai. Cole aqui o token de cada sistema, ou veja {0}.').split('{0}');
      const a = el('a', null, tx('como dar um endereço ao painel')); a.href = data.guide; a.target = '_blank'; a.rel = 'noopener noreferrer';
      text.append(before, a, after);
    }
    return p;
  }

  function tokenForm({ id, nome }) {
    const n = nameOf(), label = tx`Token de ${n} no ${nome}`, { error } = pasting;
    const field = el('input'); field.type = 'password'; field.autocomplete = 'off'; field.spellcheck = false; field.placeholder = label; field.dataset.key = `field-${id}`;
    field.setAttribute('aria-label', label); field.setAttribute('aria-describedby', 'sys-token-hint');
    if (error) field.setAttribute('aria-invalid', 'true');
    const hint = el('p', `dica${error ? ' erro' : ''}`, error ?? tx`Gere o token na conta de ${n}, no site do ${nome}. Ele vale só para ${n} e não aparece de novo aqui.`); hint.id = 'sys-token-hint';
    if (error) hint.setAttribute('role', 'alert');
    const save = el('button', 'primary-button', tx('Salvar token')), close = () => { pasting = null; draw(); focusOn(id); };
    const form = el('form', 'sys-token', el('div', 'sys-field', field, save, button('text-button', tx('Cancelar'), `cancel-${id}`, close)), hint); form.noValidate = true;
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !busy.has(`${data.person.id}/${id}`)) { e.preventDefault(); close(); } });
    form.addEventListener('submit', (e) => { e.preventDefault(); saveToken({ id, nome }, field.value.trim(), save); });
    return form;
  }

  function row(system, { owner, noAddress, blocked }) {
    const { id, nome, estado, soToken, expira } = system, n = nameOf(), key = `${data.person.id}/${id}`, held = busy.has(key), chip = el('span', 'brand-chip', nome[0].toUpperCase()), buttons = el('div', 'sys-buttons');
    chip.setAttribute('aria-hidden', 'true');
    const add = (b, label) => { b.disabled ||= held; if (label) b.setAttribute('aria-label', label); buttons.append(b); };
    if (!owner) {
      if (estado === 'entrou' || estado === 'precisa-entrar') add(button('text-button', tx('Desconectar'), `off-${id}`, () => confirmOff(system)), tx`Desconectar ${n} do ${nome}`);
      if (estado !== 'entrou' && !soToken) {
        const again = estado !== 'nao-entrou' || expira, b = button('', again ? tx('Mandar link de novo') : tx('Mandar link'), `link-${id}`, (me) => sendLink(system, me));
        b.disabled = blocked; if (blocked) b.setAttribute('aria-describedby', 'team-systems-reason');
        add(b, again ? tx`Mandar link de novo para ${n} entrar no ${nome}` : tx`Mandar link para ${n} entrar no ${nome}`);
      }
      if (estado !== 'entrou' && (soToken || noAddress) && pasting?.id !== id) add(button('', tx('Colar token'), `paste-${id}`, () => { pasting = { id }; draw(); focusKey(`field-${id}`); }), tx`Colar token de ${n} no ${nome}`);
    }
    const li = el('li', 'sys-row', el('div', 'sys-name', chip, el('b', null, nome)), stateOf(system), buttons);
    if (!owner && estado !== 'entrou' && pasting?.id === id) li.append(tokenForm(system));
    if (notes.has(key)) li.append(note(id, notes.get(key)));
    li.dataset.system = id;
    return li;
  }

  function draw() {
    const { person, address, guide } = data, systems = person.sistemas ?? [];
    root.hidden = !systems.length;
    const view = JSON.stringify([person.id, person.nome, person.papel, person.recebeLink, systems, address, guide, pasting, [...busy], [...notes]]);
    if (view === drawn) return; // what is being typed, and the focus, stay
    drawn = view;
    const focus = body.contains(document.activeElement) ? document.activeElement.dataset.key : null, typed = body.querySelector('.sys-token input');
    const owner = person.papel === 'dono', noAddress = address === false, blocked = noAddress || person.recebeLink === false;
    const list = el('ul', 'sys-list', ...systems.map((s) => row(s, { owner, noAddress, blocked }))); list.setAttribute('aria-labelledby', title.id);
    body.replaceChildren(...(!owner && blocked && systems.some((s) => !s.soToken) ? [reason(noAddress)] : []), list);
    const field = body.querySelector('.sys-token input');
    if (field && typed?.dataset.key === field.dataset.key) field.value = typed.value;
    if (focus) focusKey(focus);
  }
  const focusKey = (key) => { const e = body.querySelector(`[data-key="${CSS.escape(key)}"]`); e?.focus(); return Boolean(e); };
  // Back to the row, on what it offers now. Only when the focus was lost: whoever has moved on stays where they are.
  function focusOn(id, key) {
    if ((document.activeElement && document.activeElement !== document.body) || (key && focusKey(key) && document.activeElement !== document.body)) return;
    (body.querySelector(`[data-system="${CSS.escape(id)}"] .sys-buttons button:not(:disabled)`) ?? open).focus();
  }

  // One action at a time per person and system. The rows only change after the reread, so no old state shows in between.
  async function act({ id }, { on, busyText, call, done, failed }) {
    const person = data.person, key = `${person.id}/${id}`;
    if (busy.has(key)) return;
    busy.add(key); notes.delete(key);
    const work = async () => {
      let after;
      try { const r = await call(person.id); after = () => done(r, key, person.id); } catch (e) { after = () => failed(e.message || tx('Não foi possível concluir. Tente de novo.'), key, person.id); }
      await refresh().catch(() => {});
      busy.delete(key); after();
    };
    await (on ? ocupar(on, busyText, work) : work());
    draw();
    if (data.person.id === person.id && !pasting) focusOn(id, on?.dataset.key);
  }

  function sendLink(system, on) {
    const n = nameOf();
    return act(system, {
      on, busyText: tx('Mandando…'), call: (pessoa) => api('/api/pessoas/sistemas/link', { pessoa, id: system.id }),
      done: ({ canal }) => mostrarAviso(tx`Link mandado para ${n} pelo ${CHANNEL[canal]}.`, { ms: 4000 }), failed: (text, key) => notes.set(key, { error: true, text }),
    });
  }
  async function saveToken(system, token, on) {
    const { id, nome } = system, wrong = (error) => { pasting = { id, error }; draw(); focusKey(`field-${id}`); }, name = nameOf();
    if (!token) return wrong(tx('Cole o token antes de salvar.'));
    await act(system, {
      on, busyText: tx('Conferindo…'), call: (pessoa) => api('/api/pessoas/sistemas/token', { pessoa, id, token }),
      done: (_r, _key, who) => { if (data.person.id === who) pasting = null; mostrarAviso(tx`${name} já pode usar o ${nome}.`, { ms: 4000 }); }, failed: (text, key, who) => { if (data.person.id === who) wrong(text); else notes.set(key, { error: true, text }); },
    });
  }
  function confirmOff(system) {
    const { id, nome } = system, n = nameOf(), h = el('h2', null, tx`Desconectar ${n} do ${nome}?`), x = button('fechar', null, null, () => ask.close()); h.id = 'disconnect-title';
    x.innerHTML = CLOSE; x.setAttribute('aria-label', tx('Fechar'));
    const no = button('text-button', tx('Cancelar'), null, () => ask.close()), yes = el('button', 'danger', tx('Desconectar'));
    const form = el('form', null, el('div', 'janela-topo', h, x), el('div', 'remove-text', el('p', null, tx`${n} deixa de usar o ${nome} agora. Para voltar, é só entrar de novo.`), el('p', null, tx`O Revy também pede ao ${nome} para cortar o acesso.`)), el('div', 'botoes', no, yes));
    form.addEventListener('submit', (e) => {
      e.preventDefault(); ask.close();
      act(system, {
        call: (pessoa) => api('/api/pessoas/sistemas/desconectar', { pessoa, id }), failed: (text, key) => notes.set(key, { error: true, text }),
        done: ({ unconfirmed }, key) => {
          if (unconfirmed.length) notes.set(key, { text: tx`O acesso foi apagado aqui, mas o ${nome} não confirmou o corte. Confira lá se ele saiu.` });
          else mostrarAviso(tx`${n} não usa mais o ${nome}.`, { ms: 4000 });
        },
      });
      draw(); // the row's buttons wait for the answer
    });
    ask.replaceChildren(form); ask.showModal(); no.focus();
  }

  return {
    element: root,
    show(next) { if (data && data.person.id !== next.person.id) pasting = null; data = next; draw(); },
  };
}
