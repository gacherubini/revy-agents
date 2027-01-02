// The unsent message of each chat (site/public/drafts.mjs) on the real page: comes back on return, reload, New chat, another agent and
// another screen; is erased on send; is never another person's. Real server, fake agent and chats.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { publica } from '../../ops/approval/approval.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), onScreen = { skip: !CHROME, timeout: 120_000 };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-12-28T12:00:00Z');
const chat = (n, text, agente = null) => ({ id: ID(n), titulo: text, agente, quando: new Date(NOW - n * 60_000).toISOString(), mensagens: [{ role: 'user', texto: text }, { role: 'assistant', texto: `re: ${text}` }] });
const PDF = { name: 'price list.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };

const until = async (r, f) => { for (let i = 0; i < 100 && !f(); i++) await r.p.waitForTimeout(50); assert.ok(f(), String(f)); };

let browser;
test.after(async () => { await browser?.close(); });

async function setUp(t, { init } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'chat-drafts-')); t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(root, 'config'), { recursive: true }); mkdirSync(join(root, 'estado'), { recursive: true }); writeFileSync(join(root, '.env'), '');
  writeFileSync(arquivoPessoas(root), JSON.stringify({ ana: { dono: true }, bia: { dono: true } }));
  writeFileSync(arquivoAgentes(root), JSON.stringify({ agentes: { financas: { nome: 'Finanças', personagem: 'financas', faz: 'Contas', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z' } } }));
  definirSenha(root, 'ana', 'senha-da-ana-123'); definirSenha(root, 'bia', 'senha-da-bia-123');
  const world = { sent: [], reply: async () => ({ mensagem: 'done', custo: null, uso: null }), chats: { ana: [chat(1, 'first'), chat(2, 'second'), chat(3, 'accounts', 'financas')], bia: [] } };
  const agent = { estado: (person) => ({ dono: person ?? 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async (a) => { world.sent.push(a); return world.reply(a); } };
  const claudeCode = { estado: async () => ({ estado: 'expirou', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async (a) => { world.sent.push(a); return { mensagem: 'done', modelo: 'claude-code' }; } };
  const chats = { ocultar: async (p, ids) => ({ ocultas: ids.length }), renomear: async () => ({}), registrar: async () => ({}), salvar: async (p, c) => ({ id: c.id, quando: new Date(NOW).toISOString() }),
    donaDe: async (id) => Object.keys(world.chats).find((p) => world.chats[p].some((c) => c.id === id)) ?? null,
    daPessoa: async (id, p) => { const c = world.chats[p]?.find((x) => x.id === id); return c ? { id, agente: c.agente } : null; },
    listar: async (p, { agente = null } = {}) => world.chats[p].filter((c) => c.agente === (agente === 'revy' ? null : agente)) };
  const server = criarServidor({ raiz: root, senha: 'x', agora: () => NOW, env: { OPENCODE_API_KEY: 'k' }, agente: agent, claudeCode, conversas: chats, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }));
  const url = `http://127.0.0.1:${server.address().port}`;
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', reducedMotion: 'reduce', serviceWorkers: 'block' }); t.after(() => ctx.close());
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage(), errors = []; p.setDefaultTimeout(15_000); p.on('pageerror', (e) => errors.push(e.message));
  const signIn = async (person) => {
    const r = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: person, senha: `senha-da-${person}-123` }) });
    const [name, value] = r.headers.get('set-cookie').split(';')[0].split('='); await ctx.addCookies([{ name, value, url }]);
  };
  await signIn('ana');
  const ready = () => p.locator('#workspace:not(.carregando)').waitFor();
  const go = async (path = '/conversa') => { await p.goto(url + path); await ready(); };
  const open = async (n) => { await p.locator(`#historico li[data-id="${ID(n)}"] .hist-abrir`).click(); await p.locator(`#historico li[data-id="${ID(n)}"] .hist-abrir[aria-current="true"]`).waitFor(); };
  const field = () => p.inputValue('#pedido'), files = () => p.locator('#anexos .cv-arquivo-nome').allInnerTexts();
  const newChat = () => p.locator('#sb-nova, .sb-nova').first().click();
  const attach = async () => { await p.setInputFiles('#arquivo', PDF); await p.locator('#anexos .ok').waitFor(); };
  const stored = () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('vb:draft:')));
  return { p, ctx, url, world, errors, signIn, ready, go, open, field, files, newChat, attach, stored };
}

test('text, skill and files come back on return and reload; two chats keep two drafts', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await p.route('**/api/skills/lista', (x) => x.fulfill({ json: { skills: [{ nome: 'notes', titulo: 'Notes', descricao: 'Takes notes' }] } }));
  await r.go(); await r.open(1);
  await p.fill('#pedido', '/notes'); await p.press('#pedido', 'Enter'); await p.locator('#chip-skill:not([hidden])').waitFor();
  await p.fill('#pedido', 'long request\nin two lines'); await r.attach();
  await r.open(2);
  assert.equal(await r.field(), ''); assert.deepEqual(await r.files(), []); assert.ok(await p.locator('#chip-skill').isHidden());
  await p.fill('#pedido', 'the other one');
  const first = async (when) => {
    assert.equal(await r.field(), 'long request\nin two lines', when); assert.deepEqual(await r.files(), ['price-list.pdf'], when);
    assert.equal(await p.locator('#chip-skill span').innerText(), '/notes', when); assert.ok(await p.locator('#enviar').isEnabled(), when);
  };
  await r.open(1); await first('return');
  await p.reload(); await r.ready(); await first('reload');
  await r.open(2); assert.equal(await r.field(), 'the other one');
  // Emptied by hand: no draft left behind.
  await p.fill('#pedido', ''); await r.open(1); await r.open(2); assert.equal(await r.field(), ''); assert.equal((await r.stored()).length, 1);
  // What came back goes out whole, and only once.
  await r.open(1); await p.locator('#enviar').click(); await p.locator('.cv-msg.assistant', { hasText: 'done' }).waitFor();
  assert.match(r.world.sent[0].texto, /long request/); assert.equal(r.world.sent[0].anexos?.length, 1);
  assert.deepEqual(await r.stored(), []);
  await p.reload(); await r.ready(); assert.equal(await r.field(), ''); assert.deepEqual(await r.files(), []);
  assert.deepEqual(r.errors, []);
});

