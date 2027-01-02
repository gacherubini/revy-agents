// The agent looking after tasks the owner handed it, on screen (site/public/chat-grant.mjs), with the real dashboard and Chrome:
// the button beside the agent's name, closed until the owner opens it, the list with the faces, the task opened from a row, Stop, and the tag
// on the task popup.
// /api/esteira answers are test ones. Photos: CHAT_CUIDANDO_FOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), FOTOS = process.env.CHAT_CUIDANDO_FOTOS, sem = { skip: !CHROME, timeout: 180_000 };
const MIN = 60_000, AGORA = Date.now(), em = (min) => new Date(AGORA + min * MIN).toISOString();
const CHAT = '11111111-1111-4111-8111-111111111111';
const T = (numero, titulo, x = {}) => ({ numero, titulo, repo: 'acme/loja', conversa: `44444444-4444-4444-8444-${String(numero).padStart(12, '0')}`, estado: 'fazendo', etapa: 'dev', atualizado: em(-5), acao: null, motivo: null, pr: null, progresso: { frase: 'Escrevendo o código' }, ...x, papeis: (x.papeis ?? ['dev']).map((id) => ({ id, nome: { dev: 'Dev', reviewer: 'Reviewer' }[id] })) });
const tarefas = [
  T(45, 'Mandar na main pelo chat', { estado: 'feito', etapa: 'fim', papeis: [], pr: 'https://github.com/acme/loja/pull/318' }),
  T(47, 'Fotos do QA agrupadas por critério', { estado: 'pr-pronta', etapa: 'pr', papeis: [], indoParaMain: true, acao: { tipo: 'pr', pr: 'https://github.com/acme/loja/pull/321' } }),
  T(50, 'Trocar a conta do Claude no card', { papeis: ['reviewer'] }),
];
const CUIDANDO = { id: 'g1', estado: 'active', concedidaEm: em(-20), retidas: {}, pausa: null, tarefas: tarefas.map((t) => ({ numero: t.numero, titulo: t.titulo, estado: t.estado })) };
const dados = () => ({ tarefas: structuredClone(tarefas), avisos: tarefas.map((t) => ({ id: `criada-${t.numero}`, numero: t.numero, titulo: t.titulo, tipo: 'criada', quando: em(-29), aberto: false })), confirmacoes: [], cuidando: structuredClone(CUIDANDO) });
const FALAS = [
  { role: 'user', texto: 'cuida da #45, #47 e #50 até o fim', quando: AGORA - 30 * MIN },
  { role: 'assistant', texto: 'Combinado. Vou cuidar das três até entrarem na main e serem testadas, uma por vez.', quando: AGORA - 29 * MIN },
];

