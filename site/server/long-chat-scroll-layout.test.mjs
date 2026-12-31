// A long conversation opens at the end with its 50 newest messages, and older ones load by themselves as the owner scrolls up,
// without the reading position jumping (spec "Long chats load fast, no limit"). Real server, fake agent and database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { validar, MAX_MSGS } from '../../ops/company/conversations.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome();
const FOTOS = process.env.JANELA_FOTOS;
const sem = { skip: !CHROME, timeout: 90_000 };
const T = Date.parse('2026-12-29T20:00:00Z');
const ID = '00000000-0000-4000-8000-000000000053', ZAP = '00000000-0000-4000-8000-000000000054';
let navegador;
test.after(async () => { await navegador?.close(); });

// `n` messages, question and answer in turns, a minute apart; "Pergunta k" / "Resposta k" (k from 1).
const conversaDe = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', texto: i % 2 ? `Resposta ${(i + 1) / 2}` : `Pergunta ${i / 2 + 1}`, quando: T - (n - i) * 60_000 }));

// Like ops/company/conversations.mjs `pagina`: the newest, or before / after / around a message, oldest to newest.
function paginaDe(db, { antes, depois, perto }, n = 50) {
  const k = (mid) => db.findIndex((m) => m.mid === Number(mid));
  const fatia = (de, ate) => db.slice(Math.max(0, de), ate).map((m) => ({ ...m }));
  if (depois) { const i = k(depois); return { mensagens: fatia(i + 1, i + 1 + n), maisAntigas: true, maisNovas: i + 1 + n < db.length }; }
  if (perto) { const i = k(perto), de = i - n / 2; return { mensagens: fatia(de, i + n / 2), maisAntigas: de > 0, maisNovas: i + n / 2 < db.length }; }
  const ate = antes ? k(antes) : db.length;
  return { mensagens: fatia(ate - n, ate), maisAntigas: ate - n > 0, maisNovas: Boolean(antes) };
}

async function abrir(t, { n = 300, zap = 0, largura = 1280, altura = 800 } = {}) {
  let proximo = 1;
  const db = conversaDe(n).map((m) => ({ ...m, mid: proximo++ })), dbZap = conversaDe(zap).map((m) => ({ ...m, mid: proximo++ }));
  const gravar = (...ms) => { for (const m of ms) db.push({ ...m, mid: proximo++ }); };
  const raiz = await mkdtemp(join(tmpdir(), 'conversa-janela-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: {} }));
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { vendas: { nome: 'Vendas', personagem: 'vendas', faz: 'Acha clientes', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z' } } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const salvos = [], paginas = [];
  const agente = { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, mensagemNoMeio: () => ({ entregue: false }), enviar: async () => ({ mensagem: 'feito', custo: null, uso: null }) };
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [] };
  const daLista = (lista) => lista.slice(-MAX_MSGS).map((m) => ({ ...m }));
  const conversas = { donaDe: async () => 'ana', registrar: async () => ({}), ocultar: async () => ({ ocultas: 0 }),
    daPessoa: async (id) => (id === ID ? { id, agente: 'vendas' } : id === ZAP && zap ? { id, agente: null, canal: 'telegram' } : null),
    salvar: async (q, c) => { validar(c); salvos.push(c); return { id: c.id, quando: new Date(T).toISOString() }; },
    pagina: async (q, id, o) => { paginas.push({ id, ...o }); return id === ID ? paginaDe(db, o) : id === ZAP ? paginaDe(dbZap, o) : null; },
    listar: async (q, o = {}) => (o.agente === 'vendas' ? [{ id: ID, titulo: 'Conversa longa', agente: 'vendas', quando: new Date(T).toISOString(), mensagens: daLista(db) }]
      : zap && !o.agente ? [{ id: ZAP, titulo: 'Telegram', canal: 'telegram', quando: new Date(T).toISOString(), mensagens: daLista(dbZap) }] : []) };
  const s = criarServidor({ raiz, senha: 'x', agora: () => T, env: { OPENCODE_API_KEY: 'k' }, agente, claudeCode, conversas, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url }]);
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', (x) => erros.push(x.message));
  await p.addInitScript(([id, zapId]) => { localStorage.setItem('vb:conversa-atual:ana:vendas', id); if (zapId) localStorage.setItem('vb:conversa-atual:ana', zapId); }, [ID, zap ? ZAP : null]);
  const turno = { texto: null, vivo: false };
  await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: turno.vivo ? [{ conversa: ID, texto: turno.texto, agente: 'vendas', desde: T }] : [] } }));
  await p.route('**/api/agente/passos**', (x) => x.fulfill({ json: { pos: 0, eventos: [] } }));
  const ir = async (caminho = '/conversa?agente=vendas') => { await p.goto(url + caminho); await p.locator('#workspace:not(.carregando)').waitFor(); };
  return { p, erros, salvos, paginas, db, gravar, turno, ir };
}
const falas = (p) => p.locator('#conversa > .cv-msg:not(.digitando) .cv-corpo').evaluateAll((l) => l.map((x) => x.innerText.trim().split('\n').at(-1)));
const contar = (p) => p.locator('#conversa > .cv-msg:not(.digitando)').count();
// The message in view at the top and where it is: after older ones come in above, it must be at the same height.
// `texto`: that message's height now (the one that was in view).
const emVista = (p, texto = null) => p.evaluate((texto) => {
  const c = document.getElementById('conversa'), topo = c.getBoundingClientRect().top, msgs = [...c.querySelectorAll(':scope > .cv-msg')];
  const m = texto ? msgs.find((x) => x.querySelector('.cv-corpo')?.innerText.trim() === texto) : msgs.find((x) => x.getBoundingClientRect().bottom > topo + 1);
  return { texto: m?.querySelector('.cv-corpo')?.innerText.trim(), y: Math.round(m?.getBoundingClientRect().top - topo) };
}, texto);
const aoTopo = (p) => p.evaluate(() => { document.getElementById('conversa').scrollTop = 0; });
const foto = async (p, nome) => { if (!FOTOS) return; mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, nome) }); };