test('New chat, another agent and another screen', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await r.go(); await r.open(1); await p.fill('#pedido', 'in the first');
  await r.newChat(); assert.equal(await r.field(), '');
  // The chat not started yet has one draft per agent: New chat again, or coming back to it, brings it.
  await p.fill('#pedido', 'not started'); await r.newChat(); assert.equal(await r.field(), 'not started');
  await r.open(1); assert.equal(await r.field(), 'in the first');
  await r.go('/conversa?agente=financas'); assert.equal(await r.field(), '');
  await r.open(3); await p.fill('#pedido', 'for the accounts');
  await p.goto(`${r.url}/rotinas`);
  await r.go('/conversa?agente=financas'); assert.equal(await r.field(), 'for the accounts');
  await r.go('/conversa'); assert.equal(await r.field(), 'in the first');
  await r.go('/conversa?nova=1'); assert.equal(await r.field(), 'not started');
  // Sent: the chat now exists and what is typed next is its draft, not the next new chat's.
  await p.press('#pedido', 'Enter'); await p.locator('.cv-msg.assistant', { hasText: 'done' }).waitFor();
  await p.fill('#pedido', 'and then'); await r.newChat(); assert.equal(await r.field(), '');
  assert.deepEqual(r.errors, []);
});

test('creating a skill has its own draft, apart from the new chat, and does not lose what another screen brought', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await r.go('/conversa?nova=1'); await p.fill('#pedido', 'not started');
  await r.go('/conversa?criar=skill'); assert.equal(await r.field(), ''); await p.fill('#pedido', 'when to use it');
  await r.newChat(); assert.equal(await r.field(), 'not started');
  await r.go('/conversa?criar=skill'); assert.equal(await r.field(), 'when to use it');
  await p.evaluate(() => sessionStorage.setItem('revy-skill-nova', JSON.stringify({ nome: 'notes', faz: 'takes notes' })));
  await r.go('/conversa?criar=skill'); assert.equal(await r.field(), 'takes notes\nwhen to use it');
  await r.go('/conversa?nova=1'); assert.equal(await r.field(), 'not started');
});

