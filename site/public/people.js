// People screen: who uses it on top, with "Add person" beside; below, the tabs Agents (who the person sees), Access (role, permissions,
// apps and systems) and Activity (what they did and what they confirmed alone).
// The draft stays in the tab until Save; switching person with a pending change asks to save or discard.
import { listNames, tx } from './language.mjs';
import { lerJson } from './reply.mjs';
import { marcaFonte } from '/galaxy.mjs';
import { porEmail, miolo, linhaDoApp, separarConexoes, pastilha, nomeDoApp } from '/accounts-list.mjs';
import { chaveDaConta } from '/app-accounts.mjs';
import { PERSONAGENS } from '/characters.mjs';
import { mostrarAviso } from '/toast.mjs';
import { esperarTela } from '/waiting.mjs';
import { createPersonSystems } from '/person-systems.mjs';
import { createActivity, dayLabel, dayOf, hourOf } from './person-activity.mjs';
const $ = id => document.getElementById(id);
let internet = {}; // { address }: does the dashboard have an address on the internet
let conexoes = { itens: [], soApps: [] }; // the office connections (GET /api/estado, owner only), the same as the Connections screen
let csrf = null, dados = null, sel = null, rascunho = null, original = '', salvando = false;

function el(tag, classe, texto) { const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }
async function resposta(r) {
  if (r.status === 401) { location.href = '/entrar'; throw new Error(tx('Entre novamente.')); }
  const d = await lerJson(r);
  if (!r.ok) throw Object.assign(new Error(d.erro || tx('Não foi possível concluir. Tente de novo.')), { status: r.status });
  return d;
}
const buscar = rota => fetch(rota, { cache: 'no-store' }).then(resposta);
const pedir = (rota, corpo) => fetch(rota, { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(corpo) }).then(resposta);
function aviso(id, texto) { $(id).textContent = texto ?? ''; $(id).hidden = !texto; }

const pessoa = id => dados.pessoas.find(p => p.id === id);
// For a collaborator the team accounts also go (only if the server managed to read them; else stay as they are) and "act without approval".
const doRascunho = p => ({
  papel: p.papel, desenvolvedor: p.desenvolvedor, liberado: p.liberado.map(({ tool, modo, ate }) => ({ tool, modo, ate: ate ?? '' })),
  ...(p.papel !== 'dono' && { agirSemAprovacao: p.agirSemAprovacao === true, ...(Array.isArray(p.contas) && { contas: [...p.contas].sort() }) }),
});
const sujo = () => rascunho && JSON.stringify(rascunho) !== original;

