// The agent looking after tasks the owner handed it, on screen (site/public/chat-grant-strip.mjs), with the real dashboard and Chrome:
// the strip under the top bar with the tasks and Stop, the list, the tag on the task popup, and all of it gone after Stop.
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
const naTela = (p) => p.evaluate(() => {
  const n = document.querySelector('#cuidando'), largo = document.documentElement.clientWidth, b = n?.querySelector('.cg-parar')?.getBoundingClientRect();
  return { visivel: Boolean(n && !n.hidden && n.offsetHeight), embaixoDoTopo: n?.previousElementSibling?.matches('.cv-topo') ?? false, parar: b && { altura: Math.round(b.height), dentro: b.right <= largo && b.left >= 0 }, sobra: document.documentElement.scrollWidth - largo };
});

test('looking after tasks: the strip names them, lists where each one is, the popup says since when, and Stop ends it all', sem, async (t) => {
  const casa = await subir(t), m = {}, p = await pagina(t, casa, m);
  await p.waitForSelector('#cuidando:not([hidden])');
  const v = await naTela(p);
  assert.equal(v.visivel, true); assert.equal(v.embaixoDoTopo, true); assert.equal(v.sobra, 0); assert.equal(v.parar.dentro, true);
  assert.equal(await p.locator('.cg-longo').innerText(), 'Cuidando de #45, #47 e #50');
  assert.equal(await p.locator('.cg-sub').innerText(), 'até entrarem na main e serem testadas');
  assert.equal(await p.locator('.cg-curto').isVisible(), false);
  // Wide screen: the list starts open.
  assert.equal(await p.locator('.cg-abre').getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await p.locator('.cg-lista li').evaluateAll((l) => l.map((li) => [...li.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim()))), [
    ['#45', 'Mandar na main pelo chat PR #318', 'Pronta'],
    ['#47', 'Fotos do QA agrupadas por critério PR #321', 'Indo para a main'],
    ['#50', 'Trocar a conta do Claude no card', 'Reviewer'],
  ]);
  assert.match(await p.locator('.cg-rodape').innerText(), /Liberar para o público continua com você\./);
  await foto(p, 'cuidando-1280');
  await p.locator('.cg-abre').click();
  assert.equal(await p.locator('.cg-lista').isVisible(), false);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.k), 'abre', 'focus stays on the toggle');

  // A rereading with the agent stopped on a task: the dot and the status warn.
  m.dados.cuidando.retidas = { 50: 'repetiu' };
  await reler(p);
  assert.equal(await p.locator('.cg-sub').innerText(), '1 espera você');
  assert.equal(await p.locator('.cg-vivo.espera').count(), 1);

  // The popup tag.
  m.card = { card: { ...tarefas[2], origem: CHAT, agente: 'dev' }, cuidada: { desde: CUIDANDO.concedidaEm }, etapas: [], respostas: 0, tickets: [], eventos: [], comentarios: [], arquivos: {}, criterios: [], perguntas: null };
  await p.locator('.ch-ct').nth(2).click(); await p.waitForSelector('dialog[open] .ta-cuidada');
  assert.match(await p.locator('dialog[open] .ta-cuidada').innerText(), /^Cuidada pelo agente desde \d{2}:\d{2}$/);
  await foto(p, 'tarefa-1280');
  await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('dialog[open]'));

  // Stop failing: the strip stays, with Stop, and says what to do.
  m.responder = (rota) => (rota === '/api/esteira/chat/cuidando/parar' ? { status: 500, corpo: { erro: 'x' } } : null);
  await p.locator('.cg-parar').click();
  await p.waitForSelector('.cg-falha[role=alert]');
  assert.equal(await p.locator('.cg-parar').isEnabled(), true);
  // Stop working: one post for this chat, and the strip and the popup tag are gone.
  m.responder = (rota) => { if (rota === '/api/esteira/chat/cuidando/parar') { delete m.dados.cuidando; m.card.cuidada = null; } return { corpo: { parou: true, cuidando: null } }; };
  await p.locator('.cg-parar').click();
  await p.waitForSelector('#cuidando[hidden]', { state: 'attached' });
  assert.deepEqual(m.posts.filter(([r]) => r === '/api/esteira/chat/cuidando/parar').map(([, c]) => c), [{ conversa: CHAT }, { conversa: CHAT }]);
  await reler(p);
  assert.equal((await naTela(p)).visivel, false);
  await p.locator('.ch-ct').nth(2).click(); await p.waitForSelector('dialog[open] h2');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('dialog[open] .ta-cuidada').count(), 0);
  assert.deepEqual(m.erros, []);
});

for (const [largura, altura, idioma] of [[1280, 800, 'pt'], [390, 844, 'en'], [320, 568, 'pt']]) test(`looking after tasks that stopped or went live: each one says so, and nothing overflows (${largura}, ${idioma})`, sem, async (t) => {
  const casa = await subir(t), m = { dados: dados() };
  Object.assign(m.dados.tarefas[0], { estado: 'conferir', etapa: 'qa', papeis: ['qa'], acao: { tipo: 'conferir' } });
  Object.assign(m.dados.tarefas[1], { estado: 'travou', etapa: 'dev', papeis: ['dev'], indoParaMain: false, acao: { tipo: 'retomar' } });
  Object.assign(m.dados.tarefas[2], { estado: 'travou', papeis: ['dev'], acao: { tipo: 'decidir' } });
  m.dados.cuidando.tarefas.forEach((x, i) => { x.estado = m.dados.tarefas[i].estado; });
  const p = await pagina(t, casa, m, { largura, altura, idioma });
  await p.waitForSelector('#cuidando:not([hidden])');
  if (largura < 761) await p.locator('.cg-abre').click();
  assert.deepEqual(await p.locator('.cg-estado').allInnerTexts(), idioma === 'en' ? ['Live, waiting for you to check it', 'Stuck', 'Waiting for you'] : ['No ar, falta você conferir', 'Travou', 'Esperando você']);
  assert.equal(await p.locator('.cg-sub').innerText(), idioma === 'en' ? '2 wait for you' : '2 esperam você');
  assert.equal((await naTela(p)).sobra, 0);
  await foto(p, `paradas-${largura}-${idioma}`);
  assert.deepEqual(m.erros, []);
});

for (const idioma of ['pt', 'en']) test(`looking after tasks on the phone: short title, Stop in reach, list opens below (${idioma})`, sem, async (t) => {
  const casa = await subir(t), m = {}, p = await pagina(t, casa, m, { largura: 390, altura: 844, idioma });
  await p.waitForSelector('#cuidando:not([hidden])');
  const v = await naTela(p);
  assert.equal(v.sobra, 0); assert.equal(v.parar.dentro, true); assert.ok(v.parar.altura >= 44, `Stop is ${v.parar.altura}px`);
  assert.equal(await p.locator('.cg-curto').innerText(), idioma === 'en' ? 'Looking after 3 tasks' : 'Cuidando de 3 tarefas');
  assert.equal(await p.locator('.cg-parar').innerText(), idioma === 'en' ? 'Stop' : 'Parar');
  assert.equal(await p.locator('.cg-lista').isVisible(), false, 'closed on a small screen');
  await p.locator('.cg-abre').click();
  assert.equal(await p.locator('.cg-lista li').count(), 3);
  if (idioma === 'en') assert.match(await p.locator('.cg-rodape').innerText(), /Releasing to the public stays with you\./);
  await foto(p, `cuidando-390-${idioma}`);
  assert.deepEqual(m.erros, []);
});
