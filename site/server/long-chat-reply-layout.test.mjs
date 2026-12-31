// A long conversation (100 or more messages in the database) ended well on the server, and the screen said "No response: The agent
// couldn't reply", with "Try again" and "History not saved: Invalid messages" (29 Dec 2026). The server only sends the last 100
// messages, and the screen decided the reply arrived by comparing how many messages there were. Real server, fake agent and database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { validar, MAX_MSGS } from '../../ops/company/conversations.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome();
const sem = { skip: !CHROME, timeout: 60_000 };
const T = Date.parse('2026-12-29T20:00:00Z');
const ID = '00000000-0000-4000-8000-000000000053';
let navegador;
test.after(async () => { await navegador?.close(); });

// `n` messages, question and answer in turns; `ultima` is the text of the last question.
function conversaDe(n, { ultima } = {}) {
  const banco = Array.from({ length: n }, (_, i) => (i % 2 ? { role: 'assistant', texto: `Resposta ${(i + 1) / 2}` } : { role: 'user', texto: `Pergunta ${i / 2 + 1}` }));
  if (ultima) banco[n - 2 - (n % 2)] = { role: 'user', texto: ultima };
  return banco;
}

// The fake database keeps every message with its `mid` and lists the last MAX_MSGS, like ops/company/conversations.mjs. Saves go
// through the real check, so a save of more than 100 messages is refused with "Mensagens inválidas" as in production.
async function abrir(t, { banco, enviar = async () => ({ mensagem: 'feito', custo: null, uso: null }) }) {
  let proximo = 1;
  const db = banco.map((m) => ({ ...m, mid: proximo++ }));
  const gravar = (...ms) => { for (const m of ms) db.push({ ...m, mid: proximo++ }); };
  const raiz = await mkdtemp(join(tmpdir(), 'conversa-longa-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: {} }));
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { vendas: { nome: 'Vendas', personagem: 'vendas', faz: 'Acha clientes', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z' } } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const salvos = [], listas = [];
  const agente = { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, mensagemNoMeio: () => ({ entregue: false }), enviar: (a) => enviar(a, gravar) };
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [] };
  const conversas = { donaDe: async () => 'ana', daPessoa: async (id) => (id === ID ? { id, agente: 'vendas' } : null), registrar: async () => ({}), ocultar: async () => ({ ocultas: 0 }),
    salvar: async (q, c) => { validar(c); salvos.push(c); return { id: c.id, quando: new Date(T).toISOString() }; },
    // The list honors `semMensagens` like the real one: without the ids in `comMensagens`, no message comes. `pagina` is the newest 50.
    listar: async (q, o = {}) => { listas.push(o); return o.agente === 'vendas' ? [{ id: ID, titulo: 'Conversa longa', agente: 'vendas', quando: new Date(T).toISOString(), mensagens: o.semMensagens && !o.comMensagens?.includes(ID) ? [] : db.slice(-MAX_MSGS).map((m) => ({ ...m })) }] : []; },
    pagina: async (q, id) => (id === ID ? { mensagens: db.slice(-50).map((m) => ({ ...m })), maisAntigas: db.length > 50, maisNovas: false } : null) };
  const s = criarServidor({ raiz, senha: 'x', agora: () => T, env: { OPENCODE_API_KEY: 'k' }, agente, claudeCode, conversas, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, push: { avisar: async () => ({}), chavePublica: () => 'k' } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', reducedMotion: 'reduce' });
  t.after(() => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url }]);
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', (x) => erros.push(x.message));
  await p.addInitScript((id) => { localStorage.setItem('vb:conversa-atual:ana:vendas', id); }, ID);
  // A turn running on the server for this conversation, until `turno.vivo` turns false (with `turno.falha` as the reason it kept).
  const turno = { texto: null, vivo: false, falha: null };
  await p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: turno.falha ? [{ conversa: ID, motivo: turno.falha }] : [], andamento: turno.vivo ? [{ conversa: ID, texto: turno.texto, agente: 'vendas', desde: T }] : [] } }));
  await p.route('**/api/agente/passos**', (x) => x.fulfill({ json: { pos: 0, eventos: [] } }));
  const ir = async () => { await p.goto(url + '/conversa?agente=vendas'); await p.locator('#workspace:not(.carregando)').waitFor(); };
  return { p, erros, salvos, listas, db, gravar, turno, ir };
}
const semFalsoFracasso = async (r) => {
  assert.equal(await r.p.getByText('Sem resposta').count(), 0, 'no "No response"');
  assert.equal(await r.p.getByText('O agente não conseguiu responder').count(), 0);
  assert.equal(await r.p.getByText(/Histórico não salvo/).count(), 0, 'no "History not saved"');
};
const salvosCabem = (r) => { for (const c of r.salvos) assert.ok(c.mensagens.length <= MAX_MSGS, `a save sent ${c.mensagens.length} messages`); };