// ---- marcas ----
const APELIDO = { gmail: 'email', googledrive: 'drive', telegram: 'telegram', notion: 'notion' };
function chip(marca, slug, nome) {
  const c = el('span', 'brand-chip'); c.setAttribute('aria-hidden', 'true');
  if (marca) { const i = el('img'); i.src = marca; i.alt = ''; c.append(i); return c; }
  const m = marcaFonte(APELIDO[slug] ?? slug);
  if (m) { if (m.clara) c.classList.add('light'); const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', m.vb); s.innerHTML = m.miolo; c.append(s); }
  else c.textContent = [...nome][0].toUpperCase();
  return c;
}
const personagemDe = p => (PERSONAGENS.includes(p) ? p : 'revy');
// The person: the photo (or initial) in the tone of the character they chose on My profile.
function avatar(p, classe) {
  const a = el('span', `av tom-${personagemDe(p.companheiro)}${classe ? ' ' + classe : ''}`); a.setAttribute('aria-hidden', 'true');
  if (p.foto) { const i = el('img'); i.src = `/api/perfil/foto?pessoa=${encodeURIComponent(p.id)}`; i.alt = ''; a.append(i); }
  else a.textContent = [...(p.nome || p.id)][0].toUpperCase();
  return a;
}
// An agent's face, in its color. An `agente` no longer existing (deleted) stays without a face.
function rosto(id, classe) {
  const a = (dados.todos ?? []).find(x => x.id === id);
  if (!a) return null;
  const s = el('span', `rosto tom-${personagemDe(a.personagem)}${classe ? ' ' + classe : ''}`), i = el('img');
  i.src = `/characters/${personagemDe(a.personagem)}-face.png`; i.alt = ''; s.append(i); s.title = a.nome;
  return s;
}

// ---- the people on top ----
function quantos(p) {
  if (p.agentes === 'todos') return tx('todos os agentes');
  return p.agentes.length ? tx`${p.agentes.length + 1} agentes` : tx('só a Revy');
}
function elenco() {
  const ul = $('elenco');
  if (!dados.pessoas.length) { ul.replaceChildren(el('li', 'vazio', tx('Ninguém cadastrado ainda.'))); return; }
  ul.replaceChildren(...dados.pessoas.map(p => {
    const li = el('li'), b = el('button'); b.type = 'button';
    if (p.id === sel) b.setAttribute('aria-current', 'true');
    const vencidas = p.liberado.filter(l => !l.vigente).length, texto = el('span', 'quem');
    const resumo = el('span', 'resumo', p.papel === 'dono' ? tx('Dono') : `${tx('Colaborador')}, ${quantos(p)}`);
    if (vencidas) resumo.append(el('span', 'alerta', vencidas === 1 ? tx(' · 1 acesso venceu') : tx` · ${vencidas} acessos venceram`));
    texto.append(el('b', null, p.nome), resumo);
    b.append(avatar(p), texto);
    b.addEventListener('click', () => escolher(p.id, true));
    li.append(b);
    return li;
  }));
}

// ---- as abas ----
const ABAS = ['agentes', 'acesso', 'atividade'];
let aba = ABAS.includes(new URLSearchParams(location.search).get('aba')) ? new URLSearchParams(location.search).get('aba') : 'agentes';
const endereco = () => history.replaceState(null, '', `/pessoas?pessoa=${encodeURIComponent(sel)}${aba === 'agentes' ? '' : '&aba=' + aba}`);
function mostrarAba(nova, foco) {
  aba = nova;
  for (const b of document.querySelectorAll('[data-aba]')) {
    const on = b.dataset.aba === aba;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    $('painel-' + b.dataset.aba).hidden = !on;
    if (on && foco) b.focus();
  }
  $('aba-lado').hidden = aba !== 'agentes';
  if (sel) endereco();
}

// ---- ficha ----
function escolher(id, foco) {
  if (id === sel) return;
  if (sujo()) { $('salvar-nota').textContent = tx`Salve ou descarte as mudanças de ${pessoa(sel).nome} antes de abrir outra pessoa.`; $('salvar').focus(); return; }
  sel = id;
  rascunho = doRascunho(pessoa(id)); original = JSON.stringify(rascunho);
  endereco();
  elenco(); ficha(); activity.open(sel); carregarSozinha();
  if (foco) $('ficha').focus();
}
function ficha() {
  const p = pessoa(sel);
  $('ficha').hidden = false;
  $('ficha-nome').textContent = p.nome;
  const lig = (sim, texto) => el('span', sim ? 'sim' : '', texto);
  // `whatsapp` only comes when the channel is active: without the switch, the sheet is today's.
  $('ficha-ligacoes').replaceChildren(lig(p.telegram, p.telegram ? tx('Telegram ligado') : tx('Sem Telegram')), ...('whatsapp' in p ? [lig(p.whatsapp, p.whatsapp ? tx('WhatsApp ligado') : tx('Sem WhatsApp'))] : []));
  $('record-phone').textContent = p.phoneEnd ? tx`Celular terminado em ${p.phoneEnd}` : tx('Sem celular salvo');
  $('remove-open').hidden = p.papel === 'dono'; // the saved role, not the draft's
  teamSystems.show({ person: p, ...internet });
  telegram(p);
  timesheet(p);
  for (const b of document.querySelectorAll('[data-papel]')) b.setAttribute('aria-checked', String(b.dataset.papel === rascunho.papel));
  // One owner per installation: with another owner in the registry, "Owner" does not even appear.
  // Without the Owner option only one remains: the radio group gives way to a text line.
  const outroDono = dados.pessoas.some(x => x.papel === 'dono' && x.id !== p.id);
  document.querySelector('[data-papel=dono]').hidden = outroDono;
  document.querySelector('.papeis').hidden = outroDono && rascunho.papel !== 'dono';
  $('papel-texto').hidden = !document.querySelector('.papeis').hidden;
  $('papel-desc').textContent = rascunho.papel === 'dono' ? tx('Vê tudo e aprova') : tx('Usa o que você liberar');
  // Approve automation (level 3) is an owner mark; a collaborator does not even see the switch. "Act without approval" is only the collaborator's.
  $('chave-dev').hidden = rascunho.papel !== 'dono';
  $('desenvolvedor').checked = rascunho.desenvolvedor;
  $('chave-agir').hidden = rascunho.papel === 'dono';
  $('agir-sem-aprovacao').checked = rascunho.agirSemAprovacao === true;
  apps();
  agentes(p);
  barra();
}

// The systems the team uses, each person with their own login. A reread only brings the logins: the draft of the sheet stays.
async function refreshSystems() {
  const read = await buscar('/api/pessoas');
  dados.pessoas = dados.pessoas.map(p => { const now = read.pessoas.find(x => x.id === p.id); return now ? { ...p, sistemas: now.sistemas, recebeLink: now.recebeLink } : p; });
  if (sel) teamSystems.show({ person: pessoa(sel), ...internet });
  return read;
}
const teamSystems = createPersonSystems({ api: pedir, refresh: refreshSystems });
$('sistemas-pessoa').replaceWith(teamSystems.element);

// Telegram id (piece 4): only with the module on and for who is not the bot owner. The id never comes from the server: the field is born empty.
let telegramOcupado = false;
function telegram(p) {
  $('ficha-telegram')?.remove();
  if (!dados.telegramMultipessoa || !p.telegramEditavel) return;
  const bloco = el('section', 'extra'); bloco.id = 'ficha-telegram'; bloco.setAttribute('aria-labelledby', 'telegram-titulo');
  const titulo = el('h4', null, tx('Telegram')); titulo.id = 'telegram-titulo';
  const rotulo = el('label', null, tx('ID do Telegram')); rotulo.htmlFor = 'telegram-id';
  const campo = el('input'); campo.id = 'telegram-id'; campo.setAttribute('inputmode', 'numeric'); campo.autocomplete = 'off'; campo.setAttribute('aria-describedby', 'telegram-dica');
  const ligar = el('button', 'primary-button', p.telegram ? tx('Trocar') : tx('Ligar')); ligar.id = 'telegram-ligar'; ligar.type = 'button';
  const linha = el('div', 'telegram-linha'); linha.append(campo, ligar);
  if (p.telegram) { const tirar = el('button', 'text-button', tx('Tirar')); tirar.id = 'telegram-tirar'; tirar.type = 'button'; tirar.addEventListener('click', () => gravarTelegram(p.id, null, tx('Telegram tirado.'))); linha.append(tirar); }
  const dica = el('p', 'dica', tx('Número da conta no Telegram, não o @usuário nem o telefone. O bot só responde a quem está cadastrado aqui.')); dica.id = 'telegram-dica';
  const nota = el('p', 'msg', ''); nota.id = 'telegram-nota'; nota.setAttribute('aria-live', 'polite');
  ligar.addEventListener('click', () => gravarTelegram(p.id, campo.value.trim(), tx('Telegram ligado.')));
  campo.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ligar.click(); } });
  bloco.append(titulo, rotulo, linha, dica, nota);
  $('extras').prepend(bloco);
}
async function gravarTelegram(id, valor, ok) {
  if (telegramOcupado) return;
  const nota = $('telegram-nota'); nota.classList.remove('erro');
  telegramOcupado = true; nota.textContent = tx('Salvando…');
  try {
    const d = await pedir('/api/pessoas/telegram', { pessoa: id, id: valor });
    dados.pessoas = dados.pessoas.map(x => (x.id === id ? d.pessoa : x));
    telegramOcupado = false;
    if (sel === id) { elenco(); ficha(); }
    mostrarAviso(ok);
  } catch (e) { telegramOcupado = false; if ($('telegram-nota')) { $('telegram-nota').classList.add('erro'); $('telegram-nota').textContent = e.message; } }
}