let navegador;
test.after(async () => { await navegador?.close(); });
async function subir(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'chat-cuidando-')); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado/openclaw', 'privado/ana/agentes/dev']) mkdirSync(join(raiz, d), { recursive: true });
  writeFileSync(join(raiz, '.env'), '');
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ nome: 'Loja', terminal: true, modulos: { desenvolvedor: true } }));
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true, nome: 'Ana' } }));
  writeFileSync(arquivoAgentes(raiz), JSON.stringify({ agentes: { dev: { nome: 'Desenvolvedor', personagem: 'trabalho', faz: 'Do pedido à PR', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z', esteira: { etapas: {}, chat: true } } } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [], mensagemNoMeio: () => ({ entregue: false }), naFrente: () => ({ entregue: false }), enviar: async () => ({ mensagem: 'Certo.', modelo: 'claude-code' }) };
  const s = criarServidor({ raiz, senha: 'x', env: {}, agente: { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: '' }) }, claudeCode, estadoOpenClaw: join(raiz, 'estado', 'openclaw'), regenerarConfig: async () => {}, sincronizar: () => ({ status: 'ok' }), pausaSync: 0,
    conversas: { ocultar: async () => ({ ocultas: 0 }), donaDe: async () => 'ana', daPessoa: async (id) => ({ id, agente: 'dev' }), registrar: async () => ({}), salvar: async (_, c) => ({ id: c.id, quando: new Date().toISOString() }), listar: async () => [] } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [name, value] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  return { url, cookie: { name, value, url } };
}
/** `mundo`: { dados, posts, card, responder(rota, corpo) }, mutable. */
async function pagina(t, casa, mundo, { largura = 1280, altura = 800, idioma = 'pt' } = {}) {
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, reducedMotion: 'reduce', hasTouch: largura < 600, serviceWorkers: 'block' });
  t.after(() => ctx.close());
  await ctx.addCookies([casa.cookie, { name: 'painel_idioma', value: idioma, url: casa.url }]);
  mundo.posts ??= []; mundo.dados ??= dados(); mundo.erros = [];
  const p = await ctx.newPage(); p.setDefaultTimeout(15_000);
  p.on('pageerror', (e) => mundo.erros.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) mundo.erros.push(m.text()); });
  await p.route(/\/api\/(esteira|conversas)/, async (r) => {
    const req = r.request(), u = new URL(req.url()), rota = u.pathname;
    const json = (corpo, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ csrf: 'x', ...corpo }) });
    if (req.method() === 'POST') { const corpo = req.postDataJSON(); mundo.posts.push([rota, corpo]); const x = await mundo.responder?.(rota, corpo); return json(x?.corpo ?? { ok: true }, x?.status); }
    const c = u.searchParams.get('conversa') ?? u.searchParams.get('id');
    if (rota === '/api/esteira/conversa') return json({ agora: new Date().toISOString(), ...mundo.dados });
    if (rota === '/api/esteira/card' && u.searchParams.get('numero')) return json(mundo.card);
    if (rota === '/api/esteira/opcoes') return json({ modelos: [] });
    if (rota === '/api/conversas') return c ? json({ conversa: { id: c, agente: 'dev', agora: new Date().toISOString(), ...mundo.dados } }) : json({ conversas: [{ id: CHAT, titulo: 'Cuidar das tarefas', agente: 'dev', quando: em(-4), mensagens: FALAS }] });
    if (rota === '/api/esteira/esperando') return json({ itens: [] });
    return json({ ok: true });
  });
  await p.goto(`${casa.url}/conversa?agente=dev&abrir=${CHAT}`);
  await p.waitForSelector('#workspace:not(.carregando)', { state: 'attached' });
  await p.waitForSelector('.ch-ct');
  await p.evaluate(() => document.fonts.ready);
  return p;
}
const foto = async (p, nome) => { if (FOTOS) { mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, `${nome}.png`) }); } };
const reler = async (p) => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(300); };
const sizes = (p) => p.evaluate(() => {
  const box = (q) => document.querySelector(q)?.getBoundingClientRect(), W = document.documentElement.clientWidth, H = innerHeight, b = box('.cg-abre'), board = box('#tarefas-quadro'), list = box('.cg-lista'), name = box('#chat-titulo');
  const cut = [...document.querySelectorAll('.cg-abre>*,.cg-num,.cg-parar')].filter((n) => n.offsetWidth && (n.getBoundingClientRect().right > W || n.scrollWidth > n.clientWidth + 1)).map((n) => n.className);
  return { overflow: document.documentElement.scrollWidth - W, free: Math.round(board.left - b.right), inBar: b.top >= 0 && b.bottom <= box('.cv-topo').bottom, underName: b.top >= name.bottom - 4, besideName: b.left >= name.right, list: list && { inside: list.left >= 0 && list.right <= W && list.bottom <= H, under: list.top >= b.bottom - 2, width: Math.round(list.width) }, cut };
});
const rows = (p) => p.locator('.cg-grupo').evaluateAll((l) => l.map((g) => [g.querySelector('p').textContent, ...[...g.querySelectorAll('.cg-linha')].map((b) => [b.querySelector('.cg-num').textContent, b.querySelector('.cg-titulo').textContent, b.querySelector('.cg-onde')?.textContent ?? '', b.querySelector('.ag-av img')?.getAttribute('src') ?? '', Boolean(b.querySelector('.cg-eu'))])]));
const face = (x) => `/characters/${x}-face.png`;

