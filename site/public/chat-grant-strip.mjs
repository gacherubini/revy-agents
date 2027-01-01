// The strip under the chat top bar while the agent looks after tasks the owner handed it (ops/pipeline/grant.mjs): a live dot, which tasks,
// a short status and Stop, always there. Tapping opens the list: number, title, PR, and where each one is. It comes with the chat's read
// (GET /api/esteira/conversa, `cuidando`); Stop is POST /api/esteira/chat/cuidando/parar. Titles go in by textContent.
import { locale, tx } from './language.mjs';
import { listaEmTexto } from './numbers.mjs';
import { nomesDosPapeis, papeisDaTarefa } from './task-shape.mjs';

const prNumero = (url) => /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\/?$/.exec(String(url ?? ''))?.[1] ?? null;
// Every situation of acaoDe (ops/pipeline/chat-conversation.mjs), with its dot. `warn`: only the owner can move it. Plan, question and ready PR are the agent's to handle.
const ACAO = {
  aprovar: () => [tx('Plano para aprovar')], responder: () => [tx('Dúvida da equipe')], pr: () => [tx('PR pronta')],
  comentario: () => [tx('Comentário na PR'), 'warn'], decidir: () => [tx('Esperando você'), 'warn'],
  retomar: (a) => (a.parado ? [tx('Pausada')] : [tx('Travou'), 'warn']), conferir: () => [tx('No ar, falta você conferir'), 'ok'],
};

function ondeEsta(x, t, retida) {
  if (x.estado === 'feito') return { estado: tx('Pronta'), ponto: 'ok' };
  if (x.estado === 'cancelado') return { estado: tx('Cancelada'), ponto: '' };
  if (t?.indoParaMain) return { estado: tx('Indo para a main'), ponto: 'vai' };
  // The grant keeps the mark of a task the agent stopped on: it only counts while the owner has not taken the task on from there.
  if (retida && t?.acao?.tipo !== 'conferir') return { estado: tx('Esperando você'), ponto: 'warn' };
  if (!t) return { estado: '', ponto: '' };
  if (ACAO[t.acao?.tipo]) { const [estado, ponto = ''] = ACAO[t.acao.tipo](t.acao); return { estado, ponto }; }
  const ids = papeisDaTarefa(t);
  return { estado: ids.length ? nomesDosPapeis(ids) : tx('Na fila'), ponto: '' };
}

/** What the strip shows, or null without a grant. `tarefas`: the chat's read, for where each task is. */
export function faixaDoCuidado(cuidando, tarefas = []) {
  if (!cuidando?.tarefas?.length) return null;
  const porNumero = new Map(tarefas.map((t) => [t.numero, t])), retidas = cuidando.retidas ?? {};
  const itens = cuidando.tarefas.map((x) => {
    const t = porNumero.get(x.numero), pr = prNumero(t?.pr ?? t?.acao?.pr);
    return { numero: x.numero, titulo: x.titulo ?? t?.titulo ?? '', detalhe: pr ? tx`PR #${pr}` : '', ...ondeEsta(x, t, Boolean(retidas[x.numero])) };
  });
  const n = itens.length, esperam = itens.filter((x) => x.ponto === 'warn').length;
  return {
    titulo: tx`Cuidando de ${listaEmTexto(itens.map((x) => `#${x.numero}`))}`,
    curto: n === 1 ? tx('Cuidando de 1 tarefa') : tx`Cuidando de ${n} tarefas`,
    espera: Boolean(cuidando.pausa) || esperam > 0,
    sub: cuidando.pausa ? tx('pausado no limite de gasto') : esperam === 1 ? tx('1 espera você') : esperam ? tx`${esperam} esperam você` : tx('até entrarem na main e serem testadas'),
    itens,
  };
}

const el = (tag, classe, ...filhos) => { const n = document.createElement(tag); if (classe) n.className = classe; n.append(...filhos.filter((f) => f != null && f !== '')); return n; };
const svg = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstElementChild; };
const SETA = '<svg class="cg-seta" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
const QUADRADO = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" rx="2"/></svg>';
const hora = (iso) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