// Person's timesheet (delivery 8): login (email) and token. The token never returns from the server: the field is born empty and, with
// login saved, shows "Token saved"; an empty field on save keeps the stored token. Without TS_MCP_URL, the section does not appear.
let timesheetOcupado = false;
function timesheet(p) {
  const antigo = $('ficha-timesheet'), digitado = antigo?.dataset.pessoa === p.id ? { usuario: $('ts-usuario')?.value, token: $('ts-token')?.value } : {};
  antigo?.remove();
  // Timesheet is of one installation only: without TS_MCP_URL on the server the section does not even appear.
  if (!dados.timesheetDisponivel) return;
  const bloco = el('section', 'extra'); bloco.id = 'ficha-timesheet'; bloco.dataset.pessoa = p.id; bloco.setAttribute('aria-labelledby', 'timesheet-titulo');
  const titulo = el('h4', null, tx('Timesheet')); titulo.id = 'timesheet-titulo';
  bloco.append(titulo);
  const rUsuario = el('label', null, tx('Login (e-mail)')); rUsuario.htmlFor = 'ts-usuario';
  const usuario = el('input'); usuario.id = 'ts-usuario'; usuario.type = 'email'; usuario.autocomplete = 'off'; usuario.value = digitado.usuario || p.timesheet?.usuario || '';
  const rToken = el('label', null, tx('Token')); rToken.htmlFor = 'ts-token';
  const token = el('input'); token.id = 'ts-token'; token.type = 'password'; token.autocomplete = 'off'; token.placeholder = p.tokenSalvo ? tx('Token salvo') : ''; token.value = digitado.token ?? '';
  const gravar = el('button', 'primary-button', tx('Salvar login')); gravar.id = 'ts-salvar'; gravar.type = 'button';
  const linha = el('div', 'telegram-linha'); linha.append(token, gravar);
  if (p.timesheet) { const tirar = el('button', 'text-button', tx('Tirar')); tirar.id = 'ts-tirar'; tirar.type = 'button'; tirar.addEventListener('click', () => gravarTimesheet(p.id, { usuario: null }, tx('Login do timesheet tirado.'))); linha.append(tirar); }
  const nota = el('p', 'msg', ''); nota.id = 'ts-nota'; nota.setAttribute('aria-live', 'polite');
  gravar.addEventListener('click', () => gravarTimesheet(p.id, { usuario: usuario.value.trim(), ...(token.value.trim() && { token: token.value.trim() }) }, tx('Login do timesheet salvo.')));
  for (const c of [usuario, token]) c.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); gravar.click(); } });
  bloco.append(rUsuario, usuario, rToken, linha);
  if (p.papel !== 'dono' && p.timesheet) {
    const chave = el('label', 'chave'), caixa = el('input'); caixa.type = 'checkbox'; caixa.id = 'ts-acoes'; caixa.setAttribute('role', 'switch'); caixa.checked = p.timesheetAcoes;
    const texto = el('span'); texto.append(el('b', null, tx('Pode lançar e alterar horas')));
    chave.append(caixa, el('span', 'chave-trilho'), texto); chave.children[1].setAttribute('aria-hidden', 'true');
    caixa.addEventListener('change', () => gravarTimesheet(p.id, { usuario: p.timesheet.usuario, timesheetAcoes: caixa.checked }, caixa.checked ? tx('Pode lançar e alterar horas.') : tx('Só consulta horas.')));
    bloco.append(chave);
  }
  bloco.append(nota);
  $('extras').append(bloco);
}
async function gravarTimesheet(id, corpo, ok) {
  if (timesheetOcupado) return;
  const nota = $('ts-nota'); nota.classList.remove('erro');
  timesheetOcupado = true; nota.textContent = tx('Salvando…');
  try {
    const d = await pedir('/api/pessoas/timesheet', { pessoa: id, ...corpo });
    dados.pessoas = dados.pessoas.map(x => (x.id === id ? d.pessoa : x));
    timesheetOcupado = false;
    if (sel === id) { for (const c of ['ts-usuario', 'ts-token']) if ($(c)) $(c).value = ''; elenco(); ficha(); if (d.aviso) $('ts-nota').textContent = d.aviso; }
    if (!d.aviso) mostrarAviso(ok);
  } catch (e) { timesheetOcupado = false; if ($('ts-nota')) { $('ts-nota').classList.add('erro'); $('ts-nota').textContent = e.message; } }
}
// Who the person sees: a card in the agent's color, with its name and what it does, and the character
// standing on the edge; outside, dim. Revy is everyone's and the owner uses all, so these are not touched. Each tap writes at once, without going through the Save bar.
let agentesOcupado = false;
const MARCA = { sim: '<path d="m6 12.5 4 4 8-9"/>', nao: '<path d="M12 5v14M5 12h14"/>' };
const icone = (d, classe) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (classe) s.setAttribute('class', classe); s.innerHTML = d; return s; };
function chaveGeral(ligada, id) {
  const l = el('label', 'geral'), b = el('button', 'troca'); b.type = 'button'; b.id = id; b.dataset.chave = id;
  b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(ligada)); b.setAttribute('aria-label', tx('Todos os agentes, os novos também'));
  l.append(el('span', null, tx('Todos os agentes, os novos também')), b);
  return { l, b };
}
// `fixo`: not touched (everyone's Revy, the owner). Otherwise it is an on/off button.
function boneco(a, { ligado, fixo, legenda, aoTocar }) {
  const p = personagemDe(a.personagem), b = el(fixo ? 'div' : 'button', `boneco tom-${p}${ligado ? '' : ' fora'}`), img = el('img');
  img.src = `/characters/${p}.png`; img.alt = ''; img.width = img.height = 512;
  b.dataset.agente = a.id;
  if (!fixo) {
    b.type = 'button'; b.dataset.chave = a.id; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(ligado));
    const marca = el('span', 'marca'); marca.append(icone(ligado ? MARCA.sim : MARCA.nao)); b.append(marca);
    b.addEventListener('click', aoTocar);
  }
  b.append(el('b', null, a.nome));
  if (legenda) b.append(el('small', null, legenda));
  b.append(img);
  return b;
}
function agentes(p) {
  const corpo = $('agentes-corpo'), lista = dados.agentes ?? [], dono = p.papel === 'dono';
  const todos = dono || p.agentes === 'todos', ligados = todos ? lista.map(a => a.id) : p.agentes;
  const salvar = valor => gravarAgentes(p.id, valor);
  if (dono) $('aba-lado').replaceChildren(el('p', 'tudo', tx('O dono usa todos os agentes.')));
  else if (lista.length) {
    const g = chaveGeral(todos, 'agentes-todos');
    g.b.addEventListener('click', () => salvar(todos ? ligados : 'todos'));
    $('aba-lado').replaceChildren(g.l);
  } else $('aba-lado').replaceChildren();
  const grade = el('div', 'bonecos');
  grade.append(...dados.todos.map(a => {
    const revy = a.id === 'revy', ligado = revy || dono || ligados.includes(a.id);
    const legenda = revy && !dono ? tx('Para todos') : ligado ? a.faz : tx`Escondido de ${p.nome}`;
    return boneco(a, { ligado, fixo: revy || dono, legenda, aoTocar: () => salvar(ligados.includes(a.id) ? ligados.filter(x => x !== a.id) : [...ligados, a.id]) });
  }));
  corpo.replaceChildren(grade);
}
async function gravarAgentes(id, valor) {
  if (agentesOcupado) return;
  const nota = $('agentes-msg'); nota.classList.remove('erro'); nota.textContent = '';
  agentesOcupado = true;
  const foco = document.activeElement?.dataset?.chave;
  try {
    const d = await pedir('/api/pessoas/agentes', { pessoa: id, agentes: valor });
    dados.pessoas = dados.pessoas.map(x => (x.id === id ? { ...x, agentes: d.pessoa.agentes } : x));
  } catch (e) { nota.classList.add('erro'); nota.textContent = e.message; }
  agentesOcupado = false;
  if (sel === id) { elenco(); agentes(pessoa(id)); if (foco) document.querySelector(`#ficha [data-chave="${CSS.escape(foco)}"]`)?.focus(); }
}

