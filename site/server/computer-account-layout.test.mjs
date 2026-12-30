// The account of the person's computer in the menu of the Developer: the chat says which one the tasks spend and warns when the chosen
// one is another; a task that runs there shows only that one. /api/esteira stubbed. Photos: COMPUTER_ACCOUNT_PHOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findChrome } from '../../ops/files/files.mjs';
import { criarServidor } from './server.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { AGORA, ID, detalhe, navegar, tarefa } from './fixtures/agents-board.mjs';

const CHROME = findChrome(), options = { skip: !CHROME, timeout: 60_000 }, PHOTOS = process.env.COMPUTER_ACCOUNT_PHOTOS;
let browser; test.after(() => browser?.close());
const photo = async (p, name) => { if (!PHOTOS) return; mkdirSync(PHOTOS, { recursive: true }); await p.waitForTimeout(250); await p.screenshot({ path: join(PHOTOS, `${name}.png`) }); };
const windows = (five, week) => ({ lidoEm: AGORA, janelas: { cincoHoras: { uso: five, renovaEm: AGORA + 3_600_000 }, seteDias: { uso: week, renovaEm: AGORA + 86_400_000 } } });
const ACCOUNTS = [['pessoal', windows(0.23, 0.32)], ['casa', windows(0, 0.77)]].map(([nome, limites]) => ({ nome, estado: 'logado', dica: '', limites }));
const CASA = { state: 'signed', email: 'ana@example.com', plan: 'max', account: 'casa', others: ['pessoal'] };

