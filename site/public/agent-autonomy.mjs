// "Acts on its own" in Settings (ops/approval/autonomy.mjs): the switch, the "Are you sure?" with password and the "Always allow" list.
// Writes at once; the page's Save does not touch this. On, the screen warns without shouting: only the icon, line and switch take the color.
import { locale, tx, txDado, txHtml } from './language.mjs';
import { escapar } from './characters.mjs';
import { enviar, pegar } from './agent-api.mjs';
import { campoDeSenha, comEntradaNova } from './create-password.mjs';
import { mostrarAviso } from './toast.mjs';
import { criarJanela, ICONE } from './agent-dialogs.mjs';
import { partesDaFrase, servicoDaAcao } from './agent-parts.mjs';

// The rehearsal (ops/approval/rehearsal.mjs): what last week's requests would have done with the switch on. It is shown while the switch is
// off, inside its card, and again in the "Are you sure?".
const ENOUGH = 5;
const day = (ms) => new Date(ms).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
export function rehearsalText({ total, alone, unanswered = 0, refused }) {
  if (total < ENOUGH) return { title: tx('Ainda é cedo para dizer'), line: tx`Pedidos na última semana: ${total}. Com ${ENOUGH}, você vê aqui quantos teriam saído sozinhos.` };
  const week = [tx('Na última semana.'), alone > 0 && (refused.length ? tx`Você recusou ${refused.length}.` : tx('Você não recusou nenhum.'))];
  return {
    title: alone === 1 ? tx`1 de ${total} teria saído sozinho` : tx`${alone} de ${total} teriam saído sozinhos`,
    line: week.filter(Boolean).join(' '), whole: [...week, unanswered > 0 && tx`Sem resposta: ${unanswered}.`].filter(Boolean).join(' '),
  };
}
// The four ends a request had, in the order of the bar. Together they are the week.
const ends = ({ total, alone, unanswered = 0, refused }) => [
  ['said-yes', tx('Você aceitou'), alone - unanswered - refused.length], ['no-answer', tx('Você não respondeu'), unanswered],
  ['said-no', tx('Você recusou'), refused.length], ['asks', tx('Perguntaria mesmo assim'), total - alone],
];
const bar = (data) => `<div class="cf-bar" aria-hidden="true">${ends(data).filter(([, , n]) => n > 0).map(([end, , n]) => `<i class="${end}" data-n="${n}"></i>`).join('')}</div>`;
// The page takes no inline style: the widths go in by code.
const fill = (place) => { for (const i of place.querySelectorAll('.cf-bar i')) i.style.flexGrow = i.dataset.n; };