// Each application has a single access: none, read only or read and do. Underneath, each app tool becomes a release.
const MODOS = [['nenhum', tx('Não usa')], ['leitura', tx('Só ler')], ['escrita', tx('Ler e fazer')]];
function acessoDe(app) {
  const libs = rascunho.liberado.filter(l => app.tools.includes(l.tool));
  return { modo: !libs.length ? 'nenhum' : libs.some(l => l.modo === 'escrita') ? 'escrita' : 'leitura' };
}
function definirAcesso(app, modo) {
  rascunho.liberado = rascunho.liberado.filter(l => !app.tools.includes(l.tool));
  if (modo !== 'nenhum') rascunho.liberado.push(...app.tools.map(tool => ({ tool, modo, ate: '' })));
  apps(); barra();
}
// The office's linked accounts, one line per email as in Connections. The owner uses all; a collaborator, the team
// accounts checked in contasDaEquipe (by agents) and the apps released below.
function contasLigadas() {
  const ul = $('contas-pessoa'), grupos = porEmail(conexoes.itens);
  ul.hidden = rascunho.papel !== 'dono';
  if (ul.hidden) return;
  // A system the team uses is already in the list, with the sign-in state (person-systems.mjs).
  const soltos = conexoes.soApps.filter(item => !item.sistema?.equipe);
  const linhas = grupos.map(g => { const li = el('li'), d = el('div', 'linha linha-conta'); d.dataset.conta = g.chave; d.append(...miolo(g)); li.append(d); return li; });
  linhas.push(...soltos.map(linhaDoApp));
  ul.replaceChildren(...(linhas.length || pessoa(sel).sistemas?.length ? linhas : [el('li', 'vazio', tx('Nenhuma conta conectada ainda.'))]));
}
// Team accounts a collaborator may receive (second gate): one line per email, one box per app. Repeated
// connections of the same email in the same app go together in the box. Only "Team" ones; the account only arrives through an agent that also has it.
function contasDaEquipe() {
  const caixa = $('contas-equipe'), ul = $('contas-equipe-lista');
  caixa.hidden = rascunho.papel === 'dono' || !Array.isArray(rascunho.contas);
  if (caixa.hidden) return;
  const itens = conexoes.itens.map(i => ({ ...i, contas: i.contas.filter(c => c.dona === 'empresa') })).filter(i => i.contas.length);
  const grupos = porEmail(itens), marcadas = new Set(rascunho.contas);
  if (!grupos.length) { ul.replaceChildren(el('li', 'vazio', tx('Nenhuma conta da equipe ainda. Em Conexões, marque a conta como Da equipe.'))); return; }
  ul.replaceChildren(...grupos.map(g => {
    const li = el('li', 'conta-equipe'), d = el('div', 'linha linha-conta'); d.dataset.conta = g.chave; d.append(...miolo(g, { others: false }));
    const caixas = el('div', 'conta-caixas');
    for (const { item } of g.ligacoes) {
      const ids = item.contas.filter(c => chaveDaConta(c) === g.chave).map(c => c.id), app = nomeDoApp(item.toolkit);
      const rotulo = el('label', 'conta-caixa'), cx = el('input'); cx.type = 'checkbox'; cx.dataset.ids = ids.join(' ');
      cx.checked = ids.some(id => marcadas.has(id));
      cx.setAttribute('aria-label', tx`${app} de ${g.apelido || g.email || ids[0]}`);
      cx.addEventListener('change', () => {
        const s = new Set(rascunho.contas);
        for (const id of ids) if (cx.checked) s.add(id); else s.delete(id);
        rascunho.contas = [...s].sort(); barra();
      });
      rotulo.append(cx, pastilha(item), el('span', null, app));
      caixas.append(rotulo);
    }
    li.append(d, caixas);
    return li;
  }));
}
function apps() {
  const dono = rascunho.papel === 'dono';
  contasLigadas();
  contasDaEquipe();
  $('apps').hidden = dono; $('apps-legenda').hidden = dono || !dados.apps.length;
  if (dono) return;
  const visiveis = [...dados.apps].sort((a, b) => (acessoDe(b).modo !== 'nenhum') - (acessoDe(a).modo !== 'nenhum'));
  const conhecidas = new Set(dados.apps.flatMap(a => a.tools));
  const itens = visiveis.map(app => {
    const { modo } = acessoDe(app), li = el('li', 'app');
    li.append(chip(app.marca, app.slug, app.nome), el('b', 'app-nome', app.nome));
    const g = el('div', 'segmentos'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', tx`Acesso ao ${app.nome}`);
    for (const [m, nome] of MODOS) {
      const b = el('button', null, nome); b.type = 'button'; b.dataset.modo = m; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(modo === m));
      b.addEventListener('click', () => { definirAcesso(app, m); document.querySelector(`[aria-label="Acesso ao ${app.nome}"] [aria-checked=true]`)?.focus(); });
      g.append(b);
    }
    li.append(g);
    return li;
  });
  // Release of a connection that left the office: can only be removed.
  for (const l of rascunho.liberado.filter(l => !conhecidas.has(l.tool))) {
    const li = el('li', 'app solta'), rm = el('button', 'text-button', tx('Tirar')); rm.type = 'button';
    rm.addEventListener('click', () => { rascunho.liberado = rascunho.liberado.filter(x => x !== l); apps(); barra(); });
    li.append(chip(null, '', '?'), el('b', 'app-nome', l.tool.split('__')[0]), el('span', 'saiu', tx('Conexão que saiu do escritório')), rm);
    itens.push(li);
  }
  const nada = !pessoa(sel).sistemas?.length && !$('contas-equipe-lista').querySelector('.conta-equipe');
  if (!itens.length && nada) itens.push(el('li', 'vazio', tx('Nenhuma conexão ligada no escritório ainda.')));
  $('apps').replaceChildren(...itens);
}

