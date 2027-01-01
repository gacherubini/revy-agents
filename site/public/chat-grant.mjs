// The tasks the owner handed to the agent (ops/pipeline/grant.mjs), in a button beside the agent's name: the faces at work now, how many are
// done and how many wait for the owner. It starts closed in every chat. Open, a list comes down over the conversation: with you, moving, queued
// and done, each with the face of who has it; a row opens the task, and Stop is at the foot. It comes with the chat's read
// (GET /api/esteira/conversa, `cuidando`); Stop is POST /api/esteira/chat/cuidando/parar. Titles go in by textContent.
import { locale, tx } from './language.mjs';
import { minuscula } from './numbers.mjs';
import { classeDoPapel } from './dev-team.mjs';
import { esperaDaVez } from './pipeline-conversation.mjs';
import { fraseDaTarefa, nomesDosPapeis, papeisDaTarefa } from './task-shape.mjs';

const GROUPS = [['voce', tx('Com você')], ['anda', tx('Andando')], ['fila', tx('Na fila')], ['pronta', tx('Prontas')], ['cancelada', tx('Canceladas')]];
// Why the agent stopped on a task (HELD, ops/pipeline/grant.mjs), for the owner.
const HELD = { repetiu: tx('falhou várias vezes do mesmo jeito'), achado: tx('a revisão achou algo que bloqueia') };
// Every situation of acaoDe (ops/pipeline/chat-conversation.mjs): only the owner can move the first ones; plan, question and ready PR are the agent's to handle.
const ACTION = {
  conferir: () => ['voce', tx('No ar'), tx('falta você conferir')], comentario: () => ['voce', tx('Comentário na PR')], decidir: (t) => ['voce', tx('Esperando você'), t.motivo],
  retomar: (t) => (t.acao.parado ? ['voce', tx('Pausada')] : ['voce', tx('Travou'), t.motivo]),
  aprovar: () => ['anda', tx('Plano para aprovar')], responder: () => ['anda', tx('Dúvida da equipe')], pr: () => ['anda', tx('PR pronta')],
};

// [group, state, detail]. `x`: the task in the grant; `t`: the same one in the chat's read, when it is there.
function whereIs(x, t, held) {
  if (x.estado === 'feito') return ['pronta', tx('Pronta')];
  if (x.estado === 'cancelado') return ['cancelada', tx('Cancelada')];
  if (t?.indoParaMain) return ['anda', tx('Indo para a main')];
  // The grant keeps the mark of a task the agent stopped on: it only counts while the owner has not taken the task on from there.
  if (held && t?.acao?.tipo !== 'conferir') return ['voce', tx('Esperando você'), HELD[held]];
  if (!t) return [x.estado === 'na-fila' ? 'fila' : 'anda', ''];
  if (ACTION[t.acao?.tipo]) return ACTION[t.acao.tipo](t);
  const ids = papeisDaTarefa(t);
  return ids.length ? ['anda', nomesDosPapeis(ids), minuscula(t.progresso?.frase)] : ['fila', tx('Na fila'), minuscula(fraseDaTarefa(t))];
}

/** What the button and the list show, or null without a grant. `tarefas`: the chat's read, for where each task is. */
export function grantSummary(cuidando, tarefas = []) {
  if (!cuidando?.tarefas?.length) return null;
  const byNumber = new Map(tarefas.map((t) => [t.numero, t])), held = cuidando.retidas ?? {};
  const items = cuidando.tarefas.map((x) => {
    const t = byNumber.get(x.numero), [group, state, detail = ''] = whereIs(x, t, held[x.numero]), turn = Boolean(t) && esperaDaVez(t) !== null;
    return { number: x.numero, title: x.titulo ?? t?.titulo ?? '', group, state, detail: detail || '', role: t && ['voce', 'anda'].includes(group) ? papeisDaTarefa(t)[0] ?? null : null, turn };
  });
  const of = (group) => items.filter((x) => x.group === group), done = of('pronta').length, total = items.length - of('cancelada').length, waiting = of('voce').length;
  return {
    done, total, paused: Boolean(cuidando.pausa), waits: Boolean(cuidando.pausa) || waiting > 0,
    wait: cuidando.pausa ? tx('pausado no limite de gasto') : waiting ? tx`${waiting} com você` : '',
    faces: cuidando.pausa ? [] : [...new Set(of('anda').filter((x) => !x.turn && x.role).map((x) => x.role))].slice(0, 3),
    groups: GROUPS.map(([id, name]) => ({ id, name, items: of(id) })).filter((g) => g.items.length),
  };
}

const el = (tag, classe, ...filhos) => { const n = document.createElement(tag); if (classe) n.className = classe; n.append(...filhos.filter((f) => f != null && f !== '')); return n; };
const svg = (classe, d) => { const t = document.createElement('template'); t.innerHTML = `<svg class="${classe}" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`; return t.content.firstElementChild; };
const DOWN = 'M4 6l4 4 4-4', NEXT = 'M6 4l4 4-4 4', CHECK = 'M3 8.5l3.2 3.2L13 5';
const hour = (iso) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
// The owner: the photo they chose on My profile, which the sidebar already shows; without one, their initial, also from there.
function owner() {
  const me = document.querySelector('.eu-av'), n = el('span', 'cg-eu', me?.textContent.trim().slice(0, 1)), src = me?.querySelector('img')?.getAttribute('src');
  n.setAttribute('aria-hidden', 'true');
  if (src) { const img = el('img'); img.alt = ''; img.src = src; img.addEventListener('error', () => img.remove()); n.append(img); }
  return n;
}