// The "Are you sure?" with the danger warning and the dashboard password: the same in the agent's Settings and in Preferences.
// `perguntar(agente, confirmar)`: `confirmar(senha)` writes; its error shows in the window itself.
let janelaUnica = null;
export function janelaDeCerteza() {
  if (janelaUnica) return janelaUnica;
  let confirmar = null;
  const certeza = criarJanela({ id: 'dlg-certeza', classe: 'certeza', titulo: tx('Tem certeza?'), aoFechar: () => campo.limpar() });
  certeza.el.setAttribute('aria-describedby', 'dlg-certeza-p dlg-certeza-week');
  certeza.titulo.insertAdjacentHTML('beforebegin', ICONE.alerta);
  certeza.meio.innerHTML = txHtml`<div id="dlg-certeza-p"></div><div id="dlg-certeza-week" hidden></div><form id="f-certeza"><label class="cf-rot" for="cf-senha">Sua senha do painel</label><input type="password" id="cf-senha" autocomplete="current-password" required><p class="cf-erro" role="alert" hidden></p></form>`;
  certeza.pe.innerHTML = txHtml`<button type="submit" form="f-certeza" class="cf-bt risco" data-sim>Deixar agir sozinho</button><button type="button" class="cf-bt cheio" data-nao data-fechar>Cancelar</button>`;
  certeza.pe.hidden = false;
  const senha = certeza.meio.querySelector('input'), erro = certeza.meio.querySelector('.cf-erro'), sim = certeza.pe.querySelector('[data-sim]'), nao = certeza.pe.querySelector('[data-nao]');
  const campo = campoDeSenha(senha);
  const travar = (t) => { sim.disabled = nao.disabled = senha.readOnly = t; certeza.el.toggleAttribute('data-travado', t); };

  const week = certeza.meio.querySelector('#dlg-certeza-week');

  function perguntar({ nome, terminal, rehearsal }, aoConfirmar) {
    confirmar = aoConfirmar;
    // What it would have done last week is read where the decision is made. Too few requests say nothing.
    week.hidden = !rehearsal || rehearsal.total < ENOUGH;
    if (!week.hidden) { const { title, whole } = rehearsalText(rehearsal); week.innerHTML = `<b>${escapar(title)}</b>${bar(rehearsal)}<small>${escapar(whole)}</small>`; fill(week); }
    certeza.meio.querySelector('#dlg-certeza-p').innerHTML = `<p>${escapar(tx`${nome} vai mandar mensagens, publicar e mexer nas suas contas sem perguntar. Um e-mail ou site mal-intencionado pode enganar ele. Só pergunta antes de gastar dinheiro, apagar de vez ou mudar senha e acesso.`)}</p>${terminal ? txHtml`<p class="cf-terminal">Este agente tem terminal. Pelo terminal ele pode tudo na máquina onde o Revy Agents roda, sem exceção e sem perguntar: gastar, apagar, trocar senhas e mudar esta própria escolha.</p>` : ''}`;
    travar(false); erro.hidden = true;
    certeza.abrir(nao);
    // Without a password on the installation, it is born here. Until known, the button waits.
    sim.disabled = true;
    pegar('/api/perfil').then((p) => campo.pintar(p.semSenha), () => {}).finally(() => { sim.disabled = false; });
  }
  certeza.meio.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (sim.disabled) return;
    if (campo.falta()) { erro.textContent = campo.falta(); erro.hidden = false; return; }
    travar(true); erro.hidden = true;
    try { await comEntradaNova(() => confirmar(senha.value)); campo.limpar(); certeza.fechar(); } catch (e) { erro.textContent = e.message; erro.hidden = false; senha.select(); }
    travar(false);
  });
  janelaUnica = { perguntar, ocupada: () => certeza.el.hasAttribute('data-travado') };
  return janelaUnica;
}