test('another person on the same browser never sees it; the first one finds it again', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await r.go('/conversa?nova=1'); await p.fill('#pedido', 'only mine'); await r.attach();
  await r.signIn('bia'); await r.go('/conversa?nova=1');
  assert.equal(await r.field(), ''); assert.deepEqual(await r.files(), []); assert.doesNotMatch(await p.locator('body').innerText(), /only mine/);
  await p.fill('#pedido', 'hers'); await r.signIn('ana'); await r.go('/conversa?nova=1');
  assert.equal(await r.field(), 'only mine'); assert.deepEqual(await r.files(), ['price-list.pdf']);
});

test('storage refusing writes: typing, switching and sending go on', onScreen, async (t) => {
  const r = await setUp(t, { init: () => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('vb:draft:')) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; } }), { p } = r;
  await r.go(); await r.open(1); await p.fill('#pedido', 'one'); await r.open(2); await p.fill('#pedido', 'two');
  await p.press('#pedido', 'Enter'); await p.locator('.cv-msg.assistant', { hasText: 'done' }).waitFor();
  assert.match(r.world.sent[0].texto, /two$/); assert.equal(await r.field(), ''); assert.deepEqual(r.errors, []);
});

test('deleted chat: its draft leaves with it, and Undo keeps it', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  const remove = async () => { const li = p.locator(`#historico li[data-id="${ID(1)}"]`); await li.hover(); await li.locator('.hist-apagar').click(); };
  await r.go(); await r.open(1); await p.fill('#pedido', 'mine'); await remove();
  assert.equal(await r.field(), '');
  await p.getByRole('button', { name: 'Desfazer' }).click(); await r.open(1); assert.equal(await r.field(), 'mine');
  await remove(); await p.waitForRequest((q) => q.url().endsWith('/api/conversas/ocultar')); await p.waitForTimeout(100);
  assert.deepEqual(await r.stored(), []);
});

test('a message that failed while another chat was open returns ahead of what was typed after it, and both survive a reload', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  // The Claude account is signed out when the page asks: the send waits for the check, and is refused after the person left the chat.
  Object.assign(r.world.chats.ana[0], { modelo: 'claude-code' });
  let answer; const held = new Promise((ok) => { answer = ok; });
  await p.route('**/api/claude-code/estado', async (x) => { await held; await x.fulfill({ json: { estado: 'expirou', dica: '' } }); });
  await r.go(); await r.open(1); await p.fill('#pedido', 'refused'); await r.attach(); await p.press('#pedido', 'Enter');
  await p.locator('.cv-msg.user', { hasText: 'refused' }).waitFor();
  await p.fill('#pedido', 'typed after'); await r.open(2); assert.equal(await r.field(), '');
  answer(); await p.waitForResponse('**/api/claude-code/estado'); await p.waitForTimeout(200);
  assert.equal(await r.field(), '', 'nothing lands on the chat now open');
  await r.open(1); assert.equal(await r.field(), 'refused\ntyped after'); assert.deepEqual(await r.files(), ['price-list.pdf']);
  assert.equal(await p.locator('.cv-msg.user', { hasText: 'refused' }).count(), 0, 'not in the chat too');
  await r.open(2); await r.open(1); assert.equal(await r.field(), 'refused\ntyped after', 'it does not repeat');
  await p.reload(); await r.ready(); assert.equal(await r.field(), 'refused\ntyped after'); assert.deepEqual(await r.files(), ['price-list.pdf']);
  assert.equal(r.world.sent.length, 0);
});

