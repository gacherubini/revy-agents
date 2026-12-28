// A link to a chat (?abrir=) older than the list's 20: the page asks the server for that one and opens it. Deleted, another person's or
// nonexistent: the same sentence for all three, on a new chat, never another chat or its content. Real server and database, fake agent.
// Photos: OLD_CHAT_PHOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { encontrarChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { criarConversas } from '../../ops/company/conversations.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { bancoDeTeste, semBanco } from '../../ops/tests/database-fixture.mjs';
import { criarServidor } from './server.mjs';

const CHROME = encontrarChrome(), PHOTOS = process.env.OLD_CHAT_PHOTOS;
const onScreen = { skip: semBanco || !CHROME, timeout: 120_000 };
const ID = (group, n) => `${String(group).repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOT_FOUND = 'Não achei essa conversa. Ela foi apagada ou não é sua.';
const REVY = 1, FINANCE = 2, OTHER_PERSON = ID(3, 1), DELETED = ID(4, 1), DELETED_FINANCE = ID(4, 2), NEVER = ID(5, 1);

let browser;
test.after(async () => { await browser?.close(); });

/** 25 chats of ana's with Revy and 25 with the finance agent (number 1 is the oldest), two deleted ones, and one of bia's. */
async function setUp(t) {
  const db = await bancoDeTeste(t, { migrado: true }), chats = criarConversas(async () => db);
  const root = mkdtempSync(join(tmpdir(), 'old-chat-')); t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(root, 'config'), { recursive: true }); mkdirSync(join(root, 'estado'), { recursive: true }); writeFileSync(join(root, '.env'), '');
  writeFileSync(arquivoPessoas(root), JSON.stringify({ ana: { dono: true }, bia: { dono: true } }));
  writeFileSync(arquivoAgentes(root), JSON.stringify({ agentes: { financas: { nome: 'Finanças', personagem: 'financas', faz: 'Contas', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z' } } }));
  definirSenha(root, 'ana', 'senha-da-ana-123'); definirSenha(root, 'bia', 'senha-da-bia-123');
  const write = async (person, id, text, minutesAgo, agent = null) => {
    await chats.registrar(person, { id, agente: agent, mensagens: [{ role: 'user', texto: text }, { role: 'assistant', texto: `re: ${text}` }] });
    await db.consultar("update conversas set atualizada = now() - $2 * interval '1 minute' where id = $1", [id, minutesAgo]);
  };
  for (let n = 1; n <= 25; n++) { await write('ana', ID(REVY, n), `revy ${n}`, 100 - n); await write('ana', ID(FINANCE, n), `finance ${n}`, 100 - n, 'financas'); }
  await write('ana', DELETED, 'erased secret', 1); await write('ana', DELETED_FINANCE, 'erased secret', 1, 'financas');
  await chats.ocultar('ana', [DELETED, DELETED_FINANCE]);
  await write('bia', OTHER_PERSON, 'secret of hers', 1);
  const agent = { estado: (person) => ({ dono: person ?? 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: 'done', custo: null, uso: null }) };
  const server = criarServidor({ raiz: root, senha: 'x', env: { OPENCODE_API_KEY: 'k' }, agente: agent, conversas: chats, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  const signIn = async (person) => (await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: person, senha: `senha-da-${person}-123` }) })).headers.get('set-cookie').split(';')[0];
  return { url, chats, signIn };
}
async function openPage(t, house, { theme = 'dark' } = {}) {
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', reducedMotion: 'reduce', serviceWorkers: 'block' }); t.after(() => ctx.close());
  const [name, value] = (await house.signIn('ana')).split('=');
  await ctx.addCookies([{ name, value, url: house.url }]);
  await ctx.addInitScript((x) => localStorage.setItem('revy-tema', x), theme);
  const p = await ctx.newPage(); p.setDefaultTimeout(15_000);
  const ready = () => p.locator('#workspace:not(.carregando)').waitFor();
  const go = async (path) => { await p.goto(house.url + path); await ready(); };
  const speeches = () => p.locator('#conversa .cv-msg').allInnerTexts();
  return { p, go, ready, speeches };
}

test('server: the asked chat joins the list only when it is the person\'s, of that agent and not deleted', { skip: semBanco }, async (t) => {
  const { url, signIn } = await setUp(t);
  const ana = await signIn('ana'), bia = await signIn('bia');
  const get = async (path, cookie) => { const r = await fetch(url + path, { headers: { cookie } }); return { status: r.status, text: await r.text() }; };
  const ids = async (path, cookie) => JSON.parse((await get(path, cookie)).text).conversas.map((c) => c.id);
  for (const [base, group] of [['/api/conversas?', REVY], ['/api/conversas?agente=revy&', REVY], ['/api/conversas?agente=financas&', FINANCE]]) {
    const normal = await ids(base, ana); assert.equal(normal.length, 20); assert.ok(!normal.includes(ID(group, 1)));
    assert.deepEqual(await ids(`${base}com=${ID(group, 1)}`, ana), [...normal, ID(group, 1)], 'the oldest comes last, over the 20');
    assert.deepEqual(await ids(`${base}com=${ID(group, 25)}`, ana), normal, 'one already in the list does not repeat');
    for (const id of [OTHER_PERSON, DELETED, DELETED_FINANCE, NEVER, ID(group === REVY ? FINANCE : REVY, 1), "x'--", '']) {
      const r = await get(`${base}com=${encodeURIComponent(id)}`, ana);
      assert.equal(r.status, 200); assert.doesNotMatch(r.text, /secret/); assert.deepEqual(JSON.parse(r.text).conversas.map((c) => c.id), normal, id);
    }
  }
  assert.deepEqual(await ids(`/api/conversas?com=${ID(REVY, 1)}`, bia), [OTHER_PERSON]);
  // One answer for the three: it does not tell a deleted chat from another person's, nor from one that never existed.
  const answers = await Promise.all([DELETED, DELETED_FINANCE, OTHER_PERSON, NEVER].map((id) => get(`/api/conversas?id=${id}`, ana)));
  for (const a of answers) assert.deepEqual(a, answers[3]);
  assert.equal(answers[3].status, 404);
  assert.equal((await get(`/api/conversas?id=${ID(FINANCE, 1)}`, ana)).status, 200);
});

test('screen: link to the oldest of 25 chats opens it, and reloading stays on it', onScreen, async (t) => {
  const house = await setUp(t), { p, go, ready, speeches } = await openPage(t, house);
  for (const [group, agent, name] of [[REVY, '', 'revy'], [FINANCE, 'agente=financas&', 'finance'], [FINANCE, '', 'finance']]) {
    await go(agent || group === REVY ? `/conversa?${agent}` : '/conversa?agente=financas');
    await p.locator(`#historico li[data-id="${ID(group, 24)}"] .hist-abrir`).click();
    await p.locator('.cv-msg.assistant', { hasText: `re: ${name} 24` }).waitFor();
    await go(`/conversa?${agent}abrir=${ID(group, 1)}`);
    assert.deepEqual((await speeches()).map((x) => x.trim().split('\n')[0]), [`${name} 1`, `re: ${name} 1`]);
    assert.equal(await p.locator('#historico .hist-abrir[aria-current="true"]').evaluate((n) => n.closest('li').dataset.id), ID(group, 1));
    assert.ok(await p.locator('#chat-erro').isHidden());
    // Back on the tab, the list is read again: the open chat stays in it.
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(300);
    assert.equal(await p.locator(`#historico li[data-id="${ID(group, 1)}"]`).count(), 1);
    await p.reload(); await ready();
    assert.equal((await speeches()).length, 2, 'F5 brings the same chat');
  }
  // And it goes on: the message sent there goes to that chat.
  await p.fill('#pedido', 'still here?'); const sent = p.waitForRequest((r) => /\/mensagem$/.test(new URL(r.url()).pathname));
  await p.press('#pedido', 'Enter');
  assert.equal((await sent).postDataJSON().conversa, ID(FINANCE, 1));
});