/**
 * The button and its list, placed by the caller beside the agent's name. `pedir(url, dados)` posts; `conversa()` is the open chat; `aoParar()`
 * rereads; `rosto(role, size)` draws a face; `abrir(number, back)` opens the task, and `back()` gives the row the focus returns to.
 * pintar(cuidando, tarefas) draws it again only when what it shows changed; with nothing to look after it hides.
 */
export function createGrantButton({ pedir, conversa, aoParar, rosto, abrir }) {
  const no = el('div', 'cg-tarefas'); no.id = 'cuidando'; no.hidden = true;
  let open = false, stopping = false, failed = false, drawn = '', last = null;

  async function stop() {
    if (stopping) return;
    stopping = true; failed = false; draw(true);
    try { await pedir('/api/esteira/chat/cuidando/parar', { conversa: conversa() }); last = null; open = false; }
    catch { failed = true; }
    stopping = false; draw(true);
    if (!failed) aoParar?.();
  }
  const find = (k) => no.querySelector(`[data-k="${k}"]`);
  function toggle(to, focus = false) { open = to; draw(); if (focus) find('abre')?.focus({ preventScroll: true }); }

  function face(x) {
    const n = el('span', `cg-rosto${x.turn ? ' na-vez' : ''}`);
    if (x.group === 'pronta') n.append(svg('cg-check', CHECK));
    else if (x.role) n.append(rosto(x.role, 40));
    if (x.group === 'voce') n.append(owner());
    return n;
  }
  function row(x) {
    const k = `cg-${x.number}`, where = [x.state && el('b', '', x.state), x.detail && ` · ${x.detail}`], short = ['pronta', 'cancelada'].includes(x.group);
    const b = el('button', `cg-linha ${classeDoPapel(x.role)}`.trim(), face(x),
      el('span', 'cg-tt', el('span', 'cg-titulo', x.title), !short && (x.state || x.detail) ? el('span', 'cg-onde', ...where) : null), el('span', 'cg-num', `#${x.number}`), svg('cg-vai', NEXT));
    b.type = 'button'; b.dataset.k = k; b.title = [x.title, x.detail].filter(Boolean).join('\n'); b.setAttribute('aria-haspopup', 'dialog');
    b.addEventListener('click', () => abrir(x.number, () => find(k) ?? find('abre')));
    return el('li', '', b);
  }
  function list(f) {
    const quit = el('button', 'cg-parar', stopping ? tx('Parando…') : tx('Parar de cuidar'));
    quit.type = 'button'; quit.dataset.k = 'parar'; quit.disabled = stopping; quit.addEventListener('click', stop);
    const error = failed ? el('p', 'cg-falha', tx('Não deu para parar: o painel não respondeu. Tente de novo ou escreva “para” no chat.')) : null;
    error?.setAttribute('role', 'alert');
    const groups = f.groups.map((g) => { const ul = el('ul', '', ...g.items.map(row)); ul.setAttribute('aria-label', g.name); return el('div', `cg-grupo ${g.id}`, el('p', '', g.name), ul); });
    const n = el('section', 'cg-lista', el('div', 'cg-rolo', ...groups), f.paused ? el('p', 'cg-pausa', f.wait) : null, error, el('div', 'cg-rodape', el('span', '', tx`Entregues às ${hour(f.since)}`), quit));
    n.id = 'cuidando-lista'; n.setAttribute('aria-label', tx('O agente está cuidando'));
    return n;
  }
  function draw(force = false) {
    const f = last, now = JSON.stringify([f, open, stopping, failed]);
    if (!force && now === drawn) return;
    drawn = now;
    if (!f) { no.replaceChildren(); no.hidden = true; return; }
    no.hidden = false;
    const focus = no.contains(document.activeElement) ? document.activeElement.dataset.k : null, scrolled = no.querySelector('.cg-rolo')?.scrollTop ?? 0;
    const faces = f.faces.length ? el('span', 'cg-pilha', ...f.faces.map((id) => rosto(id, 24))) : el('span', `cg-ponto${f.waits ? ' warn' : ''}`);
    const text = tx`${f.done} de ${f.total} prontas`;
    const b = el('button', 'cg-abre', faces, el('span', 'cg-longo', text), el('span', 'cg-curto', tx`${f.done} de ${f.total}`), f.wait ? el('span', 'cg-espera', f.wait) : null, svg('cg-seta', DOWN));
    b.type = 'button'; b.dataset.k = 'abre'; b.setAttribute('aria-expanded', String(open)); b.setAttribute('aria-controls', 'cuidando-lista');
    b.setAttribute('aria-label', [text, f.wait, tx('O agente está cuidando')].filter(Boolean).join('. '));
    b.addEventListener('click', () => toggle(!open));
    no.replaceChildren(b, ...(open ? [list(f)] : []));
    const roll = no.querySelector('.cg-rolo'); if (roll) roll.scrollTop = scrolled;
    if (focus) (find(focus) ?? b).focus({ preventScroll: true });
  }
  // A tap outside or Esc closes the list; with the task open over it, both are the task's.
  const mine = (e) => open && no.isConnected && !document.querySelector('dialog[open]') && !(e.type === 'pointerdown' && no.contains(e.target));
  document.addEventListener('pointerdown', (e) => { if (mine(e)) toggle(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mine(e)) { e.preventDefault(); e.stopPropagation(); toggle(false, true); } }, true);

  return {
    no,
    /** `cuidando` from the chat's read (null without a grant), `tarefas` from the same read. */
    pintar(cuidando, tarefas) {
      const f = grantSummary(cuidando, tarefas);
      // While Stop is on its way, a read from before it does not bring the tasks back.
      if (!stopping) last = f && { ...f, since: cuidando.concedidaEm };
      draw();
    },
    limpar() { last = null; failed = open = false; draw(true); },
  };
}