function barra() {
  const s = sujo();
  $('barra').hidden = !s;
  $('salvar').disabled = salvando || !csrf;
}
async function salvar() {
  if (!sujo() || salvando) return;
  salvando = true; barra(); $('salvar-nota').textContent = tx('Salvando…');
  try {
    const d = await pedir('/api/pessoas/salvar', { pessoa: sel, ...rascunho });
    dados.pessoas = dados.pessoas.map(p => (p.id === sel ? d.pessoa : p));
    rascunho = doRascunho(d.pessoa); original = JSON.stringify(rascunho);
    salvando = false; elenco(); ficha(); carregarSozinha();
    $('salvar-nota').textContent = tx('Mudanças não salvas');
    mostrarAviso(tx('Salvo. O agente passa a seguir em alguns minutos.'), { ms: 4000 });
  } catch (e) { salvando = false; barra(); $('salvar-nota').textContent = e.message; }
}

// ---- what they did ----
function deOnde(u) {
  if (u.tipo === 'script') return { nome: tx('um script de skill'), slug: 'skill' };
  if (/^brain(_[a-z0-9-]+)?__/.test(u.alvo)) return { nome: tx('a pasta da Revy'), slug: 'brain' };
  if (/^web_/.test(u.alvo)) return { nome: tx('a web'), slug: 'web' };
  if (/^playwright/.test(u.alvo)) return { nome: tx('o navegador'), slug: 'navegador' };
  // Composio tool: the application is in the name (composio__GMAIL_SEND_EMAIL is Gmail).
  const toolkit = /^composio[^_]*(?:_[a-z0-9-]+)?__([A-Z0-9]+)_/.exec(u.alvo)?.[1].toLowerCase();
  if (toolkit) return { nome: nomeDoApp(toolkit), slug: toolkit };
  const app = dados.apps.find(a => a.tools.includes(u.alvo));
  return app ? { nome: app.nome, slug: app.slug, marca: app.marca } : { nome: u.alvo.split('__')[0], slug: u.alvo.split('__')[0] };
}
const activity = createActivity({
  host: $('activity'), face: id => rosto(id), today: () => dados.hoje,
  load: async (person, days) => (await buscar(`/api/pessoas/activity?pessoa=${encodeURIComponent(person)}&dias=${days}`)).items,
  agent: id => (dados.todos ?? []).find(a => a.id === id)?.nome ?? id,
  app: tool => deOnde(tool === 'script' ? { tipo: 'script' } : { alvo: tool }).nome,
  mark: tool => { const o = deOnde({ alvo: tool }); return chip(o.marca, o.slug, o.nome); },
});