test('a first message refused after the person left the new chat waits in New chat, with what was typed after it', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  let answer; const held = new Promise((ok) => { answer = ok; });
  await p.route('**/api/claude-code/estado', async (x) => { await held; await x.fulfill({ json: { estado: 'expirou', dica: '' } }); });
  Object.assign(r.world.chats.ana[0], { modelo: 'claude-code' });
  await r.go('/conversa?nova=1'); await p.evaluate(() => { const s = document.querySelector('#escolher-modelo'), o = [...s.options].find((x) => x.value === 'claude-code'); o.disabled = false; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.fill('#pedido', 'first message'); await p.press('#pedido', 'Enter'); await p.locator('.cv-msg.user', { hasText: 'first message' }).waitFor();
  await p.fill('#pedido', 'typed after'); await r.open(2); answer(); await p.waitForResponse('**/api/claude-code/estado'); await p.waitForTimeout(200);
  assert.equal(await r.field(), ''); await p.reload(); await r.ready();
  await r.newChat(); assert.equal(await r.field(), 'first message\ntyped after'); assert.equal((await r.stored()).length, 1); assert.equal(r.world.sent.length, 0);
});

test('a file still uploading when the chat is left: the page says it was not kept', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await p.route('**/api/arquivos/enviar', () => {}); await r.go(); await r.open(1);
  await p.fill('#pedido', 'with a file'); await p.setInputFiles('#arquivo', PDF); await p.locator('#anexos .enviando').waitFor(); await r.open(2);
  await p.getByText('Um arquivo ainda estava subindo e não ficou guardado.').waitFor();
  await r.open(1); assert.equal(await r.field(), 'with a file'); assert.deepEqual(await r.files(), []);
});

test('a recording transcribed after the chat was left goes to that chat, not to the one now open', onScreen, async (t) => {
  const r = await setUp(t, { init: () => {
    // The page opens the recording to send it as WAV, so this one is a real sound: 100 samples, not all silent.
    const wav = new DataView(new ArrayBuffer(244)), word = (at, x) => [...x].forEach((c, k) => wav.setUint8(at + k, c.charCodeAt(0)));
    word(0, 'RIFF'); wav.setUint32(4, 236, true); word(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, 16000, true); wav.setUint32(28, 32000, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true); word(36, 'data'); wav.setUint32(40, 200, true); for (let k = 44; k < 244; k += 4) wav.setInt16(k, 8000, true);
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [] });
    window.MediaRecorder = class extends EventTarget { mimeType = 'audio/webm'; state = 'inactive'; start() { this.state = 'recording'; } stop() { this.state = 'inactive'; this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob([wav]) })); this.dispatchEvent(new Event('stop')); } };
  } }), { p } = r;
  let answer; const held = new Promise((ok) => { answer = ok; });
  await p.route((u) => u.pathname === '/api/agente', async (x) => { const got = await x.fetch(); await x.fulfill({ response: got, json: { ...(await got.json()), audio: true } }); });
  await p.route('**/api/agente/audio', async (x) => { await held; await x.fulfill({ json: { texto: 'spoken' } }); });
  await r.go(); await r.open(1); await p.fill('#pedido', 'typed'); await p.locator('#gravar').click(); await p.locator('#gravar.gravando').waitFor();
  const asked = p.waitForRequest('**/api/agente/audio'); await p.locator('#gravar').click(); await asked;
  await r.open(2); answer(); await p.waitForResponse('**/api/agente/audio'); await p.waitForTimeout(200);
  assert.equal(await r.field(), ''); await r.open(1); assert.equal(await r.field(), 'typed\nspoken'); assert.deepEqual(r.errors, []);
});

test('two tabs: sent in one, the same message leaves the other; what was typed there stays', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await r.go(); await r.open(1); await p.fill('#pedido', 'same message');
  const q = await r.ctx.newPage(); await q.goto(`${r.url}/conversa`); await q.locator('#workspace:not(.carregando)').waitFor(); assert.equal(await q.inputValue('#pedido'), 'same message');
  await q.press('#pedido', 'Enter'); await q.locator('.cv-msg.assistant', { hasText: 'done' }).waitFor();
  await p.waitForFunction(() => document.querySelector('#pedido').value === ''); assert.ok(await p.locator('#enviar').isDisabled());
  // Typed here after the other tab loaded: the other one sending its own text does not take it.
  await p.fill('#pedido', 'one');
  await q.fill('#pedido', 'one from q'); await p.fill('#pedido', 'one from p'); await q.press('#pedido', 'Enter'); await until(r, () => r.world.sent.length === 2); await p.waitForTimeout(200);
  assert.equal(await r.field(), 'one from p'); await p.reload(); await r.ready(); assert.equal(await r.field(), 'one from p');
});