// `atual()` returns the agent as the page has it now; `marca(toolkit)` draws the service tablet. Returns { chave, sempre }: the
// two blocks, for the caller to place, and `receber`, for the data the network brings later.
export function montarSozinho({ atual, csrf, marca, aoMudar = () => {} }) {
  let ligado, sempre;
  const caixa = document.createElement('div'); caixa.className = 'cf-perigo'; caixa.id = 'sozinho';
  caixa.innerHTML = txHtml`${ICONE.alerta}<b id="r-soz">Age sozinho</b><button type="button" class="cf-chave" role="switch" data-sozinho aria-checked="false" aria-labelledby="r-soz" aria-describedby="r-soz2"></button><small id="r-soz2"></small><button type="button" class="cf-week" id="rehearsal"></button>`;
  const lista = document.createElement('button'); lista.type = 'button'; lista.className = 'cf-lin'; lista.id = 'sempre';
  const chave = caixa.querySelector('[data-sozinho]'), rehearsal = caixa.querySelector('#rehearsal');

  const janelaDoSim = janelaDeCerteza(), jSempre = criarJanela({ id: 'dlg-sempre', titulo: tx('Sempre deixar, do chat') }), rehearsalDialog = criarJanela({ id: 'dlg-rehearsal', titulo: tx('E se agisse sozinho?') });
  function paintRehearsal() {
    const data = atual().rehearsal; rehearsal.hidden = ligado || !data;
    if (!data) return;
    const { title, line } = rehearsalText(data);
    rehearsal.innerHTML = `<span><b>${escapar(title)}</b><span>${escapar(line)}</span></span>${ICONE.seta}`;
    if (data.total < ENOUGH) { rehearsalDialog.meio.innerHTML = `<p class="cf-nota">${escapar(line)}</p>`; return; }
    const said = data.refused.map((r) => { const action = txDado(r.action); return `<li class="cf-item"><span class="cf-txt"><b>${escapar(action.charAt(0).toUpperCase() + action.slice(1))}</b><small>${escapar([r.where, day(r.when)].filter(Boolean).join(' · '))}</small></span></li>`; });
    rehearsalDialog.meio.innerHTML = `<p class="cf-big"><b>${data.alone}</b> <span>${escapar(tx`de ${data.total}`)}</span></p><p class="cf-big-of">${data.alone === 1 ? tx('pedido da última semana teria saído sem perguntar') : tx('pedidos da última semana teriam saído sem perguntar')}</p>${bar(data)}`
      + `<ul class="cf-ends">${ends(data).filter(([end, , n]) => n > 0 || end === 'said-no').map(([end, name, n]) => `<li><i class="${end}"></i><span>${name}</span><b>${n}</b></li>`).join('')}</ul>`
      + (said.length ? `<h3 class="cf-rot">${tx('Teriam saído, e você recusou')}</h3><ul>${said.join('')}</ul>` : '') + `<p class="cf-nota">${tx('Mostra só a semana passada. Não garante a próxima.')}</p>`;
    fill(rehearsalDialog.meio);
  }
  function pintar() {
    caixa.classList.toggle('on', ligado);
    chave.setAttribute('aria-checked', String(ligado));
    caixa.querySelector('#r-soz2').textContent = ligado ? tx('Ligado: envia e publica sem perguntar a você.') : tx('Só pergunta antes de gastar dinheiro, apagar de vez ou mudar senha e acesso. É perigoso: ligue só em agente em que você confia.');
    const marcas = [...new Set(sempre.map((a) => servicoDaAcao(a.acao)))];
    lista.innerHTML = txHtml`<span>Sempre deixar, do chat</span>${sempre.length ? `<i class="cf-logos">${marcas.slice(0, 3).map(marca).join('')}${marcas.length > 3 ? `<b>+${marcas.length - 3}</b>` : ''}</i>` : txHtml('<small>Nenhuma</small>')}${ICONE.seta}`;
    lista.setAttribute('aria-label', sempre.length ? tx`Sempre deixar, do chat: ${sempre.length}` : tx('Sempre deixar, do chat: nenhuma'));
    jSempre.meio.innerHTML = sempre.length
      ? `<ul>${sempre.map((a) => { const { acao, conta } = partesDaFrase(a.frase), frase = txDado(acao); return `<li class="cf-item">${marca(servicoDaAcao(a.acao))}<span class="cf-txt"><b>${escapar(frase.charAt(0).toUpperCase() + frase.slice(1))}</b>${conta ? `<small>${escapar(conta)}</small>` : ''}</span><button type="button" class="cf-bt" data-tirar="${escapar(a.acao)}" aria-label="${escapar(tx`Voltar a perguntar: ${conta ? `${frase}, ${conta}` : frase}`)}">${tx('Voltar a perguntar')}</button></li>`; }).join('')}</ul>`
      : txHtml('<p class="cf-nota">Nada aqui. Quando você escolher “Sempre deixar” no chat, a ação aparece nesta lista.</p>');
    paintRehearsal();
  }
  const receber = (a) => { if (janelaDoSim.ocupada() || chave.disabled) return; ligado = a.autonomia === 'sozinho'; sempre = [...(a.sempre ?? [])]; pintar(); };
  // The page's agent follows along: it redraws with it when the network brings new data.
  async function gravar(corpo) {
    const r = await enviar('/api/agentes/autonomia', csrf, { id: atual().id, ...corpo });
    ligado = r.autonomia === 'sozinho';
    if (corpo.tirar) sempre = sempre.filter((a) => a.acao !== corpo.tirar);
    Object.assign(atual(), { autonomia: r.autonomia, sempre });
    pintar(); aoMudar(ligado);
  }
  chave.addEventListener('click', async () => {
    if (!ligado) { janelaDoSim.perguntar(atual(), (senha) => gravar({ autonomia: 'sozinho', senha })); return; }
    chave.disabled = true;
    try { await gravar({ autonomia: 'pergunta' }); mostrarAviso(tx('Salvo')); } catch (e) { mostrarAviso(e.message, { ms: 8000 }); }
    chave.disabled = false; chave.focus();
  });
  lista.addEventListener('click', () => jSempre.abrir());
  rehearsal.addEventListener('click', () => rehearsalDialog.abrir());
  jSempre.meio.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-tirar]'); if (!b) return;
    b.disabled = true;
    try { await gravar({ tirar: b.dataset.tirar }); mostrarAviso(tx('Salvo')); (jSempre.meio.querySelector('[data-tirar]') ?? jSempre.el.querySelector('[data-fechar]')).focus(); } catch (x) { mostrarAviso(x.message, { ms: 8000 }); b.disabled = false; }
  });
  receber(atual());
  return { chave: caixa, sempre: lista, receber };
}