test('5,000 messages: opens at the end with the 50 newest, the last one in view', sem, async (t) => {
  const r = await abrir(t, { n: 5000 });
  await r.ir();
  await r.p.getByText('Resposta 2500', { exact: true }).waitFor();
  assert.equal(await contar(r.p), 50);
  assert.equal((await falas(r.p))[0], 'Pergunta 2476');
  assert.ok(await r.p.evaluate(() => { const c = document.getElementById('conversa'); return c.scrollHeight - c.scrollTop - c.clientHeight < 2; }), 'at the end');
  assert.deepEqual(r.erros, []);
});

for (const [nome, ancora] of [['browser anchoring', true], ['no browser anchoring (Safari before 27)', false]]) {
  test(`scrolling up loads older pages to the first message, one at a time, the position kept (${nome})`, sem, async (t) => {
    const r = await abrir(t, { n: 300 });
    await r.ir();
    if (!ancora) await r.p.evaluate(() => { document.getElementById('conversa').style.overflowAnchor = 'none'; });
    await r.p.getByText('Resposta 150', { exact: true }).waitFor();
    for (let pagina = 1; pagina < 6; pagina++) {
      const antes = await contar(r.p);
      await aoTopo(r.p);
      const visto = await emVista(r.p);
      await r.p.waitForFunction((n) => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length > n, antes);
      await r.p.waitForTimeout(150);
      assert.deepEqual(await emVista(r.p, visto.texto), visto, `page ${pagina}: the message in view did not move`);
    }
    await aoTopo(r.p);
    await r.p.getByText('Pergunta 1', { exact: true }).waitFor();
    await r.p.waitForTimeout(300);
    const todas = await falas(r.p);
    assert.deepEqual(todas, Array.from({ length: 300 }, (_, i) => (i % 2 ? `Resposta ${(i + 1) / 2}` : `Pergunta ${i / 2 + 1}`)), 'all, in order, none twice');
    const antigas = r.paginas.filter((x) => x.antes);
    assert.equal(antigas.length, 5, 'one read per page');
    assert.equal(new Set(antigas.map((x) => x.antes)).size, 5, 'no page asked twice');
    assert.equal(await r.p.locator('.cv-carga:not([hidden])').count(), 0, 'no sign at the very first message');
    assert.deepEqual(r.erros, []);
  });
}

test('the loading sign shows while older ones come, and a failed page offers "Try again"', sem, async (t) => {
  const r = await abrir(t, { n: 300 });
  let segurar = null, falhar = true;
  await r.p.route('**/api/conversas/mensagens**', async (x) => {
    if (!new URL(x.request().url()).searchParams.get('antes')) return x.continue();
    if (falhar) { falhar = false; await new Promise((ok) => { segurar = ok; }); return x.fulfill({ status: 503, json: { erro: 'Banco fora do ar.' } }); }
    return x.continue();
  });
  await r.ir();
  await r.p.getByText('Resposta 150', { exact: true }).waitFor();
  await aoTopo(r.p);
  await r.p.locator('.cv-carga', { hasText: 'Carregando mensagens antigas' }).waitFor();
  await foto(r.p, 'carregando.png');
  segurar();
  await r.p.locator('.cv-carga', { hasText: 'Não deu para carregar as mensagens antigas.' }).waitFor();
  await foto(r.p, 'erro.png');
  assert.equal(await contar(r.p), 50, 'nothing came in');
  await r.p.locator('.cv-carga').getByRole('button', { name: 'Tentar de novo' }).click();
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length === 100);
  assert.equal(await r.p.getByText('Não deu para carregar').count(), 0);
  assert.deepEqual(r.erros, []);
});

test('a reply arriving while the owner reads at the top does not pull the conversation down', sem, async (t) => {
  const r = await abrir(t, { n: 300 });
  Object.assign(r.turno, { texto: 'e agora?', vivo: true });
  await r.ir();
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.mouse.move(640, 300);
  await r.p.mouse.wheel(0, -50_000);
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length > 51);
  await r.p.waitForTimeout(300);
  const visto = await emVista(r.p);
  r.gravar({ role: 'user', texto: 'e agora?' }, { role: 'assistant', texto: 'Agora é a vez do teste.' });
  r.turno.vivo = false;
  await r.p.locator('.cv-msg.assistant', { hasText: 'Agora é a vez do teste.' }).waitFor({ state: 'attached' });
  await r.p.waitForTimeout(500);
  assert.deepEqual(await emVista(r.p, visto.texto), visto, 'the position stays');
  assert.deepEqual(r.erros, []);
});