test('looking after tasks: closed beside the name, the list says who has each one, a row opens the task, and Stop ends it all', sem, async (t) => {
  const casa = await subir(t), m = {}, p = await pagina(t, casa, m), button = p.locator('.cg-abre'), list = p.locator('.cg-lista');
  await button.waitFor();
  // Closed at first, on a wide screen too, and the conversation keeps the whole height.
  assert.equal(await button.getAttribute('aria-expanded'), 'false'); assert.equal(await list.count(), 0);
  assert.equal(await p.locator('.cg-longo').innerText(), '1 de 3 prontas'); assert.equal(await p.locator('.cg-espera').count(), 0);
  assert.deepEqual(await p.locator('.cg-pilha img').evaluateAll((l) => l.map((i) => i.getAttribute('src'))), [face('trabalho'), face('prospeccao')]);
  const shut = await sizes(p);
  assert.deepEqual([shut.overflow, shut.inBar, shut.besideName, shut.cut], [0, true, true, []]); assert.ok(shut.free > 0);
  assert.equal(await p.evaluate(() => document.querySelector('.cv-topo').nextElementSibling.id), 'cabeca-agente', 'no strip under the bar');
  await foto(p, 'cuidando-1280-fechada');

  await button.click();
  assert.deepEqual(await rows(p), [
    ['Andando', ['#47', 'Fotos do QA agrupadas por critério', 'Indo para a main', face('trabalho'), false], ['#50', 'Trocar a conta do Claude no card', 'Reviewer · escrevendo o código', face('prospeccao'), false]],
    ['Prontas', ['#45', 'Mandar na main pelo chat', '', '', false]],
  ]);
  assert.match(await p.locator('.cg-rodape').innerText(), /^Entregues às \d{2}:\d{2}/);
  const wide = await sizes(p); assert.deepEqual([wide.overflow, wide.list, wide.cut], [0, { inside: true, under: true, width: 560 }, []]);
  await foto(p, 'cuidando-1280');

  // Esc and a tap outside close it; Esc gives the focus back to the button.
  await p.keyboard.press('Escape'); assert.equal(await list.count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.k), 'abre');
  await button.click(); await list.waitFor(); await p.mouse.click(1000, 760); assert.equal(await list.count(), 0);

  // The agent stops on a task: with the owner, with their mark on the face, and the open list follows.
  await button.click(); m.dados.cuidando.retidas = { 50: 'repetiu' }; await reler(p);
  assert.equal(await p.locator('.cg-espera').innerText(), '1 com você');
  assert.deepEqual((await rows(p))[0], ['Com você', ['#50', 'Trocar a conta do Claude no card', 'Esperando você · falhou várias vezes do mesmo jeito', face('prospeccao'), true]]);

  // A row opens the task; closing it leaves the list open, with the focus on the row, even if the list was drawn again meanwhile.
  m.card = { card: { ...tarefas[2], origem: CHAT, agente: 'dev' }, cuidada: { desde: CUIDANDO.concedidaEm }, etapas: [], respostas: 0, tickets: [], eventos: [], comentarios: [], arquivos: {}, criterios: [], perguntas: null };
  await p.locator('[data-k="cg-50"]').click(); await p.waitForSelector('dialog[open] .ta-cuidada');
  assert.match(await p.locator('dialog[open] .ta-cuidada').innerText(), /^Cuidada pelo agente desde \d{2}:\d{2}$/);
  await foto(p, 'tarefa-1280');
  m.dados.cuidando.retidas = {}; await reler(p);
  await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await list.count(), 1); assert.equal(await p.evaluate(() => document.activeElement.dataset.k), 'cg-50');

  // Stop failing: the list stays, with Stop, and says what to do.
  m.responder = (rota) => (rota === '/api/esteira/chat/cuidando/parar' ? { status: 500, corpo: { erro: 'x' } } : null);
  await p.locator('.cg-parar').click();
  await p.waitForSelector('.cg-falha[role=alert]');
  assert.equal(await p.locator('.cg-parar').isEnabled(), true);
  // Stop working: one post for this chat, and the button and the popup tag are gone.
  m.responder = (rota) => { if (rota === '/api/esteira/chat/cuidando/parar') { delete m.dados.cuidando; m.card.cuidada = null; } return { corpo: { parou: true, cuidando: null } }; };
  await p.locator('.cg-parar').click();
  await p.waitForSelector('#cuidando[hidden]', { state: 'attached' });
  assert.deepEqual(m.posts.filter(([r]) => r === '/api/esteira/chat/cuidando/parar').map(([, c]) => c), [{ conversa: CHAT }, { conversa: CHAT }]);
  await reler(p); assert.equal(await button.count(), 0);
  await p.locator('.ch-ct').nth(2).click(); await p.waitForSelector('dialog[open] h2');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('dialog[open] .ta-cuidada').count(), 0);
  assert.deepEqual(m.erros, []);
});

