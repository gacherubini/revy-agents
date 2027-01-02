// The Developer tasks inside the conversation (esteira.chat on): the created task card, the list of what waits for the owner, the line of what is
// running, the task tied to the field and the Board button. The conversation stays every agent's chat; conversation.js only calls the slots.
//
// Everything comes from `tarefas`, `avisos` and `confirmacoes` (GET /api/esteira/conversa, and already ready in /api/conversas?id=). Rereading is safe: each
// part keeps the signature of what it shows and only changes when the data changes. Model, card, file or attachment text goes in by textContent.
import { comMarcas, locale, tx, txPergunta } from './language.mjs';
import { esperaDaVez, esperaDoCard, fraseDasSobras, NIVEIS_TELA, respostasEmOrdem } from './pipeline-conversation.mjs';
import { ajustarAvatares, avatarHtml } from './characters.mjs';
import { FECHADAS, nomesDosPapeis, papeisDaTarefa, quemEntregou } from './task-shape.mjs';
import { classeDoPapel, rostoDoPapel } from './dev-team.mjs';
import { criarAppsNoChat } from './open-app.mjs';
import { avisarEspera } from './turn-wait.mjs';
import { createGrantButton } from './chat-grant.mjs';
import { minuscula } from './numbers.mjs';
import { numeroDaTarefa } from './task-actions.mjs';
import { createPendingRequests, HOLD_MS, isClosed, isPending } from './pending-requests.mjs';
import { esperaDoEnvio, linhaDaRecomendacao, linhasDoEnvio, listaDeAchados, oQueTrava, recomendacao } from './review-findings.mjs';

const ANDANDO = ['grill', 'produto', 'fazendo'];
// What blocks the task comes before what only waits for them to look.
const BLOQUEIA = ['responder', 'aprovar', 'retomar', 'conta', 'decidir', 'comentario'];
const RELER_NO_TURNO = 2500, RELER_PARADO = 5000, VALE_CONFIRMAR = 5000, IN_USE_MS = 8000, DOUBLE_CLICK_MS = 500, ACABOU_AGORA = 10 * 60_000;

// ---------- what to show (pure functions) ----------

export const chatLigadoNa = (ficha) => Boolean(ficha?.esteira) && ficha.esteira.chat !== false;
/** Who the task shows: { ids, nome }, the same as the board and popup (task-shape.mjs). With nobody (queue, ready) or paused, the name is the situation. */
export function quemEsta(t) {
  const ids = papeisDaTarefa(t);
  return { ids, nome: t.acao?.parado ? tx('Pausada') : ids.length ? nomesDosPapeis(ids) : t.estado === 'cancelado' ? tx('Cancelada') : t.estado === 'feito' ? tx('Pronto') : tx('Fila') };
}

// Such a confirmation is already the answer to what the task asks, or falls with it: the server drops a confirmation once the task's state or
// question changes (marcaDe, confirmations.mjs), so answering one of the two always kills the other.
const DECIDE_A_TAREFA = ['aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar', 'trocar-repo'];
// Desfazer and Corrigir of a main break are asked and answered inside its card (cartaoDaQuebra).
export const DA_QUEBRA = ['reverter-main', 'corrigir-main'];
/** What waits for the owner, in order: confirmations, what blocks a task, what is ready for them to see. One entry per subject. */
export function pedidosAbertos({ tarefas = [], confirmacoes = [] } = {}) {
  const porNumero = new Map(tarefas.map((t) => [t.numero, t]));
  const decididas = new Set(confirmacoes.filter((c) => DECIDE_A_TAREFA.includes(c.tipo)).map((c) => c.numero));
  // Stopped in the queue by limit or login has no action on the board; here it asks for an account switch, and vanishes when it moves again.
  const dasTarefas = tarefas.map((t) => (!t.acao && t.contaParada && t.podeTrocarConta ? { ...t, acao: { tipo: 'conta' } } : t)).filter((t) => t.acao && !t.acao.parado && !decididas.has(t.numero))
    .sort((a, b) => Number(!BLOQUEIA.includes(a.acao.tipo)) - Number(!BLOQUEIA.includes(b.acao.tipo)) || String(a.atualizado ?? '').localeCompare(String(b.atualizado ?? '')) || a.numero - b.numero);
  return [
    ...confirmacoes.filter((c) => !DA_QUEBRA.includes(c.tipo)).map((c) => ({ chave: `conf-${c.id}`, tipo: 'confirmar', numero: c.numero ?? null, confirmacao: c, tarefa: porNumero.get(c.numero) ?? null })),
    ...dasTarefas.map((t) => ({ chave: `${t.acao.tipo}-${t.numero}-${t.acao.pergunta?.id ?? ''}`, tipo: t.acao.tipo, numero: t.numero, confirmacao: null, tarefa: t })),
  ];
}
/** Those someone on the team is doing now; the Dev first. */
export const emAndamento = (tarefas = []) => tarefas.filter((t) => !t.acao && ANDANDO.includes(t.estado) && quemEsta(t).ids.length)
  .sort((a, b) => Number(quemEsta(b).ids.includes('dev')) - Number(quemEsta(a).ids.includes('dev')) || a.numero - b.numero);
/** Worth rereading: something waits or runs, or just closed (the merge and deploy are written a bit after the state). */
export const temAberta = ({ tarefas = [], confirmacoes = [] } = {}, agora = Date.now()) => confirmacoes.length > 0 || tarefas.some((t) => !FECHADAS.includes(t.estado) || agora - Date.parse(t.atualizado) < ACABOU_AGORA);

/** What goes mid-conversation, in the order it happened: the created task, the answered question, the approved plan, the one merged into main. `papel`: whose face. */
export function marcosDaConversa(avisos = []) {
  const lista = [];
  for (const a of avisos) {
    if (a.tipo === 'criada') lista.push({ id: a.id, numero: a.numero, titulo: a.titulo, tipo: 'criada', quando: Date.parse(a.quando) });
    if (a.tipo === 'duvida' && a.fechado) lista.push({ id: `${a.id}-fim`, numero: a.numero, titulo: a.titulo, tipo: 'nota', papel: a.papel?.id ?? 'pm', quando: Date.parse(a.fechado), texto: tx`você escolheu ${Object.values(a.respostas ?? {}).map((r) => `"${txPergunta(r)}"`).join(', ')}` });
    if (a.tipo === 'plano' && a.aprovado) lista.push({ id: `${a.id}-fim`, numero: a.numero, titulo: a.titulo, tipo: 'nota', papel: 'pm', quando: Date.parse(a.fechado), texto: tx('plano aprovado') });
    if (a.tipo === 'resolver') lista.push({ id: a.id, numero: a.numero, titulo: a.titulo, tipo: 'nota', papel: 'reviewer', quando: Date.parse(a.quando), texto: tx('você pediu para resolver o que a revisão deixou') });
    if (a.tipo === 'main-quebrou') lista.push({ ...a, quando: Date.parse(a.quando) });
    if (a.tipo === 'na-main') lista.push({ id: a.id, numero: a.numero, titulo: a.titulo, tipo: 'na-main', quando: Date.parse(a.quando), pr: a.pr ?? null, noAr: a.noAr === true });
  }
  return lista.sort((a, b) => a.quando - b.quando);
}
/**
 * After which speech what happened goes: `falas` are { quando, minha } in screen order, and the running turn is the agent's last.
 * Goes after the last earlier speech; if it is the owner's, after its reply (the one that created the task, or the thinking), so nothing sits between
 * question and reply. -1: no place yet (goes to the end). null: its speech is not on screen (`cortada`: the conversation is long and the
 * start was left out).
 */
export function lugarDoMarco(marco, falas, { cortada = false } = {}) {
  if (!Number.isFinite(marco.quando)) return -1;
  if (cortada && falas.length && marco.quando < falas[0].quando) return null;
  const i = falas.findLastIndex((f) => f.quando <= marco.quando);
  if (i < 0) return falas.length && marco.tipo !== 'criada' ? null : falas.findIndex((f) => !f.minha);
  return falas[i].minha && falas[i + 1]?.minha === false ? i + 1 : i;
}

// What an action of GRANT_ACTIONS (ops/pipeline/grant.mjs) lets the agent do.
export const GRANTED = { 'aprovar-plano': tx('aprovar os planos'), responder: tx('responder às perguntas'), 'pedir-mudanca': tx('pedir mudanças'), 'mandar-na-main': tx('mandar na main') };
export const prDe = (url) => { const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/.exec(String(url ?? '')); return m ? { url: m[0], repo: m[1], numero: m[2] } : null; };
const O_QUE_ESCREVER = { responder: tx('Sua resposta'), retomar: tx('Sua resposta'), aprovar: tx('O que mudar no plano?'), pr: tx('O que ajustar?'), conferir: tx('O que ajustar?') };
export const dicaDaLigada = (t) => O_QUE_ESCREVER[t?.acao?.tipo] ?? tx('Mensagem sobre esta tarefa');

// ---------- the screen ----------

