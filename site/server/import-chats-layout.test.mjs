// "Import chats" in the chat list: the file of a ChatGPT or Claude export, with invented chats, becomes chats of the open agent. Real server
// and database, fake agent. Photos: OLD_CHAT_PHOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { criarConversas } from '../../ops/company/conversations.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { bancoDeTeste, semBanco } from '../../ops/tests/database-fixture.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), PHOTOS = process.env.OLD_CHAT_PHOTOS;
const onScreen = { skip: semBanco || !CHROME, timeout: 120_000 };
let browser;
test.after(async () => { await browser?.close(); });

async function openPage(t, { theme = 'dark', width = 1280, height = 800, path = '/conversa' } = {}) {
  const db = await bancoDeTeste(t, { migrado: true }), chats = criarConversas(async () => db);
  const root = mkdtempSync(join(tmpdir(), 'import-chats-')); t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(root, 'config'), { recursive: true }); mkdirSync(join(root, 'estado'), { recursive: true }); writeFileSync(join(root, '.env'), '');
  writeFileSync(arquivoPessoas(root), JSON.stringify({ ana: { dono: true } }));
  writeFileSync(arquivoAgentes(root), JSON.stringify({ agentes: { financas: { nome: 'Finanças', personagem: 'financas', faz: 'Contas', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z' } } }));
  definirSenha(root, 'ana', 'senha-da-ana-123');
  const agent = { estado: (person) => ({ dono: person ?? 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: 'done', custo: null, uso: null }) };
  const server = criarServidor({ raiz: root, senha: 'x', env: { OPENCODE_API_KEY: 'k' }, agente: agent, conversas: chats, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  const cookie = (await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) })).headers.get('set-cookie').split(';')[0];
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'pt-BR', reducedMotion: 'reduce', serviceWorkers: 'block' }); t.after(() => ctx.close());
  const [name, value] = cookie.split('=');
  await ctx.addCookies([{ name, value, url }]);
  await ctx.addInitScript((x) => localStorage.setItem('revy-tema', x), theme);
  const p = await ctx.newPage(), errors = []; p.setDefaultTimeout(15_000); p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(url + path); await p.locator('#workspace:not(.carregando)').waitFor();
  const open = async () => { if (width < 800) await p.getByRole('button', { name: /menu/i }).first().click(); await p.locator('#hist-import').click(); };
  const photo = async (what) => { if (!PHOTOS) return; mkdirSync(PHOTOS, { recursive: true }); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: join(PHOTOS, `import-${what}-${theme}-${width}.png`) }); };
  return { p, url, chats, errors, open, photo, w: p.getByRole('dialog', { name: 'Importar conversas' }), listed: () => p.locator('#historico .hist-titulo').allInnerTexts() };
}

const at = (day, minute = 0) => Date.parse(`2026-0${day}-10T10:00:00Z`) / 1000 + minute * 60;
function chatGpt(id, title, month, count = 2) {
  const mapping = {};
  for (let i = 0; i < count; i++) mapping[`m${i}`] = { id: `m${i}`, parent: i ? `m${i - 1}` : null, message: { author: { role: i % 2 ? 'assistant' : 'user' }, create_time: at(month, i), content: { content_type: 'text', parts: [`${title} ${i}`] } } };
  return { conversation_id: id, title, create_time: at(month), update_time: at(month, count), current_node: `m${count - 1}`, mapping };
}
const claude = [{ uuid: 'k1', name: 'Viagem ao Porto', created_at: '2026-04-10T10:00:00Z', updated_at: '2026-04-10T10:05:00Z', chat_messages: [
  { uuid: 'a', sender: 'human', text: 'Como chego?', created_at: '2026-04-10T10:00:00Z' }, { uuid: 'b', sender: 'assistant', text: 'De trem. <img src=x onerror="window.ran=1">', created_at: '2026-04-10T10:01:00Z' }] }];
const json = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const zip = (name, files) => ({ name, mimeType: 'application/zip', buffer: Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([n, d]) => [n, strToU8(JSON.stringify(d))])))) });