for (const [largura, altura, idioma] of [[1280, 800, 'pt'], [1000, 700, 'en'], [780, 700, 'pt'], [390, 844, 'en'], [360, 700, 'pt'], [320, 568, 'pt']]) test(`looking after many tasks: the button fits the bar, the list fits the screen and scrolls (${largura}, ${idioma})`, sem, async (t) => {
  const casa = await subir(t), m = { dados: dados() }, en = idioma === 'en';
  Object.assign(m.dados.tarefas[0], { estado: 'conferir', etapa: 'qa', papeis: [{ id: 'qa', nome: 'QA' }], acao: { tipo: 'conferir' } });
  Object.assign(m.dados.tarefas[1], { estado: 'travou', etapa: 'dev', papeis: [{ id: 'dev', nome: 'Dev' }], indoParaMain: false, motivo: 'O mesmo teste falhou três vezes e a equipe não achou o motivo', acao: { tipo: 'retomar' } });
  for (let i = 0; i < 9; i++) m.dados.tarefas.push(T(60 + i, `Uma tarefa de nome comprido para ver a linha cortar, número ${i}`, [{ papeis: ['dev'] }, { papeis: ['reviewer'] }, { papeis: [], estado: 'na-fila' }, { papeis: [], estado: 'feito' }][i % 4]));
  m.dados.cuidando.tarefas = m.dados.tarefas.map(({ numero, titulo, estado }) => ({ numero, titulo, estado }));
  const p = await pagina(t, casa, m, { largura, altura, idioma }), phone = largura < 761;
  await p.locator('.cg-abre').waitFor();
  const shut = await sizes(p);
  assert.deepEqual([shut.overflow, shut.inBar, shut.cut, largura < 360 || (phone ? shut.underName : shut.besideName)], [0, true, [], true], JSON.stringify(shut)); assert.ok(shut.free >= 0, `the button runs into the Board by ${-shut.free}px`);
  assert.equal(await p.locator(phone ? '.cg-curto' : '.cg-longo').innerText(), phone ? (en ? '2 of 12' : '2 de 12') : en ? '2 of 12 done' : '2 de 12 prontas');
  // The bar over the conversation does not take the clicks of what floats on it: the bell, and the menu on a phone.
  assert.deepEqual(await p.evaluate(() => ['.notif-sino', '.sb-abrir'].filter((q) => { const n = document.querySelector(q), r = n?.getBoundingClientRect(); return r?.width && !n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })), []);
  await foto(p, `muitas-${largura}-${idioma}-fechada`);
  // On a phone, the finger hits it on the name too.
  if (phone) { const b = await p.locator('.cg-abre').boundingBox(); await p.mouse.click(b.x + 10, b.y + b.height - 42); } else await p.locator('.cg-abre').click();
  await p.locator('.cg-lista').waitFor();
  const open = await sizes(p); assert.deepEqual([open.overflow, open.list.inside, open.list.under, open.cut], [0, true, true, []], JSON.stringify(open));
  assert.deepEqual((await rows(p)).map(([name, ...l]) => [name, l.length]), en ? [['With you', 2], ['In progress', 6], ['Queued', 2], ['Done', 2]] : [['Com você', 2], ['Andando', 6], ['Na fila', 2], ['Prontas', 2]]);
  assert.equal(await p.locator('.cg-rolo').evaluate((n) => n.scrollHeight > n.clientHeight), true);
  if (phone) assert.ok((await p.locator('.cg-parar').boundingBox()).height >= 44);
  await foto(p, `muitas-${largura}-${idioma}`);
  await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; }); await foto(p, `muitas-${largura}-${idioma}-claro`);
  // Paused on the spending cap, the open list says so at every width.
  m.dados.cuidando.pausa = 'gasto'; await reler(p); assert.equal(await p.locator('.cg-pausa').innerText(), en ? 'Paused at the spending cap' : 'Pausado no limite de gasto');
  m.dados.cuidando.pausa = null; await reler(p); assert.equal(await p.locator('.cg-pausa').count(), 0);
  // A new read with the list scrolled leaves it where it was.
  await p.locator('.cg-rolo').evaluate((n) => { n.scrollTop = 120; }); m.dados.tarefas[2].progresso = { frase: 'Rodando os testes' }; await reler(p);
  assert.equal(await p.locator('.cg-rolo').evaluate((n) => n.scrollTop), 120);
  assert.deepEqual(m.erros, []);
});