for (const n of [120, 150]) {
  test(`${n} messages: page opened in the middle of a reply, turn ends well: the reply shows, no "couldn't reply"`, sem, async (t) => {
    const r = await abrir(t, { banco: conversaDe(n) });
    Object.assign(r.turno, { texto: 'e agora, o que falta?', vivo: true });
    await r.ir();
    await r.p.locator('.cv-msg.digitando').waitFor();
    await r.p.locator('.cv-msg.user', { hasText: 'e agora, o que falta?' }).waitFor();
    // The server writes the exchange (conversas.registrar) and releases the turn.
    r.gravar({ role: 'user', texto: 'e agora, o que falta?' }, { role: 'assistant', texto: 'Falta só o teste final.' });
    r.turno.vivo = false;
    await r.p.locator('.cv-msg.assistant', { hasText: 'Falta só o teste final.' }).waitFor();
    await r.p.waitForTimeout(500);
    await semFalsoFracasso(r);
    assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'e agora, o que falta?' }).count(), 1, 'the question once');
    assert.equal(await r.p.locator('.cv-msg.digitando').count(), 0);
    salvosCabem(r);
    assert.deepEqual(r.erros, []);
  });
}

for (const n of [10, 150]) {
  test(`${n} messages: a real failure of a resumed turn still shows the reason and "Try again"`, sem, async (t) => {
    const r = await abrir(t, { banco: conversaDe(n) });
    Object.assign(r.turno, { texto: 'roda o relatório', vivo: true });
    await r.ir();
    await r.p.locator('.cv-msg.digitando').waitFor();
    Object.assign(r.turno, { vivo: false, falha: 'A conta do modelo ficou sem crédito.' });
    await r.p.locator('.cv-msg.user.nao-lida', { hasText: 'roda o relatório' }).waitFor();
    await r.p.locator('.cv-nao-lida-dica.sem-resposta', { hasText: 'sem crédito' }).waitFor();
    assert.equal(await r.p.getByRole('button', { name: 'Tentar de novo' }).count(), 1);
    assert.equal(await r.p.getByText(/Histórico não salvo/).count(), 0, 'the unanswered question is saved');
    salvosCabem(r);
    assert.deepEqual(r.erros, []);
  });
}

for (const n of [10, 150]) {
  test(`${n} messages: a resumed turn the owner stopped shows "Request cancelled" and "Try again"`, sem, async (t) => {
    const r = await abrir(t, { banco: conversaDe(n) });
    Object.assign(r.turno, { texto: 'busca tudo', vivo: true });
    await r.ir();
    await r.p.locator('.cv-msg.digitando').waitFor();
    await r.p.locator('#cancelar').click();
    r.turno.vivo = false;
    await r.p.locator('.cv-nao-lida-dica.sem-resposta', { hasText: 'Pedido cancelado' }).waitFor();
    assert.equal(await r.p.getByRole('button', { name: 'Tentar de novo' }).count(), 1);
    assert.equal(await r.p.getByText(/Histórico não salvo/).count(), 0);
    salvosCabem(r);
    assert.deepEqual(r.erros, []);
  });
}

test('150 messages, repeated question: an old answer to the same text does not count as the reply of a failed turn', sem, async (t) => {
  const r = await abrir(t, { banco: conversaDe(150, { ultima: 'ok' }) });
  Object.assign(r.turno, { texto: 'ok', vivo: true });
  await r.ir();
  await r.p.locator('.cv-msg.digitando').waitFor();
  Object.assign(r.turno, { vivo: false, falha: 'O agente caiu no meio.' });
  await r.p.locator('.cv-msg.user.nao-lida', { hasText: 'ok' }).waitFor();
  await r.p.locator('.cv-nao-lida-dica.sem-resposta', { hasText: 'caiu no meio' }).waitFor();
  assert.equal(await r.p.getByRole('button', { name: 'Tentar de novo' }).count(), 1);
  salvosCabem(r);
  assert.deepEqual(r.erros, []);
});

test('150 messages: the reply lost on the way but saved on the server is adopted, without "Try again"', sem, async (t) => {
  // The server wrote the exchange, and the answer to the page broke (a proxy cut it with an error page).
  const r = await abrir(t, { banco: conversaDe(150), enviar: async (a, gravar) => {
    gravar({ role: "user", texto: a.texto.trim().split("\n").at(-1) }, { role: "assistant", texto: "A resposta que se perdeu." });
    throw Object.assign(new Error('Erro no caminho.'), { status: 502 });
  } });
  await r.ir();
  await r.p.locator('.cv-msg.assistant', { hasText: 'Resposta 75' }).waitFor();
  await r.p.locator('#pedido').fill('manda o resumo');
  await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.assistant', { hasText: 'A resposta que se perdeu.' }).waitFor();
  assert.equal(await r.p.locator('.cv-msg.user.nao-lida').count(), 0, 'the question is answered');
  assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'manda o resumo' }).count(), 1);
  salvosCabem(r);
  assert.deepEqual(r.erros, []);
});

