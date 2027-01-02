// The Activity tab of a person: conversations, tasks, routines and actions, newest first and grouped by day. The server sends codes and
// titles (ops/observability/activity.mjs); the sentence is built here. Only what failed stands out.
import { listNames, locale, tx } from './language.mjs';
import { FUSO } from './timezone.mjs';
import { linhaDoErro, tempo } from './monitor-data.mjs';

const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const HOUR = new Intl.DateTimeFormat(locale, { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const DATE = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' });
const DATE_YEAR = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
export const dayOf = (when) => DAY.format(new Date(when));
export const hourOf = (when) => HOUR.format(new Date(when));
// Today, Yesterday, or the date in words (with the year only when it is not today's).
export function dayLabel(day, today) {
  const d = new Date(`${day}T12:00:00Z`), yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
  if (day === today) return tx('Hoje');
  if (day === yesterday) return tx('Ontem');
  return (day.slice(0, 4) === today.slice(0, 4) ? DATE : DATE_YEAR).format(d);
}

// By hand: Map.groupBy is missing in Safari before 17.4.
function groupByDay(items) {
  const days = new Map();
  for (const i of items) { const d = dayOf(i.quando); days.set(d, [...(days.get(d) ?? []), i]); }
  return days;
}

const KINDS = [
  ['conversa', tx('Conversas'), (n) => (n === 1 ? tx('1 conversa') : tx`${n} conversas`)],
  ['tarefa', tx('Tarefas'), (n) => (n === 1 ? tx('1 tarefa') : tx`${n} tarefas`)],
  ['rotina', tx('Rotinas'), (n) => (n === 1 ? tx('1 rotina') : tx`${n} rotinas`)],
  ['acao', tx('Ações'), (n) => (n === 1 ? tx('1 ação') : tx`${n} ações`)],
];
const STEP = 20, APPS = 4;
const TASK = {
  grill: tx('Respondendo perguntas antes de começar'), 'spec-para-aprovar': tx('Plano esperando um ok'), 'na-fila': tx('Na fila'), fazendo: tx('Em andamento'),
  travou: tx('Travou'), 'pr-pronta': tx('Pull request pronta para revisar'), feito: tx('Terminada'), cancelado: tx('Cancelada'),
};
const PASSED = { sozinho: tx('agiu sozinho'), sempre: tx('sempre deixar'), aprovado: tx('com aprovação') };
const MESSENGER = { whatsapp: (a) => tx`Falou com ${a} no WhatsApp`, telegram: (a) => tx`Falou com ${a} no Telegram` };
const capital = (s) => s[0].toLocaleUpperCase(locale) + s.slice(1);
const phrase = (parts) => { const all = parts.filter(Boolean).join(', '); return all && capital(all); };
const reason = (i) => { const e = linhaDoErro({ fonte: 'resposta', motivo: i.motivo, erro: i.erro }); return e.detalhe || e.titulo; };

// { title, sub, failed } of one item. `agent(id)`: its name; `app(tool)`: the name of the app behind the tool.
export function describe(i, { agent, app }) {
  if (i.tipo === 'tarefa') return { title: i.estado === 'feito' ? tx`Terminou a tarefa “${i.titulo}”` : tx`Tarefa “${i.titulo}”`, sub: i.estado === 'feito' ? '' : TASK[i.estado] ?? '', failed: i.estado === 'travou' };
  if (i.tipo === 'acao') {
    const failed = i.resultado !== 'ok', times = i.n > 1 ? tx`${i.n} vezes` : '', to = i.destino ? tx`para ${i.destino}` : '', account = i.conta ? tx`pela conta ${i.conta}` : '';
    const where = i.script ? i.alvo : app(i.alvo);
    return {
      title: i.script ? tx`Rodou o script ${where}` : /_SEND_EMAIL$/.test(i.alvo) ? tx`Enviou um e-mail pelo ${where}` : tx`Fez algo em ${where}`, failed,
      sub: phrase([failed && (i.resultado === 'barrado' ? tx('bloqueado') : tx('não deu certo')), PASSED[i.passou], to, account, times]),
    };
  }
  const failed = i.falhou === true;
  if (i.tipo === 'rotina') {
    const name = i.titulo ? tx`Rotina “${i.titulo}”` : tx('Uma rotina que não está mais aqui');
    const runs = i.n > 1 ? tx`Rodou ${i.n} vezes` : Number.isFinite(i.ms) ? tx`Levou ${tempo(i.ms)}` : '';
    return { title: name, sub: failed ? tx`Falhou: ${reason(i)}` : phrase([runs, i.falhas > 0 && (i.falhas === 1 ? tx('1 falhou') : tx`${i.falhas} falharam`)]), failed };
  }
  const names = [...new Set(i.usou.map(app))], shown = names.length > APPS ? [...names.slice(0, APPS - 1), tx`mais ${names.length - APPS + 1}`] : names;
  return {
    title: i.titulo ? tx`Falou sobre “${i.titulo}”` : (MESSENGER[i.canal] ?? ((a) => tx`Falou com ${a}`))(agent(i.agente)), failed,
    sub: failed ? tx`Falhou: ${reason(i)}` : phrase([i.n === 1 ? tx('1 resposta') : tx`${i.n} respostas`, shown.length && tx`usou ${listNames(shown)}`]),
  };
}

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** `host`: #activity. `load(person, days)`: the items. `face(id)`: the agent's face, or null; `mark(tool)`: the app's. */
export function createActivity({ host, load, face, mark, agent, app, today }) {
  let person = null, items = [], kind = null, days = 7, shown = STEP, asked = 0;
  const filters = el('div', 'act-filters'), pills = el('div', 'act-pills'), period = el('select', 'act-period'), list = el('div', 'cartao act-list');
  pills.setAttribute('role', 'group'); pills.setAttribute('aria-label', tx('Mostrar')); list.setAttribute('aria-live', 'polite');
  period.setAttribute('aria-label', tx('Período'));
  for (const d of [7, 30]) { const o = el('option', null, tx`Últimos ${d} dias`); o.value = d; period.append(o); }
  filters.append(pills, period); host.replaceChildren(filters, list);

  const message = (text, role = 'status') => { const p = el('p', 'vazio', text); p.setAttribute('role', role); list.replaceChildren(p); };
  function drawPills() {
    const one = (id, name, n) => {
      const b = el('button', 'act-pill', name); b.type = 'button'; b.dataset.kind = id ?? ''; b.append(' ', el('span', 'act-n', n)); b.setAttribute('aria-pressed', String(kind === id));
      b.addEventListener('click', () => { kind = id; shown = STEP; drawPills(); drawList(); pills.querySelector('[aria-pressed=true]').focus(); });
      return b;
    };
    pills.replaceChildren(one(null, tx('Tudo'), items.length), ...KINDS.map(([id, name]) => one(id, name, items.filter((i) => i.tipo === id).length)));
  }
  function row(i) {
    const li = el('li', 'act-row'), d = describe(i, { agent, app }), text = el('span', 'act-text'), time = el('time', null, hourOf(i.quando));
    time.dateTime = i.quando; text.append(el('strong', null, d.title));
    if (d.sub) text.append(el('small', d.failed ? 'act-failed' : null, d.sub));
    li.append(face(i.agente) ?? (i.alvo && mark(i.alvo)) ?? el('span', 'rosto'), text, time);
    return li;
  }
  function drawList() {
    const chosen = kind ? items.filter((i) => i.tipo === kind) : items;
    if (!chosen.length) return message(items.length ? tx('Nada deste tipo neste período.') : tx('Nada neste período.'));
    const byDay = groupByDay(chosen), visible = groupByDay(chosen.slice(0, shown));
    list.replaceChildren(...[...visible].map(([day, rows]) => {
      const section = el('section', 'act-day'), head = el('div', 'act-head'), ul = el('ul');
      // The summary speaks of the whole day, also of what "Show more" has not shown yet.
      const counts = KINDS.map(([id, , say]) => { const n = byDay.get(day).filter((i) => i.tipo === id).length; return n && say(n); }).filter(Boolean);
      head.append(el('h3', null, dayLabel(day, today())), el('span', null, counts.join(', '))); ul.append(...rows.map(row)); section.append(head, ul);
      return section;
    }));
    if (chosen.length > shown) {
      const more = el('button', 'act-more', tx('Mostrar mais')); more.type = 'button';
      more.addEventListener('click', () => { const from = shown; shown += STEP; drawList(); const next = list.querySelectorAll('.act-row')[from]; next.tabIndex = -1; next.focus(); });
      list.append(more);
    }
  }
  async function read() {
    const mine = ++asked;
    items = []; shown = STEP; filters.hidden = true; message(tx('Lendo…'));
    try {
      const fresh = await load(person, days);
      if (mine !== asked) return;
      items = fresh; filters.hidden = false; drawPills(); drawList();
    } catch (e) { if (mine === asked) message(e.status === 503 ? tx('O registro não está disponível agora.') : e.message, 'alert'); }
  }
  period.addEventListener('change', () => { days = Number(period.value); read(); });
  return { open(id) { person = id; kind = null; return read(); } };
}