test('screen: a ChatGPT file in parts; the chosen chats come in on their own dates, a long one whole, and a second time adds nothing', onScreen, async (t) => {
  const { p, chats, errors, open, w, listed } = await openPage(t);
  const file = zip('export.zip', { 'conversations-000.json': [chatGpt('c1', 'Horta', 3, 230), chatGpt('c2', 'Receita de pão', 5)], 'conversations-001.json': [chatGpt('c3', 'Não quero', 6)], 'user.json': { email: 'x' } });
  const load = async (titles) => {
    await open(); await w.locator('input[type=file]').setInputFiles(file); await w.locator('.imp-name').first().waitFor();
    assert.deepEqual(await w.locator('.imp-name').allTextContents(), ['Não quero', 'Receita de pão', 'Horta']);
    for (const title of titles) await w.getByRole('checkbox', { name: title }).check();
    await w.getByRole('button', { name: `Importar ${titles.length} conversas` }).click();
    await w.waitFor({ state: 'detached' });
    await p.locator('#historico .hist-item').nth(1).waitFor();
  };
  for (let i = 0; i < 2; i++) {
    await load(['Horta', 'Receita de pão']);
    assert.deepEqual(await listed(), ['Receita de pão', 'Horta']);
    const mine = await chats.listar('ana', { semMensagens: true });
    assert.deepEqual(mine.map((c) => c.quando), [at(5, 2), at(3, 230)].map((s) => new Date(s * 1000).toISOString()));
    let all = [], page; do { page = await chats.pagina('ana', mine[1].id, { antes: all[0]?.mid ?? null, limite: 100 }); all = [...page.mensagens, ...all]; } while (page.maisAntigas);
    assert.deepEqual(all.map((m) => m.texto), Array.from({ length: 230 }, (_, n) => `Horta ${n}`));
  }
  // The chat goes on, and keeps the name it came with.
  await p.locator('#historico .hist-abrir', { hasText: 'Horta' }).click(); await p.locator('.cv-msg.assistant', { hasText: 'Horta 229' }).waitFor();
  await p.fill('#pedido', 'E agora?'); await p.press('#pedido', 'Enter');
  await p.locator('.cv-msg.assistant', { hasText: 'done' }).waitFor();
  await p.waitForFunction(() => !window.painelOcupado());
  assert.equal((await chats.listar('ana', { semMensagens: true }))[0].titulo, 'Horta');
  assert.deepEqual(errors, []);
});

test('screen: one Claude chat opens when it comes in, its text is only text, and it stays with the open agent', onScreen, async (t) => {
  const { p, chats, open, w } = await openPage(t, { path: '/conversa?agente=financas' });
  await open(); await w.locator('input[type=file]').setInputFiles(json('conversations.json', claude));
  await w.getByRole('checkbox', { name: 'Viagem ao Porto' }).check(); await w.getByRole('button', { name: 'Importar 1 conversa' }).click();
  await p.locator('.cv-msg.assistant', { hasText: 'De trem. <img src=x' }).waitFor();
  assert.equal(await p.evaluate(() => window.ran), undefined);
  assert.deepEqual([(await chats.listar('ana', { agente: 'financas' })).length, (await chats.listar('ana', { agente: 'revy' })).length], [1, 0]);
});

test('screen: another file says so, a failed save keeps the rest chosen, and the filter and "All" act on what is shown', onScreen, async (t) => {
  const { p, chats, open, w } = await openPage(t), status = w.getByRole('status');
  await open();
  for (const [file, says] of [[json('x.json', { a: 1 }), /Não achei conversas/], [{ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('no zip') }, /Não achei conversas/], [zip('x.zip', { 'user.json': {} }), /Não achei conversas/], [json('x.json', []), /nenhuma conversa/]]) {
    await w.locator('input[type=file]').setInputFiles(file); await status.filter({ hasText: says }).waitFor();
  }
  await w.locator('input[type=file]').setInputFiles(json('conversations.json', [chatGpt('c1', 'Pão de queijo', 5), chatGpt('c2', 'Horta', 4), chatGpt('c3', 'Pão francês', 3)]));
  await w.getByRole('searchbox').fill('pao'); await w.getByRole('checkbox', { name: 'Todas' }).check();
  let saves = 0;
  await p.route('**/api/conversas/salvar', (r) => (++saves === 2 ? r.fulfill({ status: 500, json: { erro: 'Disco cheio.' } }) : r.continue()));
  await w.getByRole('button', { name: 'Importar 2 conversas' }).click();
  await status.filter({ hasText: 'Parei em 2 de 2: Disco cheio.' }).waitFor();
  await w.getByRole('button', { name: 'Importar 1 conversa' }).click(); await w.waitFor({ state: 'detached' });
  assert.deepEqual((await chats.listar('ana', { semMensagens: true })).map((c) => c.titulo), ['Pão de queijo', 'Pão francês']);
});

test('screen: the window fits a phone and a desktop, in both themes', onScreen, async (t) => {
  for (const [theme, width, height] of [['dark', 1280, 800], ['light', 390, 844], ['light', 1280, 800], ['dark', 390, 844]]) {
    const { p, open, photo, w } = await openPage(t, { theme, width, height });
    await open(); await photo('file');
    await w.locator('input[type=file]').setInputFiles(json('conversations.json', ['Horta na varanda', 'Receita de pão sem fermento para o fim de semana com a família inteira', 'Plano de estudos', ...Array.from({ length: 40 }, (_, i) => `Conversa ${i}`)].map((name, i) => chatGpt(`c${i}`, name, 9 - (i % 8), 2 + i))));
    await w.locator('.imp-list input').nth(1).check(); await photo('choose');
    for (const part of [w, w.locator('.imp-go')]) { const b = await part.boundingBox(); assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, JSON.stringify(b)); }
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
});