test('back from the browser memory: an untouched field takes the draft as it is now, a touched one stays', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  await r.go(); await r.open(1); await p.fill('#pedido', 'old'); await p.reload(); await r.ready();
  const back = (text) => p.evaluate((x) => { const k = Object.keys(localStorage).find((y) => y.startsWith('vb:draft:')); if (x) localStorage.setItem(k, JSON.stringify({ text: x, skill: null, files: [] })); else localStorage.removeItem(k); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); }, text);
  await back('new'); assert.equal(await r.field(), 'new'); await p.fill('#pedido', 'typing'); await back('newer'); assert.equal(await r.field(), 'typing');
  await p.reload(); await r.ready(); await back(null); assert.equal(await r.field(), '');
});

// ---- approvals: Accept and Decline tell the agent without passing through the field ----
const REQUEST = 'c0ffee00c0ffee01';
const request = (state = 'pendente') => publica({ id: REQUEST, agente: 'ana', sessao: ID(1), chave: `agent:ana:explicit:${ID(1)}`, tool: 'gmail__send', titulo: 'send the e-mail', onde: 'Gmail', detalhes: [['To', 'client']], criado: Date.now(), expira: Date.now() + 30 * 60_000, estado: state, ...(state !== 'pendente' && { decidido: Date.now() }) });
async function withRequest(r, { hold } = {}) {
  await r.p.route('**/api/aprovacoes?conversa=**', (x) => x.fulfill({ json: { aprovacoes: x.request().url().includes(ID(1)) ? [request()] : [] } }));
  await r.p.route('**/api/aprovacoes/decidir', async (x) => { await hold; await x.fulfill({ json: { aprovacao: request(x.request().postDataJSON().decisao === 'aceitar' ? 'aceito' : 'recusado') } }); });
}
const ACCEPTED = /Aprovado: send the e-mail\. Pode fazer\.$/, DECLINED = /Recusei: send the e-mail\.$/;
const skillList = (p) => p.route('**/api/skills/lista', (x) => x.fulfill({ json: { skills: [{ nome: 'notes', titulo: 'Notes', descricao: 'Takes notes' }] } }));

for (const [name, button, said] of [['Accept', '.cv-aprov-sim', ACCEPTED], ['Decline', '.cv-aprov-nao', DECLINED]]) test(`${name} with a restored draft: only the answer goes, and text, skill and file stay`, onScreen, async (t) => {
  const r = await setUp(t), { p } = r; await skillList(p); await withRequest(r);
  await r.go(); await r.open(1);
  await p.fill('#pedido', '/notes'); await p.press('#pedido', 'Enter'); await p.fill('#pedido', 'long request'); await r.attach();
  await p.reload(); await r.ready();
  await p.locator(`.cv-aprov[data-id="${REQUEST}"] ${button}`).click();
  await until(r, () => r.world.sent.length === 1); await p.locator('.cv-msg.assistant', { hasText: 'done' }).waitFor();
  assert.match(r.world.sent[0].texto, said); assert.doesNotMatch(r.world.sent[0].texto, /notes/); assert.ok(!r.world.sent[0].anexos?.length);
  const kept = async (when) => { assert.equal(await r.field(), 'long request', when); assert.deepEqual(await r.files(), ['price-list.pdf'], when); assert.equal(await p.locator('#chip-skill span').innerText(), '/notes', when); };
  await kept('on screen'); await p.reload(); await r.ready(); await kept('after reload'); assert.deepEqual(r.errors, []);
});