// ---- what they confirmed without the owner (act without approval): read only ----
const ESTADO_PEDIDO = { aceito: [tx('Confirmou'), 'ok'], usado: [tx('Confirmou e fez'), 'ok'], recusado: [tx('Recusou'), 'barrado'], pendente: [tx('Esperando a pessoa'), ''], expirado: [tx('Sem resposta'), 'barrado'] };
async function carregarSozinha() {
  const pedido = sel, p = pessoa(pedido), bloco = $('sozinha');
  aviso('sozinha-aviso', null);
  if (p.papel === 'dono') { bloco.hidden = true; return; }
  try {
    const { pedidos } = await buscar('/api/pessoas/pedidos?pessoa=' + encodeURIComponent(pedido));
    if (pedido !== sel) return;
    bloco.hidden = !pedidos.length && !p.agirSemAprovacao;
    if (!pedidos.length) { $('sozinha-lista').replaceChildren(el('li', 'vazio', tx('Nenhum pedido confirmado pela pessoa nos últimos 7 dias.'))); return; }
    const peloAgente = id => id === 'revy' ? tx('pela Revy') : tx`pelo ${(dados.agentes ?? []).find(a => a.id === id)?.nome ?? id}`;
    $('sozinha-lista').replaceChildren(...pedidos.map(r => {
      const li = el('li', 'pedido'), [rotulo, classe] = ESTADO_PEDIDO[r.estado] ?? [r.estado, ''];
      const quando = el('time', null, `${dayLabel(dayOf(r.criado), dados.hoje)}, ${hourOf(r.criado)}`); quando.dateTime = new Date(r.criado).toISOString();
      const texto = el('span', 'oque'); texto.append(el('b', null, r.titulo), el('small', null, [r.onde, peloAgente(r.agente)].filter(Boolean).join(' · ')));
      li.append(rosto(r.agente) ?? el('span', 'rosto'), texto, quando, el('span', `res ${classe}`, rotulo));
      return li;
    }));
  } catch (e) {
    if (pedido !== sel) return;
    bloco.hidden = !p.agirSemAprovacao;
    $('sozinha-lista').replaceChildren();
    aviso('sozinha-aviso', e.status === 503 ? tx('O registro de pedidos não está disponível agora.') : e.message);
  }
}