const el = (tag, classe, ...filhos) => { const n = document.createElement(tag); if (classe) n.className = classe; n.append(...filhos.filter((f) => f != null && f !== '')); return n; };
const deHtml = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };
const rosto = (id, tamanho) => { const r = deHtml(rostoDoPapel(id, tamanho)); ajustarAvatares(el('i', '', r)); return r; };
// The thinking face, the same drawing as rostoVivo (conversation.js); the style is that one (.bt-av). Waiting for its turn to test, it stays still.
const rostoPensando = (id, parado = false) => (parado ? el('span', 'bt-av', rosto(id, 30)) : el('span', 'bt-av vivo', rosto(id, 30), deHtml('<span class="bt-pontos" aria-hidden="true"><i></i><i></i><i></i></span>')));
const TRACOS = {
  dir: 'm9 5 7 7-7 7', x: 'm6 6 12 12M18 6 6 18', quero: 'M12 5v14M5 12h14', fala: 'M4 5.5h16v11H11l-4.5 3.5v-3.5H4Z', sobe: 'm6 14.5 6-6 6 6',
  conserta: 'M14.5 6.500a4 4 0 0 1 5-1.3l-2.7 2.7 1.5 1.8 2.5-2.600a4 4 0 0 1-5.6 4.7L8 19.500a2 2 0 0 1-3-3l7.2-7a4 4 0 0 1 2.3-3Z',
};
const icone = (nome) => deHtml(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${TRACOS[nome]}"/></svg>`);
const botao = (texto, k, fazer, classe = '') => { const b = el('button', `ch-bt ${classe}`.trim(), texto); b.type = 'button'; b.dataset.k = k; b.addEventListener('click', () => fazer(b)); return b; };
const linha = (texto, classe = '') => el('p', classe, texto);
// It stopped because trying again changed nothing (ops/pipeline/brakes.mjs, in the two languages it comes in): resuming alone stops at the same place.
const GOES_NOWHERE = /voltas sem mudar nada|a mesma falha \d|rounds without changing anything|the same failure/i;
const HEAR_AGAIN_MS = 20_000, MAX_SAID = 320;
const plainText = (t) => t.replace(/```[^\n]*\n?/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s{0,3}(#{1,6}|>)\s+/gm, '').replace(/(\*\*|__|~~|`)/g, '').replace(/\n{2,}/g, '\n').trim();
const cutAtWord = (t, max) => (t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, '')}…` : t);

export const EXEMPLOS = [['conserta', tx('Conserta um erro que eu achei')], ['quero', tx('Quero uma função nova')], ['fala', tx('Como estão as tarefas?')], ['sobe', tx('Passa uma tarefa na frente')]];

/**
 * `d` are conversation.js's slots: $ (by id), pedir(url, dados), agente() (the sheet), conversa() (the id), turno() (this conversation's turn or
 * null), vivo() (the live bubble), cortada(), lendoNoLugar(fazer), tocar, jaVisto, aoLer(tarefas, abriu), aoLigar(), focar(),
 * mandar(texto, tarefa) (the message to the agent a card button writes for the owner), stored (the sends on their way, send-queue.mjs),
 * stay(element) (the conversation does not scroll by itself while that element still waits for the owner).
 */
export function criarChatDeTarefas(d) {
  const $ = d.$, vazio = () => ({ id: null, tarefas: [], avisos: [], confirmacoes: [], cuidando: null });
  let dados = vazio(), ligado = null, vez = 0, lidoEm = 0, noTurno = false, relogio = null;
  let recado = '', assAnda = '', touchedAt = -Infinity, pressed = false, latePaint = false;
  let armado = null, desarma = null, armedAt = 0; // the two-tap button they already tapped once: `main-5`, `aprovar-3-<version>`
  const answers = new Map(), ligadas = new Map(), marcos = new Map(), lugares = new Map();
  const tarefa = (n) => dados.tarefas.find((t) => t.numero === n) ?? null;
  const apps = criarAppsNoChat({ pedir: d.pedir, mandar: d.mandar, rosto, reler: () => ler() });
  // The tasks the owner handed to the agent, in a button beside its name.
  const cuidado = createGrantButton({ pedir: d.pedir, conversa: d.conversa, aoParar: () => ler(), rosto, abrir: (numero, volta) => abrirTarefa(numero, volta) });
  const nameSpot = el('div', 'cg-nome');

  // The request and the running line stay in the conversation, at the time they happened: what is written after comes below. `m.quando` never
  // goes back: answering one request does not pull the other up, and a task changing stage does not move.
  const lugarPedido = el('div', 'ch-ponta ch-lugar'), lugarAnda = el('div', 'ch-ponta'); lugarAnda.setAttribute('aria-live', 'off');
  const pontas = [lugarPedido, lugarAnda].map((no) => ({ no, m: { tipo: 'ponta', quando: null } })), [doPedido, doQueAnda] = pontas;
  let desvio = 0; // the server clock minus this one
  function acertarHora(x, desdes) {
    if (!x.no.childElementCount) { x.no.remove(); x.m.quando = x.fala = null; return; }
    const horas = desdes.map((d) => Date.parse(d)).filter(Number.isFinite), quando = horas.length ? Math.max(...horas) : x.m.quando ?? Date.now() + desvio;
    if (x.m.quando === null || quando > x.m.quando) Object.assign(x, { m: { id: `${x === doPedido ? 'pedido' : 'anda'}-${dados.id}-${quando}`, tipo: 'ponta', quando }, fala: null });
  }

  // Repainting removes the focused button: focus returns to the one with the same key, and what was scrolled inside stays.
  const trocarFilhos = (caixa, novos) => keepFocus(caixa, () => caixa.replaceChildren(...novos));
  const SCROLLS = ['.rf-achados ul', '.ch-pane'];
  function keepFocus(caixa, paint) {
    const foco = caixa.contains(document.activeElement) ? document.activeElement : null, k = foco?.dataset.k, de = foco?.selectionStart, ate = foco?.selectionEnd;
    const scrolled = SCROLLS.map((x) => caixa.querySelector(x)), at = scrolled.map((n) => n?.scrollTop), pane = scrolled[1]?.dataset.tab;
    paint();
    if (caixa.querySelector('.ch-pane')?.dataset.tab === pane) SCROLLS.forEach((x, i) => { const n = caixa.querySelector(x); if (n && n !== scrolled[i] && at[i]) n.scrollTop = at[i]; });
    if (foco?.isConnected && foco === document.activeElement) return;
    const volta = k && [...caixa.querySelectorAll('[data-k]')].find((n) => n.dataset.k === k);
    if (volta) { volta.focus({ preventScroll: true }); if (Number.isInteger(de) && volta.setSelectionRange) volta.setSelectionRange(de, ate); }
  }

  async function abrirTarefa(numero, volta, aba) {
    try {
      const { abrirTarefa: abrir } = await import('/task-popup.mjs');
      await abrir(numero, { volta, ...(aba && { aba }), aoMudar: () => ler(), conversa: d.conversa() });
    } catch { location.href = `/quadro?agente=${encodeURIComponent(d.agente().id)}&tarefa=${numero}`; }
  }
  // The task name, which opens the popup; another conversation's is not in `tarefas`, and the popup opens it too. With a title, its `#N` beside.
  const nomeDaTarefa = (numero, titulo, k, comNumero = true) => { const b = el('button', 'ch-alvo', el('span', '', titulo ?? tx`Tarefa ${numero}`), comNumero && titulo != null ? numeroDaTarefa(numero) : null); b.type = 'button'; b.dataset.k = k; b.addEventListener('click', () => abrirTarefa(numero, b)); return b; };
  // What the review left, or what holds the task, is the Reviewer speaking.
  const daRevisao = (t) => Boolean(t.travando || (t.acao?.tipo === 'pr' && t.sobras));
  function topo(item) {
    const t = item.tarefa, ids = !t ? [] : !item.confirmacao && daRevisao(t) ? ['reviewer'] : papeisDaTarefa(t), titulo = t?.titulo ?? item.confirmacao?.titulo;
    if (!ids.length && item.numero == null) return { id: null, no: null };
    return { id: ids[0] ?? null, no: el('div', 'ch-quem', ...(ids.length ? [rosto(ids[0], 28), el('b', '', nomesDosPapeis(ids))] : []), nomeDaTarefa(item.numero, titulo, 'alvo')) };
  }

  // ---------- the open requests ----------
  //
  // One tab per task that waits, and one for the confirmations; with a single one, only it. pending-requests.mjs keeps the states and the sends.

  const mais = (texto, corpo, k, setaAntes) => { const s = el('summary', '', ...(setaAntes ? [icone('dir'), el('span', '', texto)] : [el('span', '', texto), icone('dir')])); s.dataset.k = k; return el('details', 'ch-mais', s, corpo); };
  const verOPlano = (numero, rotulo = tx('Ver o plano')) => botao(rotulo, 'plano', (b) => abrirTarefa(numero, b, 'plano'), 'cheio');
  const partes = (t) => (t?.plano?.partes?.length ? [el('ol', '', ...t.plano.partes.map((p) => el('li', '', p)))] : []);
  const acoes = (...bs) => el('div', 'ch-acoes', ...bs);
  // A button that sends: on its way or already in, it stays in place without counting.
  const sends = (e, b) => { b.disabled = e.state === 'sending' || isClosed(e); return b; };
  const holds = (e, texto, k, what, classe) => sends(e, botao(texto, k, () => { desarmar(); requests.hold(e, { label: texto, ...what }); }, classe));

  const decide = (e, sim) => {
    const c = e.item.confirmacao, final = sim && c.tipo === 'cancelar';
    return { url: '/api/esteira/confirmacao', body: { id: c.id, sim, conversa: e.conversation }, label: sim ? c.sim : c.nao, done: sim ? tx('Confirmado') : tx('Certo, não fiz.'), final };
  };
  // Several tasks in one confirmation: the title says how many, and each is a row.
  const titleOf = (c) => {
    const n = c.itens?.length;
    if (c.tipo === 'cuidar-tarefas' && n) return n === 1 ? tx('Deixar o agente cuidar desta tarefa até o fim?') : tx`Deixar o agente cuidar de ${n} tarefas até o fim?`;
    return c.tipo === 'mandar-main' && n > 1 ? tx`Mandar ${n} tarefas na main, nesta ordem?` : c.pergunta;
  };
  // What the yes lets the agent do alone (GRANT_ACTIONS, grant.mjs). One this page does not know shows by its name: nothing is left out.
  function grantLine(actions) {
    const list = new Intl.ListFormat(locale).formatToParts(actions.map((x) => GRANTED[x] ?? x)).map((x, i) => (actions[i / 2] === 'mandar-na-main' ? el('b', '', x.value) : x.value));
    const [before, after] = tx`Sem perguntar a você, ele vai poder ${'\0'}.`.split('\0'); return el('p', 'ch-pode-fazer', before, ...list, after);
  }
  function corpoDaConfirmacao(e) {
    const c = e.item.confirmacao, doPlano = e.item.tarefa ?? c; // a task born in another conversation is not in `tarefas`: its plan comes in the confirmation
    const diz = [c.vale === 'geral' ? tx('Vale para todos os agentes.') : c.vale === 'agente' ? tx('Vale só para este agente.') : '',
      c.parte === 'tela' ? tx('A mudança é na tela.') : c.parte === 'plano' ? tx('A mudança é no plano.') : '', c.retoma ? tx('A tarefa volta a andar.') : ''].filter(Boolean);
    return [
      el('h4', 'ch-cru', titleOf(c)), ...(c.itens?.length ? [el(c.tipo === 'mandar-main' ? 'ol' : 'ul', 'ch-linhas', ...c.itens.map((x) => el('li', '', nomeDaTarefa(x.numero, x.titulo, `item-${x.numero}`))))] : c.texto ? [el('div', 'ch-texto', c.texto)] : []),
      ...(c.pode ? [grantLine(c.pode)] : []),
      ...(c.respostas?.length ? [el('dl', 'ch-respostas', ...c.respostas.flatMap((r) => [el('dt', '', txPergunta(r.pergunta)), el('dd', '', txPergunta(r.resposta))]))] : []),
      ...(c.tarefas?.length ? [el('ul', 'ch-novas', ...c.tarefas.map((n, i) => el('li', '', el('b', '', n.titulo),
        el('small', '', [n.repo, NIVEIS_TELA.find((x) => x.valor === n.modo)?.rotulo].filter(Boolean).join(', ')),
        ...(n.pedido && n.pedido.trim() !== n.titulo.trim() ? [mais(tx('Ver o pedido inteiro'), el('div', 'ch-texto', comMarcas(n.pedido)), `pedido-${i}`)] : []))))] : []),
      ...(c.tipo === 'aprovar' ? partes(doPlano) : []),
      ...(diz.length ? [linha(diz.join(' '), 'ch-vale')] : []),
      acoes(...(c.tipo === 'aprovar' ? [botaoDeAprovar(doPlano, e), verOPlano(c.numero, c.sim)] : [holds(e, c.sim, 'sim', decide(e, true), 'cheio')]), holds(e, c.nao, 'nao', decide(e, false))),
    ];
  }

  // `values`: the answer of each part of the question; `marks`: the ticked options of a part that takes several; `writing`: the text being typed.
  const blank = (p) => p.perguntas.map(() => ({ value: null, marks: new Set(), writing: null }));
  const answerOf = (p) => { if (!answers.has(p.id)) answers.set(p.id, blank(p)); return answers.get(p.id); };
  const optionsOf = (q) => (q.options ?? []).map((o) => o.label);
  // Back to what a send carried: an option is marked again, and text returns to the field.
  function putBack(p, given, { typing = false } = {}) {
    const r = blank(p);
    p.perguntas.forEach((q, i) => {
      const v = given?.[q.question]; if (!v) return;
      const marks = optionsOf(q).filter((x) => (q.multiSelect ? v.split(', ').includes(x) : v === x));
      if (typing) { if (!marks.length) r[i].writing = v; } else Object.assign(r[i], { value: v, marks: new Set(q.multiSelect ? marks : []) });
    });
    answers.set(p.id, r);
  }
  const said = (values) => values.map((v) => txPergunta(v)).join(', ');
  function answer(e) {
    const p = e.item.tarefa.acao.pergunta, given = respostasEmOrdem(p.perguntas, answerOf(p).map((x) => x.value)), before = (e.state === 'sending' ? e.send : e.sent)?.given;
    if (JSON.stringify(before) === JSON.stringify(given)) { if (e.state === 'held' || e.next) requests.undo(e); return pintarPedido(); }
    const changed = p.perguntas.filter((q) => given[q.question] !== before?.[q.question]).map((q) => tx`Mudei a resposta de "${txPergunta(q.question).slice(0, 200)}" para: ${txPergunta(given[q.question])}`);
    requests.hold(e, { url: '/api/esteira/responder', body: { numero: e.item.numero, id: p.id, respostas: given }, given, label: said(Object.values(given)), done: tx('Resposta enviada'),
      after: { url: '/api/esteira/mensagem', body: { numero: e.item.numero, texto: changed.join('\n') } } });
  }
  function corpoDaDuvida(t, e) {
    const p = t.acao.pergunta, r = answerOf(p), several = p.perguntas.length > 1 || p.perguntas[0]?.multiSelect === true, dead = e.state === 'gone';
    const ready = () => r.every((x) => x.value), focus = (k) => lugarPedido.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true });
    // One question takes the choice at once. With several parts or several choices, Send says it is over; a held answer follows what they change.
    const chose = () => { if (!several || (e.state === 'held' && ready())) return answer(e); if (e.state === 'held') requests.undo(e); pintarPedido(); };
    const part = (q, i) => {
      const x = r[i], many = q.multiSelect === true, k = i ? `${i}-` : '', close = () => { x.writing = null; pintarPedido(); focus(`${k}liga`); };
      const options = (q.options ?? []).map((o, n) => {
        const b = el('button', 'ch-opcao', el('b', '', txPergunta(o.label)), ...(o.description ? [el('small', '', txPergunta(o.description))] : [])); b.type = 'button'; b.dataset.k = `${k}op-${n}`; b.disabled = dead;
        b.setAttribute('aria-pressed', String(many ? x.marks.has(o.label) : x.value === o.label));
        b.addEventListener('click', () => {
          x.writing = null;
          if (many) { if (!x.marks.delete(o.label)) x.marks.add(o.label); x.value = optionsOf(q).filter((y) => x.marks.has(y)).join(', ') || null; } else x.value = o.label;
          chose();
        });
        return b;
      });
      // Written here, the answer goes straight to whoever asked: without passing the chat or asking confirmation of what they just wrote.
      // The text stays in `writing`: the reread redraws the card mid-typing.
      const field = () => {
        const c = el('textarea', 'ch-escrita'), take = () => { const v = x.writing?.trim(); if (!v) return; Object.assign(x, { value: v, writing: null }); x.marks.clear(); chose(); focus(`${k}liga`); };
        const send = botao(several ? tx('Usar este texto') : tx('Enviar'), `${k}envia-texto`, take, 'cheio');
        c.rows = 2; c.maxLength = e.sent || e.state === 'sending' ? 3500 : 4000; c.value = x.writing; c.dataset.k = `${k}escrita`; c.setAttribute('aria-label', tx('Sua resposta')); send.disabled = !x.writing.trim();
        c.addEventListener('input', () => { x.writing = c.value; send.disabled = !c.value.trim(); });
        c.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); take(); }
          if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
        });
        return el('div', 'ch-escreve', c, acoes(send, botao(tx('Cancelar'), `${k}fecha-texto`, close)));
      };
      const typed = x.value && !many && !optionsOf(q).includes(x.value) ? x.value : null;
      const write = () => { const b = botao(typed ? tx('Mudar o texto') : tx('Responder com texto'), `${k}liga`, () => { x.writing = typed ?? ''; pintarPedido(); focus(`${k}escrita`); }, options.length ? 'quieto' : ''); b.disabled = dead; return b; };
      const send = several && i === p.perguntas.length - 1 ? holdsAnswer() : null;
      return [...(p.perguntas.length > 1 ? [linha(tx`${i + 1} de ${p.perguntas.length}`, 'ch-passo')] : []), el('h4', 'ch-cru', txPergunta(q.question)), el('div', 'ch-opcoes', ...options),
        ...(typed && x.writing === null ? [el('div', 'ch-texto ch-dita', typed)] : []), ...(x.writing === null ? [acoes(p.perguntas.length > 1 ? null : send, write())] : [field()]), ...(p.perguntas.length > 1 && send ? [acoes(send)] : [])];
    };
    const holdsAnswer = () => { const b = botao(e.sent ? tx('Mandar a mudança') : tx('Enviar'), 'enviar', () => answer(e), 'cheio'); b.disabled = dead || !ready() || e.state === 'held'; return b; };
    return p.perguntas.flatMap(part);
  }

  // Trying what the PR brings, before accepting it.
  const appDaTarefa = (t, e) => (apps.tem(t.numero, true) && !isClosed(e) ? apps.para(t.numero) : null);
  // Stuck, the short reason rarely says what is missing; the last thing the agent said in the task's own conversation does. Read while it is on
  // the panel. Kept by task: a read that fails leaves what was there, and the next one tries again.
  const lastWords = new Map(); // number -> { text, readAt }
  async function hear(t) {
    const was = lastWords.get(t.numero); if (!t.conversa || performance.now() - was?.readAt < HEAR_AGAIN_MS) return;
    const now = { text: was?.text ?? '', readAt: performance.now() }; lastWords.set(t.numero, now);
    try { const { mensagens } = await d.pedir(`/api/conversas/mensagens?id=${encodeURIComponent(t.conversa)}&limite=20`); now.text = plainText(mensagens.findLast((m) => m.role === 'assistant' && !m.parado && m.texto?.trim())?.texto ?? ''); } catch { return; }
    if (now.text !== (was?.text ?? '')) steady(pintarPedido);
  }
  function whatItSaid(t) {
    const text = lastWords.get(t.numero)?.text; if (!text) return [];
    return [el('div', 'ch-falou', el('div', '', el('small', '', tx('O que o agente disse por último')), botao(tx('Ver tudo'), 'ver-tudo', (b) => abrirTarefa(t.numero, b), 'quieto')), el('p', '', cutAtWord(text, MAX_SAID)))];
  }
  const resume = (t, e, classe) => holds(e, tx('Retomar'), 'sim', { url: '/api/esteira/retomar', body: { numero: t.numero }, done: tx('A tarefa voltou a andar') }, classe);
  const TAREFA = {
    responder: corpoDaDuvida,
    aprovar: (t, e) => [el('h4', '', tx('Plano para aprovar')), ...partes(t),
      acoes(botaoDeAprovar(t, e), verOPlano(t.numero), botao(tx('Mudar'), 'liga', () => ligar(t.numero)))],
    conta: (t, e) => [el('h4', '', t.contaParada === 'login' ? tx('Login expirado') : tx('Parada no limite')), linha(esperaDoCard(t)?.texto ?? ''),
      acoes(botaoDaConta(t, e, 'cheio'), botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b)))],
    retomar: (t, e) => t.travando ? [el('h4', '', tx('Travou num problema da revisão')), oQueTrava(t.travando),
      acoes(botao(tx('Responder'), 'liga', () => ligar(t.numero), 'cheio'), resume(t, e))] : [el('h4', '', tx('Travou')), ...(t.motivo ? [linha(t.motivo)] : []), ...whatItSaid(t),
      ...(GOES_NOWHERE.test(t.motivo ?? '') ? [acoes(botao(tx('Responder'), 'liga', () => ligar(t.numero), 'cheio'), resume(t, e))]
        : [acoes(t.contaParada && t.podeTrocarConta ? botaoDaConta(t, e) : null, resume(t, e, 'cheio'), botao(tx('Responder'), 'liga', () => ligar(t.numero)))])],
    decidir: (t) => [el('h4', '', tx('Falta a sua decisão')), t.travando ? oQueTrava(t.travando) : linha(tx('O Dev e a revisão não concordaram num ponto.')), acoes(botao(t.travando ? tx('Ver e decidir') : tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b, 'revisao'), 'cheio'))],
    comentario: (t, e) => [el('h4', '', tx('Comentaram na PR')), linha(tx('Escolha o que a equipe deve atender.')), acoes(botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b), 'cheio'), linkDaPr(t)), appDaTarefa(t, e)],
    conferir: (t) => [el('h4', '', tx('No ar, falta você conferir')), acoes(botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b), 'cheio'), botao(tx('Pedir ajuste'), 'liga', () => ligar(t.numero)))],
    pr: (t, e) => {
      const pr = prDe(t.acao.pr), indo = t.indoParaMain || (e.state === 'sending' && e.send.url === '/api/esteira/main'), nomeDaPr = pr && tx`${pr.repo}, PR ${pr.numero}`;
      if (t.sobras && !indo) return corpoDasSobras(t, pr, nomeDaPr, e);
      return [el('h4', '', indo ? tx('Mandando para a main') : tx('PR pronta')), ...(pr ? [linha(nomeDaPr)] : []), ...(indo || isClosed(e) ? [] : linhasDoEnvio(t)),
        acoes(t.podeMandarNaMain && !indo ? botaoDaMain(t, e) : null, linkDaPr(t, 'cheio'), botao(tx('Ver detalhes'), 'abre', (b) => abrirTarefa(t.numero, b), pr ? '' : 'cheio')), indo ? null : appDaTarefa(t, e)];
    },
  };
  // The PR is ready with small findings open: each one, the advice, and the choice between solving and sending. The advised button comes first.
  function corpoDasSobras(t, pr, nomeDaPr, e) {
    const { itens, commit, total } = t.sobras, qual = recomendacao(itens), diz = el('p', 'ch-diz', linhaDaRecomendacao(itens));
    if (pr) { const a = el('a', '', nomeDaPr); a.href = pr.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.dataset.k = 'pr-nome'; diz.append(' ', a); }
    const main = t.podeMandarNaMain ? botaoDaMain(t, e, qual === 'mandar' ? 'verde' : '') : null, cheio = !main || (qual === 'resolver' && armado !== chaveDaMain(t));
    const resolver = holds(e, tx('Resolver'), 'resolver', { url: '/api/esteira/arrumar', body: { numero: t.numero, commit }, done: tx('Pedido enviado para a equipe') }, cheio ? 'cheio' : '');
    return [el('h4', '', fraseDasSobras(total)), diz, listaDeAchados(itens), ...linhasDoEnvio(t),
      acoes(...(qual === 'mandar' ? [main, resolver] : [resolver, main]), t.aceitaMain === false || t.mudou || ['parados', 'not-started'].includes(t.testes?.estado) ? linkDaPr(t) : null), appDaTarefa(t, e)];
  }
  function linkDaPr(t, classe = '') {
    const pr = prDe(t.acao.pr ?? t.pr); if (!pr) return null;
    const a = el('a', `ch-bt ${classe}`.trim(), tx('Abrir a PR')); a.href = pr.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.dataset.k = 'pr'; return a;
  }

  // The same "…" menu (task-actions.mjs), which only enters the page when asked.
  function botaoDaConta(t, e, classe) {
    const b = sends(e, botao(tx('Trocar a conta'), 'conta', async () => {
      const { abrirContas } = await import('/task-actions.mjs');
      await abrirContas(b, t, (rota, corpo) => requests.hold(e, { url: `/api/esteira/${rota}`, body: { numero: t.numero, ...corpo }, label: tx('Trocar a conta'), done: tx('Conta trocada') }));
    }, classe));
    b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
    return b;
  }

  // Two taps, as in the popup: the first asks and counts for 5 s, and a reread midway does not undo it. Only the second sends.
  function emDoisToques(qual, k, texto, pergunta, e, what, classe = 'verde') {
    const b = armado === qual ? holds(e, pergunta, k, { ...what, label: texto }, 'verde') : sends(e, botao(texto, k, () => {
      desarmar(); armado = qual; armedAt = performance.now(); desarma = setTimeout(() => { desarmar(); pintarPedido(); }, VALE_CONFIRMAR);
      pintarPedido();
    }, classe));
    // The second click of a double click is the same gesture as the first: it does not confirm.
    b.addEventListener('click', (ev) => { if (armado === qual && ev.detail > 1 && performance.now() - armedAt < DOUBLE_CLICK_MS) ev.stopImmediatePropagation(); }, true);
    if (e.state === 'held') b.disabled = true;
    return b;
  }
  const chaveDaMain = (t) => `main-${t.numero}-${t.prCommit}`;
  // Conflict: the server answers well, and the task went back to the team.
  const botaoDaMain = (t, e, classe) => emDoisToques(chaveDaMain(t), 'main', tx('Mandar na main'), tx('Confirmar: mandar na main?'), e, { url: '/api/esteira/main', body: { numero: t.numero, commit: t.prCommit }, done: tx('Entrou na main') }, classe);
  const CONFLICT = tx('A main mudou no mesmo lugar e deu conflito. O Dev vai arrumar. Quando a PR ficar pronta de novo, toque em Mandar na main outra vez.');
  // The yes counts for the version that came with this card's parts: a new plan goes back to the first tap. Without version there is no text to approve.
  function botaoDeAprovar(t, e) {
    const versao = t?.plano?.versao; if (!versao) return null;
    return emDoisToques(`aprovar-${t.numero}-${versao}`, 'aprovar', tx('Aprovar'), tx('Confirmar: aprovar o plano?'), e, { url: '/api/esteira/aprovar', body: { numero: t.numero, versao }, done: tx('Plano aprovado') });
  }
  const desarmar = () => { clearTimeout(desarma); armado = null; };

  const questionOf = (e) => (e.item.tipo === 'responder' ? e.item.tarefa.acao.pergunta : null);
  /** How a request that left without this page ended. `quiet`: nothing to tell, so it leaves when the owner is not there. */
  function whyGone(e, reason = '') {
    const { tipo, numero, tarefa: t, confirmacao: c } = e.item, p = questionOf(e);
    if (p) {
      const got = dados.avisos.find((a) => a.pergunta?.id === p.id && a.respostas)?.respostas, mine = e.send?.given;
      if (got && mine && p.perguntas.every((q) => got[q.question] === mine[q.question])) return { sent: true };
      if (!got) return { text: tx('Não precisa mais de você'), note: [reason, mine && tx`A sua resposta "${e.send.label}" não foi usada.`].filter(Boolean).join(' '), quiet: !reason && !mine };
      putBack(p, got);
      return { text: tx('Já respondida em outro lugar'), note: [tx`Valeu a resposta "${said(Object.values(got))}".`, mine && tx`A sua, "${e.send.label}", não foi usada.`].filter(Boolean).join(' ') };
    }
    if (tipo === 'aprovar' || c?.tipo === 'aprovar') {
      if (dados.avisos.findLast((a) => a.tipo === 'plano' && a.numero === numero)?.aprovado) return { text: tx('Plano aprovado'), note: '' };
      const now = tarefa(numero); if (now && now.acao?.tipo !== 'aprovar' && !reason) return { text: tx('Não precisa mais de você'), quiet: true };
    }
    if (c) return Date.parse(c.vence) <= Date.now() ? { text: tx('Venceu'), note: tx('Este pedido venceu. Peça de novo no chat.') } : { text: tx('Não vale mais'), note: reason || tx('Este pedido não vale mais: a tarefa mudou ou ele já foi respondido.') };
    return { text: tx('Não precisa mais de você'), note: reason, quiet: !reason && !e.send };
  }
  // The answer is in, and the page that sent it closed before sending the change.
  function rebuild(key) {
    const a = dados.avisos.find((x) => x.respostas && x.pergunta && key === `responder-${x.numero}-${x.pergunta.id}`); if (!a) return null;
    const t = { papeis: [], ...tarefa(a.numero), numero: a.numero, titulo: a.titulo, acao: { tipo: 'responder', pergunta: a.pergunta } };
    putBack(a.pergunta, a.respostas);
    return { item: { chave: key, tipo: 'responder', numero: a.numero, confirmacao: null, tarefa: t }, sent: { given: a.respostas, label: said(Object.values(a.respostas)), done: tx('Resposta enviada') } };
  }

  const requests = createPendingRequests({
    // The read already in flight is from before the click: no longer counts.
    send: async (url, body) => { vez++; try { const r = await d.pedir(url, body, undefined, { keepalive: true }); return url === '/api/esteira/main' && r?.card?.estado === 'na-fila' ? { ...r, texto: tx('Deu conflito com a main'), conflict: true } : r; } finally { vez++; } },
    reread: (id) => (id === d.conversa() ? ler() : null),
    stored: d.stored, whyGone, rebuild, unsure: tx('A página fechou antes de saber se esta mudança chegou à tarefa. Se não souber, mande de novo.'),
    changed(e) {
      const p = questionOf(e);
      if (p && e.refused) putBack(p, e.refused.given, { typing: true }); // refused: what they wrote is not lost
      else if (p && e.resumed && e.send?.given) putBack(p, e.send.given);
      e.refused = null;
      if (e.conversation !== dados.id) return;
      if (e.state !== 'waiting' && e.state !== 'sending') announce(`${tabName(e.item)}. ${stateText(e)}. ${e.note}`);
      if (e.state === 'held') d.stay(lugarPedido);
      steady(pintarPedido); if (isClosed(e)) pintarMarcos();
    },
  });
  function undo(e) {
    const p = questionOf(e), gave = requests.undo(e); if (!gave) return;
    if (p) {
      const now = (e.state === 'sending' ? e.send : e.sent)?.given; putBack(p, now);
      if (!now && p.perguntas.length === 1) putBack(p, gave.given, { typing: true });
    }
    pintarPedido();
  }

  // ---- drawing ----

  // The list, the question and the foot are painted by parts ([key, signature, make]): what did not change keeps its node, so a click, a text or a
  // scroll under way is not lost.
  function settle(box, parts) {
    const keys = new Set(parts.map(([k]) => k));
    for (const n of [...box.childNodes]) if (!keys.has(n._key)) n.remove();
    const now = new Map([...box.childNodes].map((n) => [n._key, n]));
    parts.forEach(([key, sig, make], i) => {
      let n = now.get(key);
      if (n?._sig !== sig) { const next = Object.assign(make(), { _key: key, _sig: sig }); n?.replaceWith(next); n = next; }
      if (box.childNodes[i] !== n) box.insertBefore(n, box.childNodes[i] ?? null);
    });
  }
  const inUse = () => {
    const a = document.activeElement;
    return lugarPedido.isConnected && (performance.now() - touchedAt < IN_USE_MS || lugarPedido.matches(':hover') || (lugarPedido.contains(a) && a.matches('textarea, :focus-visible')));
  };
  // While the owner is at the panel, what enters above it does not move it.
  function steady(paint) {
    const s = lugarPedido.querySelector('.ch-pede'), top = s && inUse() ? s.getBoundingClientRect().top : null; paint();
    const after = top !== null && lugarPedido.querySelector('.ch-pede'); if (after) $('conversa').scrollTop += after.getBoundingClientRect().top - top;
  }
  // Repainting between the press and the release would lose the click: it waits for it.
  lugarPedido.addEventListener('click', () => { pressed = false; }, true);
  for (const type of ['pointerdown', 'keydown']) lugarPedido.addEventListener(type, () => { touchedAt = performance.now(); if (type === 'pointerdown') pressed = true; }, true);
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { if (pressed) setTimeout(() => { pressed = false; if (latePaint) steady(pintarPedido); }, 0); }, true);

  const live = el('div', 'visually-hidden'); live.setAttribute('role', 'status');
  const announce = (text) => { live.textContent = text; };
  const tabName = (x) => (x.confirmacao && x.confirmacao.tipo !== 'aprovar' ? titleOf(x.confirmacao) : `#${x.numero} ${x.tarefa?.titulo ?? x.confirmacao?.titulo ?? ''}`.trim());
  const inFive = HOLD_MS / 1000;
  function stateText(e) {
    if (e.next) return tx`Enviando. Depois vai a mudança: ${e.next.label}`;
    return { waiting: () => (e.fresh ? tx('Chegou agora') : tx('Esperando você')), held: () => tx`Vai em ${inFive} s: ${e.send.label}`, sending: () => tx`Enviando: ${e.send.label}`,
      sent: () => e.text || (e.sent.given ? tx`Enviada: ${e.sent.label}` : e.sent.done), failed: () => tx('Não foi'), gone: () => e.text }[e.state]();
  }
  const signal = (state, conflict) => { const i = el('i', `ch-sinal ${conflict ? 'gone' : state}`); i.setAttribute('aria-hidden', 'true'); return i; };
  const canUndo = (e) => e.state === 'held' || e.next;
  function stateRow(e, k = '', text = stateText(e)) {
    const row = el('div', `ch-estado ${e.state}`, signal(e.state, e.conflict), el('span', '', text),
      canUndo(e) ? botao(tx('Desfazer'), `${k}desfaz`, () => undo(e)) : e.state === 'failed' ? botao(tx('Tentar de novo'), `${k}repete`, () => requests.retry(e)) : null);
    // Back on a tab whose send is under way, the bar goes on from where it was.
    if (e.state === 'held') { const bar = el('u', 'ch-prazo'); bar.style.animationDelay = `${e.since - Date.now()}ms`; row.append(bar); }
    return row;
  }
  // What the state alone does not say: why it was refused, and what changing or undoing can no longer do.
  function noteOf(e) {
    const more = e.state === 'sent' && (e.conflict ? CONFLICT : e.sent.final ? tx('Não dá para voltar atrás.') : e.sent.given ? tx('Se escolher outra, ela vai como mensagem para a tarefa. Não desfaz o que ela já começou.') : '');
    const text = [e.note, more].filter(Boolean).join(' '); return text ? linha(text, `ch-aviso ${e.state}`) : null;
  }

  // Cancelling is the only thing that takes several at once: each one is ticked, and the button says which.
  // Its row says the state in a word and never grows, so a send that ends does not move the next box under the pointer.
  const cancelState = (e) => (e.state === 'held' ? tx`Vai em ${inFive} s` : e.state === 'sending' ? tx('Enviando…') : e.state === 'sent' ? (e.sent.final ? tx('Cancelada') : tx('Não cancelada')) : stateText(e));
  const inWords = (list) => new Intl.ListFormat(locale).format(list.map((e) => `#${e.item.numero}`));
  function cancelList(tab, cancels) {
    const picked = cancels.filter((e) => isPending(e) && tab.ticked.has(e.id)), all = (sim) => { for (const e of picked) { tab.ticked.delete(e.id); requests.hold(e, decide(e, sim)); } };
    const go = botao(picked.length ? tx`Cancelar ${inWords(picked)}` : tx('Escolha o que cancelar'), 'cancela-varias', () => all(true), 'cheio'), keep = botao(picked.length ? tx`Não cancelar ${inWords(picked)}` : tx('Não cancelar'), 'mantem-varias', () => all(false));
    go.disabled = keep.disabled = !picked.length;
    return el('section', 'ch-conf', el('h4', '', tx('Cancelar tarefas?')), el('ul', 'ch-marcas', ...cancels.map((e) => {
      const box = el('input'); box.type = 'checkbox'; box.checked = !isPending(e) ? e.send?.final || e.sent?.final || false : tab.ticked.has(e.id); box.disabled = !isPending(e); box.dataset.k = `marca-${e.id}`;
      box.addEventListener('change', () => { if (!tab.ticked.delete(e.id)) tab.ticked.add(e.id); pintarPedido(); });
      return el('li', '', el('label', '', box, el('span', 'ch-nome', e.item.tarefa?.titulo ?? e.item.confirmacao.titulo ?? ''), numeroDaTarefa(e.item.numero)), e.state === 'waiting' ? null : stateRow(e, `${e.id}-`, cancelState(e)));
    })), linha(tx('Cancelar não volta atrás depois de enviado.')), acoes(go, keep), ...cancels.filter((e) => e.note).map((e) => linha(`#${e.item.numero}: ${e.note}`, `ch-aviso ${e.state}`)));
  }
  const bodyOf = (e) => (e.item.confirmacao ? corpoDaConfirmacao(e) : TAREFA[e.item.tipo](e.item.tarefa, e)).filter(Boolean);
  function paneOf(tab) {
    const [e] = tab.requests, pane = el('div', 'ch-pane'); pane.dataset.tab = tab.id;
    if (tab.requests.length === 1) {
      // A long text comes before its button, never under it: what the yes accepts was all on the way there.
      const { no } = topo(e.item), read = e.item.confirmacao && e.item.confirmacao.tipo !== 'aprovar'; pane.classList.toggle('por-extenso', Boolean(read));
      pane.append(...(no ? [no] : []), ...bodyOf(e)); const note = noteOf(e); if (note) (([...pane.querySelectorAll('.ch-acoes')].at(-1)) ?? pane).append(note);
      return pane;
    }
    pane.classList.add('por-extenso');
    const cancels = tab.requests.filter((x) => x.item.confirmacao.tipo === 'cancelar'), together = cancels.length > 1;
    if (together) pane.append(cancelList(tab, cancels));
    for (const x of tab.requests) if (!together || !cancels.includes(x)) {
      const { no } = topo(x.item), s = el('section', 'ch-conf', no, ...bodyOf(x), stateRow(x, `${x.id}-`), noteOf(x));
      for (const n of s.querySelectorAll('[data-k]')) if (!n.dataset.k.startsWith(`${x.id}-`)) n.dataset.k += `-${x.id}`;
      pane.append(s);
    }
    return pane;
  }

  const ORDER = ['failed', 'waiting', 'held', 'sending', 'sent', 'gone'];
  const worst = (tab) => tab.requests.toSorted((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state))[0];
  const waitingIn = (tab) => tab.requests.filter(isPending).length;
  function show(tab, { focus = false } = {}) {
    const p = requests.panel(dados.id); p.shown = tab; p.list = p.tabs.length > 1; pintarPedido();
    announce(tab.requests.length > 1 ? tx('Para você confirmar') : `${tabName(tab.requests[0].item)}. ${questionOf(tab.requests[0]) ? txPergunta(questionOf(tab.requests[0]).perguntas[0].question) : ''}`);
    if (focus) lugarPedido.querySelector('[role=tab][aria-selected=true]')?.focus({ preventScroll: true });
    lugarPedido.querySelector('[role=tab][aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // The next one that still waits; none left, the next in line. It never waits for a send.
  function next() { const p = requests.panel(dados.id), i = p.tabs.indexOf(p.shown), after = [...p.tabs.slice(i + 1), ...p.tabs.slice(0, i)]; if (after.length) show(after.find(waitingIn) ?? after[0]); }
  function hide() { requests.hide(dados.id); steady(() => { pintarMarcos(); pintarPedido(); encaixar(); }); if (document.activeElement === document.body) (lugarPedido.querySelector('[role=tab][aria-selected=true]') ?? $('pedido')).focus({ preventScroll: true }); }

  function tabOf(tab, chosen) {
    const e = worst(tab), many = tab.requests.length > 1, x = e.item, one = x.confirmacao && x.confirmacao.tipo !== 'aprovar';
    const text = many ? (waitingIn(tab) ? tx`${waitingIn(tab)} para confirmar` : stateText(e)) : stateText(e);
    const b = el('button', 'ch-aba', el('span', 'ch-aba-nome', ...(many || x.numero == null ? [el('span', 'ch-nome', many ? tx('Confirmações') : titleOf(x.confirmacao))] : [el('span', 'ch-nome', one ? titleOf(x.confirmacao) : x.tarefa?.titulo ?? x.confirmacao?.titulo ?? ''), numeroDaTarefa(x.numero)])), signal(e.state, e.conflict), el('small', '', text));
    b.type = 'button'; b.dataset.k = `aba-${tab.id}`; b.id = `ch-aba-${tab.id}`; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(chosen)); b.setAttribute('aria-controls', 'ch-painel'); b.tabIndex = chosen ? 0 : -1;
    if (many || x.numero == null) b.classList.add('grupo'); if (chosen) b.classList.add('aberta'); if (e.fresh) b.classList.add('nova');
    b.addEventListener('click', () => show(tab)); return b;
  }
  const STEPS = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
  function onTabKey(ev) {
    const { tabs, shown } = requests.panel(dados.id), i = tabs.indexOf(shown), to = STEPS[ev.key] ? (i + STEPS[ev.key] + tabs.length) % tabs.length : ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1 : -1;
    if (to < 0) return; ev.preventDefault(); show(tabs[to], { focus: true });
  }
  function listOf() {
    const tabs = el('div', 'ch-abas'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', tx('Esperando você')); tabs.addEventListener('keydown', onTabKey);
    return el('div', 'ch-lista', el('div', 'ch-lista-topo'), tabs);
  }
  const withKey = (n, k) => { n.dataset.k = k; return n; };
  const assinaturaDe = (item) => [item.chave, apps.tem(item.numero, true), item.confirmacao, item.tarefa && [item.tarefa.titulo, item.tarefa.papeis, item.tarefa.motivo, item.tarefa.acao, item.tarefa.plano, item.tarefa.podeMandarNaMain, item.tarefa.prCommit, item.tarefa.indoParaMain, item.tarefa.sobras, item.tarefa.travando, lastWords.get(item.numero)?.text, item.tarefa.aceitaMain, esperaDoEnvio(item.tarefa), item.tarefa.contaParada, item.tarefa.podeTrocarConta, item.tarefa.retomarEm, item.tarefa.conta]];
  const sigOf = (e) => [e.id, assinaturaDe(e.item), e.state, e.since, e.send?.label, e.next?.label, e.sent?.label, e.note, e.text, e.fresh, questionOf(e) && answers.get(questionOf(e).id)?.map((x) => [x.value, [...x.marks], x.writing !== null])];

  function paintPanel(s, p) {
    const tab = p.shown, alone = tab.requests.length === 1 ? tab.requests[0] : null, all = p.tabs.flatMap((t) => t.requests), done = all.filter(isClosed).length, open = all.filter(isPending).length;
    for (const e of tab.requests) { e.fresh = false; if (e.item.tipo === 'retomar' && !e.item.tarefa.travando && isPending(e)) hear(e.item.tarefa); }
    s.className = `ch-pede ${alone ? classeDoPapel(topo(alone.item).id) : ''}${p.list ? ' em-lista' : ''}${done < all.length ? ' espera' : ''}`.replace(/\s+/g, ' ').trim();
    s.dataset.chave = tab.requests[0].key;
    settle(s, [...(p.list ? [['list', '', listOf]] : []), ['pane', JSON.stringify([tab.id, armado, tab.requests.map(sigOf), [...tab.ticked]]), () => paneOf(tab)], ['foot', '', () => el('div', 'ch-pe')], ['live', '', () => live]]);
    const pane = s.querySelector('.ch-pane'); pane.id = 'ch-painel';
    for (const [k, v] of [['role', 'tabpanel'], ['aria-labelledby', `ch-aba-${tab.id}`]]) if (p.list) pane.setAttribute(k, v); else pane.removeAttribute(k);
    if (p.list) {
      const hides = () => { const b = botao(tx('Esconder'), 'esconde', hide, 'quieto'); b.setAttribute('aria-label', tx('Esconder respondidas')); b.title = tx('Esconder respondidas'); return b; };
      settle(s.querySelector('.ch-lista-topo'), [['n', String(open), () => el('span', '', open ? tx`${open} esperando você` : tx('Tudo respondido'))], ...(done ? [['hide', '', hides]] : [])]);
      settle(s.querySelector('.ch-abas'), p.tabs.map((t) => [t.id, JSON.stringify([t === tab, t.requests.map((e) => [e.state, stateText(e), tabName(e.item), e.fresh])]), () => tabOf(t, t === tab)]));
    }
    settle(s.querySelector('.ch-pe'), [
      ['state', JSON.stringify(alone ? [alone.id, alone.state, alone.since, stateText(alone)] : waitingIn(tab)), () => (alone ? stateRow(alone) : el('div', 'ch-estado', signal(waitingIn(tab) ? 'waiting' : 'sent'), el('span', '', waitingIn(tab) ? tx`${waitingIn(tab)} para confirmar` : tx('Tudo respondido aqui'))))],
      ...(p.list ? [['next', '', () => botao(tx('Próxima'), 'proxima', next)]] : done === all.length ? [['hide', '', () => botao(tx('Esconder'), 'esconde', hide, 'quieto')]] : []),
    ]);
  }
  function pintarPedido() {
    if (pressed && performance.now() - touchedAt < IN_USE_MS) { latePaint = true; return; }
    latePaint = false;
    const p = requests.panel(dados.id), hidden = p.list ? 0 : p.tabs.length - 1, all = p.tabs.flatMap((t) => t.requests), first = !lugarPedido.childElementCount, moved = !inUse();
    const notice = () => { const x = withKey(el('button', 'ch-x', icone('x')), 'recado'); x.type = 'button'; x.setAttribute('aria-label', tx('Fechar o aviso')); x.addEventListener('click', () => { recado = ''; pintarPedido(); }); const r = el('div', 'ch-recado', el('span', '', recado), x); r.setAttribute('role', 'alert'); return r; };
    const section = () => { const s = el('section', 'ch-pede'); s.setAttribute('aria-label', tx('Esperando você')); return s; };
    const others = () => { const b = withKey(el('button', 'ch-outro', el('span', '', hidden === 1 ? tx('Mais 1 esperando você') : tx`Mais ${hidden} esperando você`), icone('dir')), 'outro'); b.type = 'button'; b.addEventListener('click', next); return b; };
    keepFocus(lugarPedido, () => {
      settle(lugarPedido, [...(recado ? [['notice', recado, notice]] : []), ...(p.shown ? [['panel', '', section]] : []), ...(hidden > 0 ? [['others', String(hidden), others]] : [])]);
      if (p.shown) paintPanel(lugarPedido.querySelector('.ch-pede'), p);
    });
    // Asked again while they are at it, the panel stays where it is, and goes to its time when they leave.
    if (first || moved || !lugarPedido.childElementCount) acertarHora(doPedido, all.filter((e) => !isClosed(e)).map((e) => e.item.confirmacao?.quando ?? e.item.tarefa?.desde));
    encaixar();
  }

  // ---------- what is running ----------

  function dizer(t) {
    const q = quemEsta(t), vez = esperaDaVez(t) !== null, b = el('button', `ch-anda-um${vez ? ' na-vez' : ''}`, rostoPensando(q.ids[0], vez), el('span', '', el('b', '', q.nome), ` ${minuscula(t.progresso?.frase ?? '')}`, el('em', '', t.titulo)), numeroDaTarefa(t.numero));
    b.type = 'button'; b.title = t.titulo; b.dataset.k = `anda-${t.numero}`; b.addEventListener('click', () => abrirTarefa(t.numero, b)); return b;
  }
  function pintarAnda() { const l = emAndamento(dados.tarefas); linhaDoQueAnda(l); acertarHora(doQueAnda, l.map((t) => t.desde)); }
  function linhaDoQueAnda(l) {
    const ass = JSON.stringify(l.map((t) => [t.numero, t.titulo, t.papeis, t.progresso?.frase, esperaDaVez(t) !== null]));
    if (ass === assAnda) return;
    assAnda = ass;
    const aberta = lugarAnda.querySelector('details')?.open === true;
    if (!l.length) return lugarAnda.replaceChildren();
    if (l.length === 1) return trocarFilhos(lugarAnda, [el('div', 'ch-anda', dizer(l[0]))]);
    // The first stays on the line opening the list; open, it also leads to the task by name.
    const um = dizer(l[0]), s = el('summary', '', ...um.childNodes, el('small', '', tx`mais ${l.length - 1}`), icone('dir')), n = el('details', 'ch-anda', s, el('ul', '', ...l.slice(1).map((t) => el('li', '', dizer(t)))));
    s.dataset.k = 'anda'; s.classList.toggle('na-vez', um.classList.contains('na-vez')); n.open = aberta;
    n.addEventListener('toggle', () => { if (n.open) n.scrollIntoView({ block: 'nearest' }); }); // opened at the screen foot, the list would be hidden
    const nome = s.querySelector('em'), abre = nomeDaTarefa(l[0].numero, l[0].titulo, `anda-${l[0].numero}`, false); // its #N is already on the line
    nome.replaceChildren(abre); abre.addEventListener('click', (e) => e.preventDefault());
    trocarFilhos(lugarAnda, [n]);
  }

  // ---------- mid-conversation ----------

  function cartaoDaCriada(m) {
    // Finished, the face of who delivered it stays. On main, what says it ended is the green card: here only its name is left.
    const t = tarefa(m.numero), q = quemEsta(t ?? {}), fechada = FECHADAS.includes(t?.estado), entrou = naMain(t), nome = el('span', 'ch-linha', el('span', 'ch-nome', t?.titulo ?? m.titulo), numeroDaTarefa(m.numero)), id = q.ids[0] ?? (fechada ? quemEntregou(t) : null), cara = id ? rosto(id, 28) : null;
    const b = el('button', `ch-ct ${classeDoPapel(q.ids[0])}`.trim(), ...(entrou ? [el('span', 'ch-quem', cara, nome)] : [el('span', 'ch-quem', cara, el('b', '', q.nome)), nome]));
    b.type = 'button'; b.dataset.k = `ct-${m.numero}`; b.classList.toggle('sem-papel', !q.ids.length); b.classList.toggle('na-vez', esperaDaVez(t) !== null); b.addEventListener('click', () => abrirTarefa(m.numero, b)); return b;
  }
  const naMain = (t) => t?.estado === 'feito' && dados.avisos.some((a) => a.tipo === 'na-main' && a.numero === t.numero);
  const notaDo = (m) => el('p', 'ch-nota', rosto(m.papel, 22), nomeDaTarefa(m.numero, tarefa(m.numero)?.titulo ?? m.titulo, `nota-${m.id}`), el('span', '', m.texto));
  // Two PRs of the same task give two cards: the app stays on the last.
  const temApp = (m) => m.tipo === 'na-main' && apps.tem(m.numero) && dados.avisos.findLast((a) => a.tipo === 'na-main' && a.numero === m.numero)?.id === m.id;
  // The agent tells that the task entered main, when it entered. Stays in the conversation.
  function cartaoDaMain(m) {
    const ficha = d.agente(), cara = deHtml(avatarHtml(ficha, 28, 'deco')), pr = prDe(m.pr), [antes, depois] = tx`Pronto, ${'\0'} entrou na main.`.split('\0');
    ajustarAvatares(el('i', '', cara));
    const s = el('section', 'ch-main', el('div', 'ch-quem', cara, el('b', '', ficha.nome)), el('p', '', antes, nomeDaTarefa(m.numero, tarefa(m.numero)?.titulo ?? m.titulo, `main-${m.id}`), depois, m.noAr ? ` ${tx('Já está no ar.')}` : ''));
    if (temApp(m)) { s.classList.add('com-app'); s.append(apps.para(m.numero, pr?.url)); }
    else if (pr) { const a = el('a', '', tx`Abrir a PR ${pr.numero}`); a.href = pr.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; s.append(a); }
    return s;
  }
  // ---------- a main break (main-watch.mjs) ----------

  // What the owner is sending from a break card: `${m.id}` -> 'propor' (asking for the confirmation) or the confirmed action.
  const naQuebra = new Map();
  const daQuebra = (m) => dados.confirmacoes.find((c) => DA_QUEBRA.includes(c.tipo) && c.numero === m.numero && c.entrou === m.entrou) ?? null;
  // A confirmation of what is already done (the PR exists, the task was created, or the undo was refused) no longer asks.
  const valeAinda = (m, c) => c && (c.tipo === 'reverter-main' ? !m.revert && !m.recusa : !m.correcao);
  async function pedirNaQuebra(m, fase, rota, corpo) {
    if (naQuebra.has(m.id)) return;
    naQuebra.set(m.id, fase); pintarMarcos();
    try { await d.pedir(rota, corpo); } catch (e) { recado = e.message; pintarPedido(); }
    finally { naQuebra.delete(m.id); await ler(); pintarMarcos(); }
  }
  const proporNaQuebra = (m, acao) => pedirNaQuebra(m, 'propor', '/api/esteira/main-quebrou', { numero: m.numero, entrou: m.entrou, acao, conversa: d.conversa() });
  const decidirNaQuebra = (m, c, sim) => pedirNaQuebra(m, sim ? c.tipo : 'propor', '/api/esteira/confirmacao', { id: c.id, sim, conversa: d.conversa() });
  const nota = (ok, ...texto) => el('p', 'ch-qnota', el('span', `ch-ponto ${ok ? 'ok' : 'er'}`), el('span', '', ...texto));
  const recusaDe = (r) => (r === 'sem-acesso' ? tx`Não deu para desfazer: ${d.agente().nome} não tem acesso de escrita neste repositório. Use Corrigir, ou desfaça no GitHub.` : tx('Não deu para desfazer: a main mudou depois do merge e o desfazer não se aplica mais. Use Corrigir.'));
  function acoesDaQuebra(m) {
    const fase = naQuebra.get(m.id), c = daQuebra(m), box = el('div', 'ch-acoes');
    box.setAttribute('aria-live', 'polite');
    if (fase === 'reverter-main' || fase === 'corrigir-main') {
      const e = el('div', 'ch-espera', el('span', 'ch-anel'), fase === 'reverter-main' ? tx('Abrindo a PR que desfaz…') : tx('Criando a tarefa…'));
      e.setAttribute('role', 'status'); box.append(e); return box;
    }
    if (valeAinda(m, c)) {
      box.append(el('p', 'ch-qpergunta', c.pergunta), botao(c.sim, 'q-sim', () => decidirNaQuebra(m, c, true), 'cheio'), botao(c.nao, 'q-nao', () => decidirNaQuebra(m, c, false), 'quieto'));
    } else {
      if (m.revert) { const a = el('a', '', tx`PR ${m.revert.pr}`); a.href = m.revert.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; const [antes, depois] = tx`Abri a ${'\0'}, que desfaz o merge. Ela entra na main quando você mandar.`.split('\0'); box.append(nota(true, antes, a, depois)); }
      else if (m.recusa) box.append(nota(false, recusaDe(m.recusa)));
      if (m.correcao) {
        const t = tarefa(m.correcao.numero), b = el('button', 'ch-qtarefa', el('span', 'ch-quem', el('span', '', quemEsta(t ?? { estado: 'na-fila' }).nome)), el('span', 'ch-linha', el('span', 'ch-nome', t?.titulo ?? m.correcao.titulo), numeroDaTarefa(m.correcao.numero)));
        b.type = 'button'; b.addEventListener('click', () => abrirTarefa(m.correcao.numero, b));
        box.append(nota(true, tx('Criei uma tarefa para corrigir.')), b);
      }
      const desfazer = !m.revert && !m.recusa, cheio = !m.correcao && !m.revert;
      if (desfazer) box.append(botao(tx('Desfazer'), 'q-desfazer', () => proporNaQuebra(m, 'reverter-main'), cheio ? 'cheio' : ''));
      if (!m.correcao) box.append(botao(tx('Corrigir'), 'q-corrigir', () => proporNaQuebra(m, 'corrigir-main'), cheio && !desfazer ? 'cheio' : ''));
    }
    if (fase === 'propor') for (const b of box.querySelectorAll('button')) b.disabled = true;
    return box;
  }
  function cartaoDaQuebra(m) {
    const ficha = d.agente(), cara = deHtml(avatarHtml(ficha, 28, 'deco')), titulo = tarefa(m.numero)?.titulo ?? m.titulo;
    const [antes, depois] = tx`A main quebrou depois que ${'\0'} entrou.`.split('\0');
    ajustarAvatares(el('i', '', cara));
    const checks = el('ul', 'ch-checks', ...m.checks.map((c) => {
      const x = deHtml('<span class="ch-xis" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5"/></svg></span>'), li = el('li', '', x, el('span', 'ch-check', c.nome),
        el('span', 'ch-antes', c.repetido ? tx('passava antes do merge · falhou de novo') : tx('passava antes do merge · não deu para repetir')));
      li.title = c.nome; return li;
    }));
    const logs = m.checks.map((c) => c.log).filter(Boolean).join('\n\n');
    let pode = null;
    if (m.outra) { const [a, b] = (m.outra.min ? tx`Pode ser esta tarefa ou ${'\0'}, que entrou ${m.outra.min} min antes.` : tx`Pode ser esta tarefa ou ${'\0'}.`).split('\0'); pode = el('p', 'ch-pode', a, nomeDaTarefa(m.outra.numero, m.outra.titulo, `outra-${m.id}`), b); }
    // The time, as in the conversation: on a line above the card and at the top right of it.
    const hora = Number.isFinite(m.quando) ? new Date(m.quando).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
    const s = el('section', 'ch-quebra', el('div', 'ch-quem', cara, el('b', '', ficha.nome), hora ? el('span', 'ch-hora', hora) : null), el('p', '', antes, nomeDaTarefa(m.numero, titulo, `quebra-${m.id}`), depois), pode, checks,
      logs ? mais(tx('Ver o fim do log'), el('pre', 'ch-log', logs), `log-${m.id}`, true) : null, acoesDaQuebra(m));
    s.setAttribute('aria-label', `${antes}${titulo}${depois}`);
    return hora ? el('div', 'ch-quebra-caixa', el('div', 'ch-quando', hora), s) : s;
  }
  const assDaQuebra = (m) => m.tipo === 'main-quebrou' && [m.checks, m.outra, m.revert, m.correcao, m.recusa, daQuebra(m), naQuebra.get(m.id), m.correcao && quemEsta(tarefa(m.correcao.numero) ?? {}).nome];

  function pintarMarcos() {
    const listed = new Set(requests.entries(dados.id).map((e) => `duvida-${e.item.tarefa?.acao?.pergunta?.id}-fim`)); // still in the list, answered: its note comes when they hide it
    const lista = marcosDaConversa(dados.avisos).filter((m) => !listed.has(m.id)), vivos = new Set(lista.map((m) => m.id));
    for (const [id, x] of marcos) if (!vivos.has(id)) { x.no.remove(); marcos.delete(id); }
    for (const m of lista) {
      const t = tarefa(m.numero), ass = JSON.stringify([m.texto, m.pr, m.noAr, t?.titulo ?? m.titulo, m.tipo === 'criada' && [quemEsta(t ?? {}), t?.entregou, t?.etapa, naMain(t), esperaDaVez(t) !== null], temApp(m), assDaQuebra(m)]), ja = marcos.get(m.id);
      if (ja?.ass === ass) continue;
      const no = m.tipo === 'criada' ? cartaoDaCriada(m) : m.tipo === 'na-main' ? cartaoDaMain(m) : m.tipo === 'main-quebrou' ? cartaoDaQuebra(m) : notaDo(m), foco = document.activeElement, focado = ja?.no.contains(foco);
      if (ja?.no.querySelector('details[open]')) { const k = ja.no.querySelector('details[open] > summary').dataset.k; const de = no.querySelector(`summary[data-k="${CSS.escape(k)}"]`); if (de) de.parentNode.open = true; }
      if (ja) { ja.no.replaceWith(no); if (focado) (no.contains(foco) ? foco : no.matches('button') ? no : no.querySelector('button')).focus({ preventScroll: true }); }
      marcos.set(m.id, { ...ja, m, no, ass });
    }
  }
  // The time of each speech, on the server clock: the stored one, or the local corrected. The running turn's is when it started.
  const horaDe = (f) => (f._salva && Number(f.dataset.quando) > 0 ? Number(f.dataset.quando) : Number(f.dataset.hora ?? f.dataset.quando ?? f.dataset.desde) + desvio);
  /** Each milestone in its place. Runs after each batch of speeches; what is already in place does not move, not even when the speech time changes. */
  function encaixar() {
    if (!ligado || dados.id !== d.conversa()) return;
    const c = $('conversa'), vivo = d.vivo(), els = [...c.querySelectorAll(':scope > .cv-msg')].filter((f) => f === vivo || !f.classList.contains('digitando')), falas = els.map((f) => ({ quando: horaDe(f), minha: f.classList.contains('user') }));
    const depois = new Map(); // the speech (null: conversation without any) -> the milestones, in order, and finally the request and what is running
    for (const x of [...[...marcos.values()].sort((a, b) => a.m.quando - b.m.quando), ...pontas.filter((x) => x.m.quando !== null)]) {
      // The running turn's and the one waiting for them to read still change place: meanwhile, the time counts.
      if (!x.fala?.isConnected || x.movel) {
        // Redrawn (the person went to another conversation and back), the speech that entered live brings no time: the previous counts, by text.
        const volta = lugares.get(x.m.id), i = lugarDoMarco(x.m, falas, { cortada: d.cortada() });
        x.fala = (volta && els.findLast((f) => f._base === volta)) || null;
        if (!x.fala && i === null) {
          if (x.m.tipo !== 'ponta') { x.no.remove(); continue; }
          // What still waits for the owner does not vanish with the conversation start: stays at its top.
          const alto = els[0].previousElementSibling?.matches('.cv-quando') ? els[0].previousElementSibling : els[0];
          if (alto.previousElementSibling !== x.no) alto.before(x.no);
          continue;
        }
        x.fala ??= els[i] ?? null; x.movel = x.fala?.matches('.digitando, .na-fila') === true;
      }
      if (x.fala?._base && !x.movel) lugares.set(x.m.id, x.fala._base);
      const onde = x.fala ?? els.at(-1) ?? null;
      depois.set(onde, [...(depois.get(onde) ?? []), x]);
    }
    const grupos = new Set();
    for (const [fala, xs] of depois) {
      // The approval request and the skill proposal belong to the speech: stay glued to it, before what came after.
      let cursor = fala;
      while (cursor?.nextElementSibling?.matches('.cv-aprov, .cv-skill')) cursor = cursor.nextElementSibling;
      for (let i = 0; i < xs.length;) {
        let j = i + 1; // as criadas seguidas dividem a mesma fileira
        while (xs[i].m.tipo === 'criada' && xs[j]?.m.tipo === 'criada') j++;
        const juntos = xs.slice(i, j);
        let no = juntos[0].no;
        if (juntos[0].m.tipo === 'criada') {
          no = juntos.map((x) => x.no.parentNode).find((p) => p?.classList?.contains('ch-criadas') && !grupos.has(p)) ?? el('div', 'ch-criadas');
          if (juntos.length !== no.children.length || juntos.some((x, k) => no.children[k] !== x.no)) no.replaceChildren(...juntos.map((x) => x.no));
          grupos.add(no);
        }
        if (cursor ? cursor.nextElementSibling !== no : no.parentNode !== c) { if (cursor) cursor.after(no); else $('esteira-ponta').before(no); }
        cursor = no; i = j;
      }
    }
    for (const g of c.querySelectorAll(':scope > .ch-criadas')) if (!grupos.has(g)) g.remove();
  }

  // ---------- ler ----------

  function receber(id, r, desde) {
    if (id !== d.conversa()) return;
    const primeira = dados.id !== id;
    dados = { id, tarefas: r.tarefas ?? [], avisos: r.avisos ?? [], confirmacoes: r.confirmacoes ?? [], cuidando: r.cuidando ?? null }; lidoEm = performance.now(); apps.receber(r.apps, desde);
    if (Number.isFinite(Date.parse(r.agora))) desvio = Date.parse(r.agora) - Date.now();
    if (!ligado) return;
    const added = requests.receive(id, { open: pedidosAbertos(dados), asking: pedidosAbertos({ tarefas: dados.tarefas }) }, { inUse: inUse() });
    const keys = added.filter((e) => e.item.tipo === 'confirmar').map((e) => e.key);
    if (primeira) d.jaVisto(keys);
    else {
      if (keys.length) d.tocar('aviso', { conversa: id, chaves: keys });
      if (added.length) announce(added.length === 1 ? tx('Mais 1 esperando você') : tx`Mais ${added.length} esperando você`);
    }
    requests.resume(id);
    d.lendoNoLugar(() => { cuidado.pintar(dados.cuidando, dados.tarefas); steady(() => { pintarMarcos(); pintarPedido(); pintarAnda(); encaixar(); }); pintarLigada(); marcarFalas(); });
    avisarEspera(dados.tarefas, { quieto: primeira }); d.aoLer(dados.tarefas, primeira); ligarDoEndereco();
  }
  async function ler() {
    const id = d.conversa(); if (!ligado || !id) return;
    const minha = ++vez, desde = performance.now(); let r;
    try { r = await d.pedir(`/api/esteira/conversa?conversa=${encodeURIComponent(id)}`); } catch { return; /* what is on screen stays */ }
    if (minha === vez) receber(id, r, desde);
  }
  function tique() {
    if (!ligado || document.hidden) return;
    apps.tique(); if (requests.sending()) return;
    const agora = Boolean(d.turno()), acabou = noTurno && !agora; noTurno = agora;
    if (acabou || (performance.now() - lidoEm > (agora ? RELER_NO_TURNO : RELER_PARADO) && (agora || temAberta(dados)))) { lidoEm = performance.now(); ler(); }
  }

  // ---------- the task tied to the field ----------

  const ligada = () => (ligado && ligadas.get(d.conversa())) || null;
  function ligar(numero, titulo) { ligadas.set(d.conversa(), { numero, titulo: tarefa(numero)?.titulo ?? titulo ?? tx`Tarefa ${numero}` }); pintarLigada(); d.aoLigar(); d.focar(); }
  // From the address (?tarefa=N, the "Talk in chat" of another page; ?popup=N, the notice): only counts if the task is of this conversation, which the read says.
  let doEndereco = null;
  function ligarDoEndereco() {
    if (doEndereco?.id !== d.conversa() || dados.id !== doEndereco.id) return;
    const { numero, popup } = doEndereco; doEndereco = null; if (!ligado) return;
    if (!tarefa(numero)) { recado = tx`Não achei a tarefa ${numero} nesta conversa.`; pintarPedido(); }
    else if (popup) abrirTarefa(numero, $('pedido')); else ligar(numero);
  }
  function soltar({ foco = false } = {}) { if (!ligadas.delete(d.conversa())) return; pintarLigada(); d.aoLigar(); if (foco) d.focar(); }
  function pintarLigada() {
    const l = ligada(), form = $('chat-form'), ja = $('tarefa-ligada');
    if (!l) return ja?.remove();
    if (ja?.dataset.ass === `${l.numero}${l.titulo}`) return;
    const x = el('button', 'ch-x', icone('x')); x.type = 'button'; x.setAttribute('aria-label', tx('Soltar a tarefa')); x.title = tx('Soltar a tarefa'); x.addEventListener('click', () => soltar({ foco: true }));
    const n = el('div', 'ch-liga', el('span', '', l.titulo), x); n.id = 'tarefa-ligada'; n.dataset.ass = `${l.numero}${l.titulo}`;
    if (ja) ja.replaceWith(n); else form.prepend(n);
  }
  // The speech they sent tied: the task name above the bubble.
  function marcarFala(div, numero) {
    if (!Number.isSafeInteger(numero)) return;
    div.dataset.tarefa = String(numero); div.classList.add('com-tarefa');
    div.querySelector(':scope > .ch-de')?.remove();
    const t = tarefa(numero); if (t) div.prepend(el('span', 'ch-de', t.titulo));
  }
  function marcarFalas() { for (const f of $('conversa').querySelectorAll(':scope > .cv-msg[data-tarefa]')) if (!f.querySelector(':scope > .ch-de')) marcarFala(f, Number(f.dataset.tarefa)); }

  // ---------- the page ----------

  function pintarQuantos(n) {
    const b = $('tarefas-quadro'); if (!b) return;
    const ja = b.querySelector('em'); if ((ja?.textContent ?? '') === (n ? String(n) : '')) return;
    ja?.remove(); if (n) { const e = el('em', '', String(n)); e.setAttribute('aria-label', tx('esperando você')); b.append(e); }
  }
  /** Connects or disconnects in the open conversation: a card's keeps its screen. Off, the page is the usual. */
  function modo(sim) {
    if (sim === ligado) return;
    ligado = sim; $('painel-chat').classList.toggle('com-tarefas', sim);
    clearInterval(relogio); relogio = null;
    if (!sim) { limpar(); cuidado.no.remove(); if (nameSpot.isConnected) nameSpot.replaceWith($('chat-titulo')); for (const id of ['tarefas-rosto', 'tarefas-quadro']) $(id)?.remove(); $('chat-titulo').textContent = tx('Conversa'); return pintarLigada(); }
    const ficha = d.agente(), h1 = $('chat-titulo');
    // Both may already be on the page, from the stored copy (conversation-early.js).
    const r = deHtml(avatarHtml(ficha, 36, 'deco')), a = el('a', 'ch-quadro', tx('Quadro')); a.id = 'tarefas-quadro'; a.href = `/quadro?agente=${encodeURIComponent(ficha.id)}`;
    r.id = 'tarefas-rosto'; $('tarefas-rosto')?.remove(); h1.before(r); ajustarAvatares(r.parentNode);
    $('tarefas-quadro')?.remove(); $('tamanho').before(a);
    h1.before(nameSpot); nameSpot.append(h1, cuidado.no);
    h1.textContent = ficha.nome; pintarExemplos();
    relogio = setInterval(tique, 1000);
  }
  function pintarExemplos() {
    document.querySelector('.cv-sugestoes').replaceChildren(...EXEMPLOS.map(([ic, frase]) => { const b = el('button', '', icone(ic), el('span', '', frase)); b.type = 'button'; b.dataset.texto = frase; return b; }));
  }
  function limpar() {
    for (const x of marcos.values()) x.no.remove();
    for (const g of document.querySelectorAll('#conversa > .ch-criadas')) g.remove();
    desarmar(); marcos.clear(); apps.limpar(); cuidado.limpar(); dados = vazio(); recado = assAnda = ''; vez++; noTurno = false;
    for (const x of pontas) { x.no.replaceChildren(); acertarHora(x); }
  }
  document.addEventListener('tarefa-falar', (e) => { if (ligado) ligar(e.detail.numero, e.detail.titulo); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { apps.saiu(); requests.flush(); } else if (ligado && dados.id) ler(); });
  // Leaving the page is not undoing: what is held goes now, and what the page did not see end waits for the next opening (requests.resume).
  addEventListener('pagehide', () => requests.flush({ closing: true })); addEventListener('pageshow', () => requests.returned());

  return {
    modo, receber, ler, encaixar, ligar, soltar, ligada, marcarFala, pintarQuantos, pintarExemplos,
    ligado: () => ligado === true,
    /** What the next opening paints before the network (conversation-early.js), or null with the chat off. */
    guardar: () => (ligado ? { rosto: $('tarefas-rosto').querySelector('img').getAttribute('src'), nome: d.agente().nome, quadro: tx('Quadro'), exemplos: EXEMPLOS.map(([ic, frase]) => [TRACOS[ic], frase]) } : null),
    /** Changed conversation: what belonged to the other leaves. The tied task stays with its conversation. */
    trocar() { limpar(); pintarLigada(); },
    /** The popup the notice asked for (?popup=N). Closed, focus returns to the field. */
    abrirPopup(id, numero) { if (ligado) this.abrirCom(id, numero, true); },
    abrirCom(id, numero, popup = false) { if (Number.isSafeInteger(numero) && numero > 0) { doEndereco = { id, numero, popup }; ligarDoEndereco(); } },
    /** The field hint, or '' without a tied task and with a started conversation. */
    dica(vazia) { const l = ligada(); return l ? dicaDaLigada(tarefa(l.numero)) : ligado && vazia ? tx('Novo pedido: o que você quer que eu faça?') : ''; },
  };
}