test('opening at an old message shows the messages around it, and more load up and down', sem, async (t) => {
  const r = await abrir(t, { n: 5000 });
  const alvo = r.db[2499]; // "Resposta 1250"
  await r.ir(`/conversa?agente=vendas&abrir=${ID}&mensagem=${alvo.mid}`);
  await r.p.locator('.cv-msg.cv-alvo', { hasText: 'Resposta 1250' }).waitFor();
  assert.ok(await r.p.locator('.cv-msg.cv-alvo').isVisible());
  const vistas = await falas(r.p);
  assert.equal(vistas.length, 50);
  assert.ok(vistas.includes('Pergunta 1238') && vistas.includes('Pergunta 1262'), vistas.join(','));
  await r.p.locator('#rolar-fim', { hasText: 'Ir para o fim' }).waitFor();
  await foto(r.p, 'mensagem.png');
  // Down: the newer ones come at the end.
  await r.p.evaluate(() => { const c = document.getElementById('conversa'); c.scrollTop = c.scrollHeight; });
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length >= 100);
  // Up: the older ones come on top.
  await aoTopo(r.p);
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length >= 150);
  const todas = await falas(r.p);
  const k = todas.indexOf('Resposta 1250');
  assert.deepEqual(todas.slice(k - 1, k + 2), ['Pergunta 1250', 'Resposta 1250', 'Pergunta 1251']);
  assert.equal(new Set(todas).size, todas.length, 'none twice');
  // "Go to latest" opens the end.
  await r.p.locator('#rolar-fim').click();
  await r.p.getByText('Resposta 2500', { exact: true }).waitFor();
  assert.equal(await contar(r.p), 50);
  assert.deepEqual(r.erros, []);
});

test('export downloads every message of a long conversation, with no notice about a missing start', sem, async (t) => {
  const r = await abrir(t, { n: 600 });
  await r.ir();
  await r.p.getByText('Resposta 300', { exact: true }).waitFor();
  const baixa = r.p.waitForEvent('download');
  await r.p.locator(`.hist-item[data-id="${ID}"] .hist-export`).evaluate((b) => b.click());
  const arquivo = await (await baixa).createReadStream();
  let texto = ''; for await (const parte of arquivo) texto += parte;
  assert.equal(texto.split('\n## ').length - 1, 600);
  assert.ok(texto.indexOf('Pergunta 1\n') < texto.indexOf('Resposta 1\n') && texto.indexOf('Resposta 299\n') < texto.indexOf('Resposta 300\n'));
  assert.doesNotMatch(texto, /últimas|Only the last/);
  assert.deepEqual(r.erros, []);
});
test('a Telegram conversation opens with the 50 newest and loads older ones, still read-only', sem, async (t) => {
  const r = await abrir(t, { n: 4, zap: 300 });
  await r.ir('/conversa');
  await r.p.getByText('Resposta 150', { exact: true }).waitFor();
  assert.equal(await contar(r.p), 50);
  await aoTopo(r.p);
  await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length === 100);
  assert.equal(r.paginas.at(-1).id, ZAP);
  assert.equal(r.salvos.length, 0, 'nothing saved from a messenger chat');
  assert.deepEqual(r.erros, []);
});

for (const [largura, altura] of [[1280, 800], [390, 844]]) {
  test(`at ${largura}x${altura} the loading sign is in the project font, served by the dashboard`, sem, async (t) => {
    const r = await abrir(t, { n: 300, largura, altura });
    let soltar = null;
    await r.p.route('**/api/conversas/mensagens**', async (x) => { if (new URL(x.request().url()).searchParams.get('antes')) await new Promise((ok) => { soltar = ok; }); return x.continue(); });
    await r.ir();
    await r.p.getByText('Resposta 150', { exact: true }).waitFor();
    await foto(r.p, `conversa-${largura}.png`);
    await aoTopo(r.p);
    await r.p.locator('.cv-carga', { hasText: 'Carregando mensagens antigas' }).waitFor();
    await r.p.evaluate(() => document.fonts.ready);
    assert.match(await r.p.locator('.cv-carga').evaluate((el) => getComputedStyle(el).fontFamily), /^Figtree/);
    assert.equal(await r.p.evaluate(() => [...document.fonts].some((f) => f.family.replace(/["']/g, '') === 'Figtree' && f.status === 'loaded')), true);
    assert.equal(await r.p.evaluate(() => document.fonts.check('13px Figtree')), true);
    await foto(r.p, `carregando-${largura}.png`);
    soltar();
    await r.p.waitForFunction(() => document.querySelectorAll('#conversa > .cv-msg:not(.digitando)').length === 100);
    assert.deepEqual(r.erros, []);
  });
}