test('Accept with a turn running, with the queue stopped, and with another chat already open', onScreen, async (t) => {
  const r = await setUp(t), { p } = r; await withRequest(r);
  await r.go(); await r.open(1);
  let finish; r.world.reply = () => new Promise((ok) => { finish = () => ok({ mensagem: 'done', custo: null, uso: null }); });
  await p.fill('#pedido', 'go'); await p.press('#pedido', 'Enter'); await until(r, () => finish);
  await p.fill('#pedido', 'draft'); await p.locator(`.cv-aprov[data-id="${REQUEST}"] .cv-aprov-sim`).click();
  await p.locator('.cv-fila-item', { hasText: 'Aprovado' }).waitFor(); assert.equal(r.world.sent.length, 1);
  r.world.reply = async () => ({ mensagem: 'done', custo: null, uso: null }); finish();
  await until(r, () => r.world.sent.length === 2); assert.match(r.world.sent[1].texto, ACCEPTED); assert.equal(await r.field(), 'draft');
  // A queue stopped by an error waits for the person, but the answer they gave now does not.
  await p.evaluate((id) => localStorage.setItem(`vb:fila:${id}`, JSON.stringify({ itens: [{ id: 'q1', texto: 'waiting', skill: null, anexos: [], aba: 'x' }], parada: true })), ID(1));
  await p.reload(); await r.ready(); await p.locator(`.cv-aprov[data-id="${REQUEST}"] .cv-aprov-sim`).click();
  await until(r, () => r.world.sent.length === 3); assert.match(r.world.sent[2].texto, ACCEPTED);
  await p.evaluate((id) => localStorage.removeItem(`vb:fila:${id}`), ID(1));
  // Left the chat before the server answered: the answer goes to the chat of the request, never the one now open.
  let answer; await p.unroute('**/api/aprovacoes/decidir'); await withRequest(r, { hold: new Promise((ok) => { answer = ok; }) });
  await p.reload(); await r.ready(); await p.locator(`.cv-aprov[data-id="${REQUEST}"] .cv-aprov-sim`).click();
  await r.open(2); await p.fill('#pedido', 'other chat'); answer(); await p.waitForTimeout(500);
  assert.equal(r.world.sent.length, 3); assert.equal(await r.field(), 'other chat');
  await r.open(1); await until(r, () => r.world.sent.length === 4); assert.match(r.world.sent[3].texto, ACCEPTED); assert.equal(r.world.sent[3].conversa, ID(1));
  assert.deepEqual(r.errors, []);
});

test('the open chat missing from the list at opening, back later: its draft and the new chat one are both kept', onScreen, async (t) => {
  const r = await setUp(t), { p } = r;
  const reread = async () => { const got = p.waitForResponse((x) => new URL(x.url()).pathname === '/api/conversas'); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await got; await p.locator('.cv-msg.assistant', { hasText: 're: first' }).waitFor(); };
  const { ana } = r.world.chats, without = ana.filter((c) => c.id !== ID(1));
  await r.go('/conversa?nova=1'); await p.fill('#pedido', 'not started'); await r.open(1); await p.fill('#pedido', 'mine');
  r.world.chats.ana = without; await p.reload(); await r.ready();
  assert.equal(await r.field(), 'mine', 'its own draft, not the new chat one');
  r.world.chats.ana = ana; await reread(); assert.equal(await r.field(), 'mine');
  await r.newChat(); assert.equal(await r.field(), 'not started');
  // Without a draft of its own the page cannot tell it from a new chat; when it comes back, the new chat's goes back to its place.
  await r.open(1); await p.fill('#pedido', '');
  r.world.chats.ana = without; await p.reload(); await r.ready(); r.world.chats.ana = ana; await reread();
  assert.equal(await r.field(), ''); await r.newChat(); assert.equal(await r.field(), 'not started');
  // The list read failing gives the same blank page.
  await r.open(1); await p.fill('#pedido', 'mine again'); let down = true;
  await p.route((u) => u.pathname === '/api/conversas', (x) => (down ? x.fulfill({ status: 503, json: { erro: 'down' } }) : x.fallback()));
  await p.reload(); await r.ready(); await p.fill('#pedido', 'mine again, and more'); down = false; await reread();
  assert.equal(await r.field(), 'mine again, and more'); assert.deepEqual(r.errors, []);
});