async function open(t, { claude = CASA, works = true, card = null, english = false, width = 1440, height = 900 } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'computer-account-')); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado']) mkdirSync(join(raiz, d)); writeFileSync(join(raiz, '.env'), '');
  const put = (name, v) => writeFileSync(join(raiz, 'config', name), JSON.stringify(v));
  put('cliente.json', { modulos: { desenvolvedor: true, contasClaude: true } }); put('contas-claude.json', { padrao: 'pessoal', contas: ACCOUNTS.map(({ nome }) => ({ nome })) });
  put('agentes.json', { agentes: { desenvolvedor: { personagem: 'trabalho', instrucoes: '', modelo: 'claude', contas: [], nome: 'Desenvolvedor', faz: 'Do pedido à PR', criadoEm: '2026-12-03T00:00:00Z', esteira: { place: 'computer' } } } });
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } })); definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const id = ID(8), talk = { id, titulo: 'Exportar', agente: 'desenvolvedor', mensagens: [{ role: 'user', texto: 'Exportar' }] };
  const conversas = { ocultar: async () => ({ ocultas: 0 }), donaDe: async () => 'ana', daPessoa: async (x) => (x === id ? talk : null), listar: async () => [{ ...talk, quando: new Date(AGORA).toISOString() }], salvar: async (q, c) => ({ id: c.id, quando: new Date(AGORA).toISOString() }) };
  const agente = { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: 'ok' }) };
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => ACCOUNTS, atualizarLimites: async () => {}, enviar: async () => ({ mensagem: 'ok' }), escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [] };
  const s = criarServidor({ raiz, senha: 'x', agora: () => AGORA, env: {}, agente, claudeCode, conversas, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => new Promise((ok) => { s.closeAllConnections(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const [name, value] = (await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) })).headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await navegar(CHROME);
  const ctx = await browser.newContext({ viewport: { width, height }, locale: english ? 'en-US' : 'pt-BR', reducedMotion: 'reduce', serviceWorkers: 'block' }); t.after(() => ctx.close());
  await ctx.addCookies([{ name, value, url }, ...(english ? [{ name: 'painel_idioma', value: 'en', url }] : [])]);
  const p = await ctx.newPage(); p.setDefaultTimeout(10_000); const seen = { claude, fresh: 0, errors: [] }; p.on('pageerror', (e) => seen.errors.push(e.message));
  await p.clock.setFixedTime(new Date(AGORA));
  await p.route('**/api/esteira/**', (r) => {
    const q = new URL(r.request().url()), json = (body, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (q.pathname === '/api/esteira/computador') { if (q.searchParams.get('fresh')) seen.fresh++; return json({ computador: { id: 'c', name: 'Mac', platform: 'darwin', connected: true, update: null, paused: false, lastSeen: new Date(AGORA).toISOString(), claude: seen.claude }, noProprio: false, works }); }
    if (q.pathname === '/api/esteira/card') return card ? json(detalhe(card)) : json({ erro: 'Card não encontrado.' }, 404);
    if (q.pathname === '/api/esteira/conversa') return json(card ? { deCard: true } : { agora: new Date(AGORA).toISOString(), tarefas: [], confirmacoes: [], avisos: [] });
    return json(q.pathname === '/api/esteira/esperando' ? { itens: [] } : { cards: [], modelos: [], ok: true });
  });
  await p.goto(`${url}/conversa?agente=desenvolvedor&abrir=${id}`);
  await p.locator('#workspace:not(.carregando)').waitFor(); if (card) await p.locator('#faixa-esteira').waitFor();
  await p.locator('#seletor').click(); await p.locator('#menu-modelo').waitFor();
  return { p, seen, block: p.locator('#computer-account'), warning: p.locator('#computer-account-warning') };
}
const inside = (p) => p.evaluate(() => { const m = document.querySelector('#menu-modelo').getBoundingClientRect(), c = document.querySelector('#computer-account').getBoundingClientRect(); return c.left >= m.left && c.right <= m.right && document.documentElement.scrollWidth <= innerWidth; });

for (const [english, width, height] of [[false, 1440, 900], [true, 390, 844]]) test(`chat: the account of the tasks, and the warning follows the choice (${width}, ${english ? 'en' : 'pt'})`, options, async (t) => {
  const { p, seen, block, warning } = await open(t, { english, width, height });
  await block.waitFor(); await warning.waitFor();
  assert.match(await block.innerText(), english ? /Account for tasks\s+on your computer\s+casa/ : /Conta das tarefas\s+no seu computador\s+casa/);
  assert.match(await block.innerText(), /77%/);
  assert.equal(await p.locator('#titulo-contas').innerText(), english ? 'Account for this chat' : 'Conta desta conversa');
  assert.equal(await warning.innerText(), english ? "The personal account isn't signed in on your computer. Tasks will use the casa account." : 'A conta pessoal não está logada no seu computador. As tarefas vão usar a conta casa.');
  assert.ok(await inside(p)); await warning.scrollIntoViewIfNeeded(); await photo(p, `chat-other-${width}`);
  // Choosing asks the computer again.
  const before = seen.fresh; await p.locator('#lista-contas [data-conta=casa]').click(); await warning.waitFor({ state: 'hidden' });
  await p.waitForFunction(() => document.querySelector('#escolher-conta').value === 'casa'); await photo(p, `chat-same-${width}`);
  seen.claude = { state: 'out' }; await p.locator('#lista-contas [data-conta=pessoal]').click();
  await p.waitForFunction((s) => document.querySelector('#computer-account-warning').textContent.startsWith(s), english ? "Claude isn't signed in" : 'O Claude não está logado');
  assert.ok(seen.fresh > before); assert.equal(await block.locator('.cv-conta').count(), 0); await photo(p, `chat-out-${width}`);
  assert.deepEqual(seen.errors, []);
});

test('a task that runs on the computer shows only the account of there', options, async (t) => {
  const { p, seen, block, warning } = await open(t, { card: { ...tarefa(8, 'fazendo', { titulo: 'Exportar', computador: 'Mac', atHome: true, conta: null, podeTrocarConta: false }), conversa: ID(8) } });
  await block.waitFor(); assert.match(await block.innerText(), /^Conta\s+no seu computador · Uso lido agora\s+casa/);
  assert.equal(await p.locator('#cc-conta').isVisible(), false, 'not the personal one'); assert.equal(await warning.isVisible(), false);
  await photo(p, 'task'); assert.deepEqual(seen.errors, []);
});

for (const [why, fields] of [['its computer was removed', { computador: null }], ['it is closed', { computador: 'Mac', estado: 'feito' }]]) test(`a task whose account is not known (${why}) shows none, and never the personal one`, options, async (t) => {
  const { p, seen, block } = await open(t, { card: { ...tarefa(8, 'fazendo', { titulo: 'Exportar', atHome: true, conta: null, podeTrocarConta: false, ...fields }), conversa: ID(8) } });
  for (let i = 0; i < 100 && !seen.fresh; i++) await p.waitForTimeout(50);
  assert.ok(seen.fresh); await p.waitForTimeout(200);
  assert.deepEqual([await block.isVisible(), await p.locator('#cc-conta').isVisible()], [false, false]); assert.deepEqual(seen.errors, []);
});

test('a Developer that works on the server says nothing of the computer', options, async (t) => {
  const { p, seen, block } = await open(t, { works: false });
  await p.locator('#lista-contas [data-conta=pessoal]').waitFor(); for (let i = 0; i < 100 && !seen.fresh; i++) await p.waitForTimeout(50);
  assert.ok(seen.fresh); await p.waitForTimeout(200);
  assert.equal(await block.isVisible(), false); assert.equal(await p.locator('#titulo-contas').innerText(), 'Conta'); assert.deepEqual(seen.errors, []);
});