// ---- add person: the window, with the agents the person will see ----
let novos = { todos: false, ids: new Set() };
function agentesDoNovo(foco) {
  const caixa = $('novo-agentes'), lista = dados?.agentes ?? [];
  caixa.hidden = !lista.length;
  if (!lista.length) return;
  const g = chaveGeral(novos.todos, 'novo-todos');
  g.b.addEventListener('click', () => { novos.todos = !novos.todos; agentesDoNovo('novo-todos'); });
  const topo = el('div', 'novo-agentes-topo'); topo.append(el('b', null, tx('Agentes que vai usar')), g.l);
  const grade = el('div', 'bonecos mini');
  grade.append(...dados.todos.map(a => {
    const revy = a.id === 'revy';
    return boneco(a, { ligado: revy || novos.todos || novos.ids.has(a.id), fixo: revy, aoTocar: () => {
      if (novos.todos) { novos.todos = false; novos.ids = new Set(lista.map(x => x.id)); }
      if (novos.ids.has(a.id)) novos.ids.delete(a.id); else novos.ids.add(a.id);
      agentesDoNovo(a.id);
    } });
  }));
  caixa.replaceChildren(topo, grade);
  if (foco) caixa.querySelector(`[data-chave="${CSS.escape(foco)}"]`)?.focus();
}
function abrirNovo(aberto) {
  const janela = $('novo-janela');
  $('abrir-novo').setAttribute('aria-expanded', String(aberto));
  if (aberto) { novos = { todos: false, ids: new Set() }; agentesDoNovo(); janela.showModal(); $('novo-nome').focus(); }
  else { if (janela.open) janela.close(); $('novo').reset(); $('novo-msg').textContent = ''; $('novo-msg').classList.remove('erro'); }
}
$('abrir-novo').addEventListener('click', () => abrirNovo(true));
for (const id of ['novo-cancelar', 'novo-fechar']) $(id).addEventListener('click', () => { abrirNovo(false); $('abrir-novo').focus(); });
$('novo-janela').addEventListener('close', () => { $('abrir-novo').setAttribute('aria-expanded', 'false'); });
// Empty field: the error stays in the form, in Portuguese, not in the browser balloon (which comes in its language).
function faltando(campos, msg) {
  for (const [id] of campos) $(id).removeAttribute('aria-invalid');
  const vazio = campos.find(([id]) => !$(id).value.trim());
  if (!vazio) return false;
  $(vazio[0]).setAttribute('aria-invalid', 'true'); $(vazio[0]).focus();
  $(msg).textContent = vazio[1]; $(msg).classList.add('erro');
  return true;
}
// Typing in the marked field removes mark and message (same rule as the password form in profile.js).
$('novo').addEventListener('input', e => { if (e.target.getAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); $('novo-msg').textContent = ''; $('novo-msg').classList.remove('erro'); } });
$('novo').addEventListener('submit', async e => {
  e.preventDefault();
  if (faltando([['novo-nome', tx('Preencha o nome.')], ['novo-cel', tx('Preencha o celular.')]], 'novo-msg')) return;
  const botao = $('novo').querySelector('[type=submit]'); botao.disabled = true; $('novo-msg').classList.remove('erro'); $('novo-msg').textContent = tx('Adicionando…');
  try {
    const d = await pedir('/api/pessoas/adicionar', { nome: $('novo-nome').value, celular: $('novo-cel').value });
    // The chosen agents go next, by the same route as the sheet. If it fails, the person is already registered and the notice says so.
    let nova = d.pessoa, falhou = '';
    if (novos.todos || novos.ids.size) {
      try { nova = { ...nova, agentes: (await pedir('/api/pessoas/agentes', { pessoa: nova.id, agentes: novos.todos ? 'todos' : [...novos.ids] })).pessoa.agentes }; }
      catch (err) { falhou = err.message; }
    }
    dados.pessoas = [...dados.pessoas, nova].sort((a, b) => a.id.localeCompare(b.id));
    abrirNovo(false);
    if (sujo()) { rascunho = JSON.parse(original); }
    mostrarAba('agentes');
    escolher(nova.id, true);
    if (falhou) { $('agentes-msg').textContent = falhou; $('agentes-msg').classList.add('erro'); }
    mostrarAviso(tx`Pronto: ${nova.nome} já pode falar com o agente.`, { ms: 4000 });
  } catch (err) { $('novo-msg').textContent = err.message; $('novo-msg').classList.add('erro'); }
  botao.disabled = false;
});