test('150 messages: a message queued during a resumed reply goes after it and gets its own answer', sem, async (t) => {
  const r = await abrir(t, { banco: conversaDe(150), enviar: async (a, gravar) => { const dita = a.texto.trim().split("\n").at(-1); gravar({ role: "user", texto: dita }, { role: "assistant", texto: `Da fila: ${dita}` }); return { mensagem: `Da fila: ${dita}`, custo: null, uso: null }; } });
  Object.assign(r.turno, { texto: 'primeiro isso', vivo: true });
  await r.ir();
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.locator('#pedido').fill('depois aquilo');
  await r.p.keyboard.press('Enter');
  await r.p.getByText('depois aquilo').first().waitFor();
  r.gravar({ role: 'user', texto: 'primeiro isso' }, { role: 'assistant', texto: 'Feito o primeiro.' });
  r.turno.vivo = false;
  await r.p.locator('.cv-msg.assistant', { hasText: 'Feito o primeiro.' }).waitFor();
  await r.p.locator('.cv-msg.assistant', { hasText: 'Da fila: depois aquilo' }).waitFor();
  await r.p.waitForTimeout(500);
  await semFalsoFracasso(r);
  assert.deepEqual((await r.p.locator('#conversa > .cv-msg').allInnerTexts()).slice(-4).map((x) => x.trim().split('\n')[0]), ['primeiro isso', 'Feito o primeiro.', 'depois aquilo', 'Da fila: depois aquilo']);
  salvosCabem(r);
  assert.deepEqual(r.erros, []);
});

test('150 messages: a message read in the middle of a resumed reply stays where it was read', sem, async (t) => {
  const r = await abrir(t, { banco: conversaDe(150) });
  const lote = [{ tipo: 'inicio' }, { tipo: 'passo', fase: 'inicio', id: 'a', rotulo: 'Lendo', detalhe: 'a.md' }];
  await r.p.route('**/api/agente/passos**', (rota) => {
    const desde = new URL(rota.request().url()).searchParams.get('desde');
    const de = desde === 'turno' ? 0 : desde === '-1' ? lote.length : Number(desde);
    return rota.fulfill({ json: { pos: lote.length, eventos: lote.slice(de) } });
  });
  await r.p.route('**/api/agente/no-meio', (x) => x.fulfill({ json: { entregue: true, id: 'g1' } }));
  await r.p.route('**/api/agente/andamento', (x) => x.fulfill({ json: { falhas: [], andamento: r.turno.vivo ? [{ conversa: ID, texto: 'faz a lista', agente: 'vendas', desde: T, ouve: true }] : [] } }));
  r.turno.vivo = true;
  await r.ir();
  await r.p.locator('.cv-msg.digitando').waitFor();
  await r.p.locator('#pedido').fill('inclui o cliente novo');
  await r.p.keyboard.press('Enter');
  await r.p.locator('.cv-msg.user.na-fila.no-meio').waitFor();
  lote.push({ tipo: 'lida', id: 'g1' });
  await r.p.locator('.cv-msg.user:not(.na-fila)', { hasText: 'inclui o cliente novo' }).waitFor();
  r.gravar({ role: 'user', texto: 'faz a lista' }, { role: 'assistant', texto: 'Comecei a lista.' }, { role: 'user', texto: 'inclui o cliente novo' }, { role: 'assistant', texto: 'Lista com o cliente novo.' });
  lote.push({ tipo: 'fim' });
  r.turno.vivo = false;
  await r.p.locator('.cv-msg.assistant', { hasText: 'Lista com o cliente novo.' }).waitFor();
  await r.p.waitForTimeout(500);
  await semFalsoFracasso(r);
  assert.equal(await r.p.locator('.cv-msg.user', { hasText: 'inclui o cliente novo' }).count(), 1);
  salvosCabem(r);
  assert.deepEqual(r.erros, []);
});

test('the list the screen asks for carries no messages; the open conversation reads its own newest ones', sem, async (t) => {
  const r = await abrir(t, { banco: conversaDe(150) });
  await r.ir();
  await r.p.locator('.cv-msg.assistant', { hasText: 'Resposta 75' }).waitFor();
  assert.ok(r.listas.length > 0 && r.listas.every((o) => o.semMensagens === true), 'every list read is the light one');
  assert.equal(r.listas[0].comMensagens?.length ?? 0, 0, 'the first list read asks for no messages');
  assert.equal(await r.p.locator('.cv-msg').count(), 50, 'the newest 50 are drawn');
  assert.deepEqual(r.erros, []);
});