/**
 * The strip, placed by the caller under the top bar. `pedir(url, dados)` posts; `conversa()` is the open chat; `aoParar()` rereads.
 * pintar(cuidando, tarefas) draws it again only when what it shows changed; with nothing to look after it hides.
 */
export function criarFaixaDoCuidado({ pedir, conversa, aoParar }) {
  const no = el('section', 'cg-faixa'); no.id = 'cuidando'; no.hidden = true; no.setAttribute('aria-label', tx('O agente está cuidando'));
  let aberta = globalThis.matchMedia?.('(min-width: 761px)').matches ?? true, parando = false, falha = false, ass = '', ultimo = null;

  async function parar() {
    if (parando) return;
    parando = true; falha = false; desenhar(true);
    try { await pedir('/api/esteira/chat/cuidando/parar', { conversa: conversa() }); ultimo = null; }
    catch { falha = true; }
    parando = false; desenhar(true);
    if (!falha) aoParar?.();
  }
  function desenhar(forcar = false) {
    const f = ultimo, a = JSON.stringify([f, aberta, parando, falha]);
    if (!forcar && a === ass) return;
    ass = a;
    if (!f) { no.replaceChildren(); no.hidden = true; return; }
    no.hidden = false;
    const foco = no.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    const abre = el('button', 'cg-abre', el('span', `cg-vivo${f.espera ? ' espera' : ''}`),
      el('span', 'cg-txt', el('b', 'cg-longo', f.titulo), el('b', 'cg-curto', f.curto), el('span', `cg-sub${f.espera ? ' warn' : ''}`, f.sub)), svg(SETA));
    abre.type = 'button'; abre.dataset.k = 'abre'; abre.setAttribute('aria-expanded', String(aberta)); abre.setAttribute('aria-controls', 'cuidando-lista');
    abre.addEventListener('click', () => { aberta = !aberta; desenhar(); });
    const stop = el('button', 'cg-parar', ...(parando ? [tx('Parando…')] : [svg(QUADRADO), tx('Parar')]));
    stop.type = 'button'; stop.dataset.k = 'parar'; stop.disabled = parando; stop.addEventListener('click', parar);
    const lista = el('div', 'cg-lista', el('ol', '', ...f.itens.map((x) => el('li', '', el('span', 'cg-num', `#${x.numero}`),
      el('span', 'cg-tt', el('b', '', x.titulo), x.detalhe ? el('span', '', x.detalhe) : null),
      el('span', `cg-estado${x.ponto === 'warn' ? ' warn' : ''}`, el('span', `cg-ponto ${x.ponto}`.trim()), x.estado)))),
    el('div', 'cg-rodape', el('span', '', tx`Você entregou às ${hora(f.desde)}, nesta conversa. Uma por vez na main.`), el('span', '', tx('Liberar para o público continua com você.'))));
    lista.id = 'cuidando-lista'; lista.hidden = !aberta;
    const erro = falha ? el('p', 'cg-falha', el('span', 'cg-ponto er'), tx('Não deu para parar: o painel não respondeu. Tente de novo ou escreva “para” no chat.')) : null;
    if (erro) erro.setAttribute('role', 'alert');
    no.classList.toggle('aberta', aberta);
    no.replaceChildren(...[el('div', 'cg-in', abre, stop), erro, lista].filter(Boolean));
    if (foco) no.querySelector(`[data-k="${foco}"]`)?.focus({ preventScroll: true });
  }
  return {
    no,
    /** `cuidando` from the chat's read (null without a grant), `tarefas` from the same read. */
    pintar(cuidando, tarefas) {
      const f = faixaDoCuidado(cuidando, tarefas);
      // While Stop is on its way, a read from before it does not bring the strip back.
      if (!parando) ultimo = f && { ...f, desde: cuidando.concedidaEm };
      desenhar();
    },
    limpar() { ultimo = null; falha = false; desenhar(true); },
  };
}