// ---- edit and remove ----
// The two windows of the sheet: `send` does the work and the window only closes when it worked. While it runs, it does not close.
function sheetWindow(name, working, send) {
  const dialog = $(`${name}-window`), form = $(name), message = $(`${name}-msg`), submit = form.querySelector('[type=submit]');
  let busy = false;
  const say = (text, failed) => { message.textContent = text; message.classList.toggle('erro', failed); };
  for (const id of [`${name}-close`, `${name}-cancel`]) $(id).addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('close', () => { form.reset(); say('', false); for (const i of form.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid'); });
  form.addEventListener('input', e => { if (e.target.getAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); say('', false); } });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    if (name === 'edit' && faltando([['edit-name', tx('Preencha o nome.')]], 'edit-msg')) return;
    busy = true; submit.disabled = true; say(working, false);
    try { const after = await send(sel); dialog.close(); after(); }
    catch (err) { say(err.message, true); }
    busy = false; submit.disabled = false;
  });
  return dialog;
}
const editWindow = sheetWindow('edit', tx('Salvando…'), async id => {
  const d = await pedir('/api/pessoas/edit', { pessoa: id, nome: $('edit-name').value, celular: $('edit-phone').value });
  return () => {
    dados.pessoas = dados.pessoas.map(p => (p.id === id ? d.pessoa : p));
    elenco(); ficha();
    mostrarAviso(tx('Salvo.'));
  };
});
const removeWindow = sheetWindow('remove', tx('Removendo…'), async id => {
  const { nome } = pessoa(id), d = await pedir('/api/pessoas/remove', { pessoa: id });
  return () => {
    dados.pessoas = dados.pessoas.filter(p => p.id !== id);
    sel = null; rascunho = null; // the draft of who left goes along
    const next = dados.pessoas.find(p => p.papel === 'dono') ?? dados.pessoas[0];
    if (next) escolher(next.id, true); else { elenco(); $('ficha').hidden = true; history.replaceState(null, '', '/pessoas'); }
    // Outside the notice that goes away by itself: there is something to check in the system.
    aviso('erro', d.unconfirmed && tx`Os acessos de ${nome} foram apagados aqui, mas nem todo sistema confirmou o corte: ${listNames(d.unconfirmed)}. Confira lá se o acesso saiu.`);
    mostrarAviso(d.routines ? tx`${nome} saiu. Rotinas que continuam guardadas: ${d.routines}.` : tx`${nome} saiu.`, { ms: 4000 });
  };
});
$('edit-open').addEventListener('click', () => {
  const p = pessoa(sel);
  $('edit-name').value = p.nome;
  $('edit-hint').textContent = p.phoneEnd ? tx`O celular salvo termina em ${p.phoneEnd}. Deixe em branco para manter.` : tx('Sem celular salvo');
  editWindow.showModal(); $('edit-name').focus();
});
$('remove-open').addEventListener('click', () => {
  const p = pessoa(sel), held = (p.sistemas ?? []).filter(x => x.estado !== 'nao-entrou').map(x => x.nome);
  $('remove-title').textContent = tx`Remover ${p.nome}?`;
  $('remove-systems').hidden = !held.length;
  $('remove-systems').textContent = held.length ? tx`O Revy apaga os acessos de ${p.nome} (${listNames(held)}) e pede a cada sistema para cortar também.` : '';
  removeWindow.showModal(); $('remove-cancel').focus();
});

async function lerConexoes() {
  try { const e = await buscar('/api/estado'); conexoes = separarConexoes(e.conexoes ?? []); internet = { address: e.enderecoNaInternet }; } catch { /* without read: the list stays empty */ }
}

// ---- start ----
for (const b of document.querySelectorAll('[data-aba]')) {
  b.addEventListener('click', () => mostrarAba(b.dataset.aba));
  b.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    mostrarAba(ABAS[(ABAS.indexOf(aba) + (e.key === 'ArrowRight' ? 1 : -1) + ABAS.length) % ABAS.length], true);
  });
}
for (const b of document.querySelectorAll('[data-papel]')) b.addEventListener('click', () => { rascunho.papel = b.dataset.papel; if (rascunho.papel !== 'dono') rascunho.desenvolvedor = false; ficha(); });
$('desenvolvedor').addEventListener('change', e => { rascunho.desenvolvedor = e.target.checked; ficha(); });
$('agir-sem-aprovacao').addEventListener('change', e => { rascunho.agirSemAprovacao = e.target.checked; barra(); });
$('salvar').addEventListener('click', salvar);
$('descartar').addEventListener('click', () => { rascunho = JSON.parse(original); ficha(); });
$('sozinha-atualizar').addEventListener('click', carregarSozinha);
addEventListener('beforeunload', e => { if (sujo()) e.preventDefault(); });

await esperarTela(async () => { try {
  // The three reads go together (from Brazil to the VPS each round trip costs ~280 ms). The screen edits a draft of the person:
  // so it reads from network, not the stored copy (quick-fetch.mjs), to never edit over old data.
  const [lidos, agentes] = await Promise.all([buscar('/api/pessoas'), buscar('/api/agentes').catch(() => ({ agentes: [] })), lerConexoes()]);
  dados = lidos;
  csrf = dados.csrf;
  // Without the agent list (a failed read), Revy stays there.
  dados.todos = agentes.agentes.length ? [...agentes.agentes].sort((a, b) => !!b.revy - !!a.revy) : [{ id: 'revy', nome: 'Revy', personagem: 'revy', revy: true }];
  dados.agentes = dados.todos.filter(a => a.id !== 'revy');
  const pedida = new URLSearchParams(location.search).get('pessoa');
  mostrarAba(aba);
  elenco();
  const primeira = dados.pessoas.find(p => p.id === pedida) ?? dados.pessoas.find(p => p.papel !== 'dono') ?? dados.pessoas[0];
  if (primeira) escolher(primeira.id, false);
} catch (e) { aviso('erro', e.message); } });