test('screen: the open chat, passed by 20 newer ones, is still there after a reload', onScreen, async (t) => {
  const house = await setUp(t), { p, go, ready, speeches } = await openPage(t, house);
  for (const [group, query, name] of [[REVY, '', 'revy'], [FINANCE, '?agente=financas', 'finance']]) {
    await go(`/conversa${query}`); await p.locator(`#historico li[data-id="${ID(group, 24)}"] .hist-abrir`).click();
    await p.locator('.cv-msg.assistant', { hasText: `re: ${name} 24` }).waitFor();
    // Newer chats arrive from another screen (Telegram, a routine) while this page is closed.
    await p.goto('about:blank');
    for (let n = 1; n <= 20; n++) await house.chats.registrar('ana', { id: ID(group + 5, n), agente: group === FINANCE ? 'financas' : null, mensagens: [{ role: 'user', texto: `newer ${n}` }, { role: 'assistant', texto: 'ok' }] });
    await go(`/conversa${query}`);
    assert.deepEqual((await speeches()).map((x) => x.trim().split('\n')[0]), [`${name} 24`, `re: ${name} 24`]);
    await p.reload(); await ready(); assert.equal((await speeches()).length, 2);
  }
});

test('screen: deleted, another person\'s and nonexistent chat give the same message on a new chat, never the one open before', onScreen, async (t) => {
  const house = await setUp(t);
  for (const theme of ['dark', 'light']) {
    const { p, go, speeches } = await openPage(t, house, { theme });
    for (const query of [`abrir=${DELETED}`, `abrir=${OTHER_PERSON}`, `abrir=${NEVER}`, `agente=financas&abrir=${DELETED_FINANCE}`, `agente=financas&abrir=${OTHER_PERSON}`]) {
      const agent = query.startsWith('agente') ? 'agente=financas' : '', group = agent ? FINANCE : REVY;
      await go(`/conversa?${agent}`);
      await p.locator(`#historico li[data-id="${ID(group, 24)}"] .hist-abrir`).click();
      await p.locator('.cv-msg.assistant').waitFor();
      await go(`/conversa?${query}`);
      assert.equal(await p.locator('#chat-erro').innerText(), NOT_FOUND, query);
      assert.deepEqual(await speeches(), []);
      assert.doesNotMatch(await p.locator('body').innerText(), /secret/);
      // What is typed there starts a new chat: neither the one of the link nor the one open before.
      const current = await p.evaluate((x) => localStorage.getItem(`vb:conversa-atual:ana${x}`), agent ? ':financas' : '');
      assert.ok(current && !query.includes(current) && current !== ID(group, 24), current);
    }
    if (PHOTOS) { mkdirSync(PHOTOS, { recursive: true }); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: join(PHOTOS, `chat-not-found-${theme}.png`) }); }
  }
});

test('screen: with the list read failing, the message does not say the chat was deleted', onScreen, async (t) => {
  const house = await setUp(t), { p, go, speeches } = await openPage(t, house);
  await p.route((u) => u.pathname === '/api/conversas' && u.searchParams.has('com'), (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"erro":"Banco fora"}' }));
  await go(`/conversa?abrir=${ID(REVY, 1)}`);
  assert.equal(await p.locator('#chat-erro').innerText(), 'Não consegui abrir essa conversa agora. Tente de novo.');
  assert.deepEqual(await speeches(), []);
});
