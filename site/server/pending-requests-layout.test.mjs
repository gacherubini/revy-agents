// The list of what waits for the owner in the Developer chat (site/public/chat-tasks.mjs and pending-requests.mjs), with the real dashboard and
// Chrome: many answers at once, the 5 s hold, change, undo, failure, another tab, reload, phone and keyboard. The task server is a small world
// here that answers like the real one: an answer counts once, and the second one gets 409.
// Photos: PENDING_PHOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { GRANT_ACTIONS } from '../../ops/pipeline/grant.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), PHOTOS = process.env.PENDING_PHOTOS, opts = { skip: !CHROME, timeout: 90_000 };
const MIN = 60_000, NOW = Date.now(), at = (min) => new Date(NOW + min * MIN).toISOString();
const CHAT = '11111111-1111-4111-8111-111111111111';
const TALK = [
  { role: 'user', texto: 'preciso de cupom, frete por CEP e entrada com Google', quando: NOW - 40 * MIN },
  { role: 'assistant', texto: 'Criei as tarefas. Vou avisando aqui quando precisar de você.', quando: NOW - 39 * MIN },
];

const T = (numero, titulo, x = {}) => ({ numero, titulo, repo: 'acme/loja', conversa: `44444444-4444-4444-8444-${String(numero).padStart(12, '0')}`, estado: 'grill', etapa: 'grill', atualizado: at(numero - 100), desde: at(-3), motivo: null, pr: null, progresso: { frase: 'Escrevendo o plano' }, papeis: [{ id: 'pm', nome: 'PM' }], ...x, esperandoVoce: Boolean(x.acao) });
const Q = (id, ...perguntas) => ({ tipo: 'responder', pergunta: { id, perguntas } });
const O = (label, description) => ({ label, description });
const SHIPPING = { header: 'Frete', question: 'Qual frete usar no Norte?', options: [O('Tabela fixa (Recomendado)', 'Um valor por estado, que você edita quando quiser.'), O('Direto dos Correios', 'Preço exato, mas depende do serviço deles estar no ar.')] };
const COUPON = { header: 'Cupom', question: 'O cupom vale junto com outra promoção?', options: [O('Não, só um por compra', 'O cliente escolhe o maior desconto.'), O('Sim, os dois somam', 'O desconto pode passar de 50% em alguns produtos.'), O('Só para quem já comprou', 'Pede a entrada na conta antes de somar.')] };
const LOGIN = { header: 'Entrada', question: 'Quem já tem conta com o mesmo e-mail entra direto?', options: [O('Sim, junta as contas'), O('Não, pede a senha uma vez')] };
const EXPORT = { header: 'Planilha', question: 'A planilha sai em que formato?', options: [O('CSV'), O('Excel')] };
const STOCK = { header: 'Estoque', question: 'Com quantas unidades o aviso de estoque baixo aparece?', options: [O('5 unidades'), O('10 unidades')] };
const FIVE = () => [T(41, 'Frete por faixa de CEP', { acao: Q('q41', SHIPPING) }), T(42, 'Cupom de desconto no fim da compra', { acao: Q('q42', COUPON) }), T(43, 'Entrar com o Google', { acao: Q('q43', LOGIN) }), T(44, 'Baixar as vendas do mês', { acao: Q('q44', EXPORT) }), T(45, 'Aviso de estoque baixo', { acao: Q('q45', STOCK) })];
const conf = (n, tipo, x = {}) => ({ id: `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`, tipo, numero: n, titulo: `Tarefa antiga ${n}`, pergunta: `Cancelar a tarefa #${n}?`, texto: null, vale: null, parte: null, retoma: false, respostas: [], tarefas: [], sim: 'Cancelar a tarefa', nao: 'Agora não', quando: at(-2), vence: at(1400), ...x });

let browser;
test.after(async () => { await browser?.close(); });
async function start(t) {
  const root = mkdtempSync(join(tmpdir(), 'pending-')); t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado/openclaw', 'privado/ana/agentes/dev']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.env'), '');
  writeFileSync(join(root, 'config', 'cliente.json'), JSON.stringify({ nome: 'Loja', terminal: true, modulos: { desenvolvedor: true } }));
  writeFileSync(arquivoPessoas(root), JSON.stringify({ ana: { dono: true, nome: 'Ana' } }));
  writeFileSync(arquivoAgentes(root), JSON.stringify({ agentes: { dev: { nome: 'Desenvolvedor', personagem: 'trabalho', faz: 'Do pedido à PR', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z', esteira: { etapas: {}, chat: true } } } }));
  definirSenha(root, 'ana', 'senha-da-ana-123');
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [], mensagemNoMeio: () => ({ entregue: false }), naFrente: () => ({ entregue: false }), enviar: async () => ({ mensagem: 'Certo.', modelo: 'claude-code' }) };
  const s = criarServidor({ raiz: root, senha: 'x', env: {}, agente: { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: '' }) }, claudeCode, estadoOpenClaw: join(root, 'estado', 'openclaw'), regenerarConfig: async () => {}, sincronizar: () => ({ status: 'ok' }), pausaSync: 0,
    conversas: { ocultar: async () => ({ ocultas: 0 }), donaDe: async () => 'ana', daPessoa: async (id) => ({ id, agente: 'dev' }), registrar: async () => ({}), salvar: async (_, c) => ({ id: c.id, quando: new Date().toISOString() }), listar: async () => [] } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const r = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [name, value] = r.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  return { url, cookie: { name, value, url } };
}

/** The tasks as the server keeps them. `before(route, body)` may delay a send, or answer it: { status, corpo }. */
function world(tarefas, confirmacoes = []) {
  const w = { data: { tarefas, avisos: [], confirmacoes }, posts: [], errors: [], before: null };
  const refuse = (erro) => ({ status: 409, corpo: { erro } }), task = (n) => w.data.tarefas.find((x) => x.numero === n);
  w.post = async (route, body) => {
    w.posts.push([route, body]);
    const early = await w.before?.(route, body); if (early) return early;
    const x = task(body.numero);
    if (route === '/api/esteira/responder') {
      if (x?.acao?.pergunta?.id !== body.id) return refuse('Essa pergunta já foi respondida.');
      w.data.avisos.push({ id: `duvida-${body.id}`, numero: x.numero, titulo: x.titulo, tipo: 'duvida', quando: at(-3), aberto: false, pergunta: x.acao.pergunta, respostas: body.respostas, fechado: new Date().toISOString() });
      Object.assign(x, { acao: null, esperandoVoce: false, estado: 'fazendo' }); return null;
    }
    if (route === '/api/esteira/confirmacao') {
      const c = w.data.confirmacoes.find((y) => y.id === body.id); if (!c) return refuse('Esta confirmação não vale mais. Peça de novo no chat.');
      w.data.confirmacoes = w.data.confirmacoes.filter((y) => y !== c); return { corpo: { sim: body.sim, texto: !body.sim ? 'Certo, não fiz.' : c.tipo === 'cancelar' ? `Cancelei a tarefa #${c.numero}.` : 'Feito.' } };
    }
    return null;
  };
  w.sent = (route) => w.posts.filter(([r]) => r === `/api/esteira/${route}`).map(([, b]) => b);
  return w;
}
async function open(t, house, w, { width = 1440, height = 900, theme = 'dark', language = 'pt', wait = '.ch-pede', ctx = null } = {}) {
  if (!ctx) {
    ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', hasTouch: width < 600, serviceWorkers: 'block' }); t.after(() => ctx.close());
    await ctx.addCookies([house.cookie, { name: 'painel_idioma', value: language, url: house.url }]); await ctx.addInitScript((x) => localStorage.setItem('revy-tema', x), theme);
    await ctx.route(/\/api\/(esteira|conversas|claude-code\/mensagem)/, async (r) => {
      const req = r.request(), u = new URL(req.url()), route = u.pathname, json = (body, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ csrf: 'x', ...body }) }).catch(() => {});
      if (req.method() === 'POST') { const x = await w.post(route, req.postDataJSON()); return json(x?.corpo ?? { ok: true }, x?.status); }
      const mine = () => ({ agora: new Date().toISOString(), ...w.data }), chat = { id: CHAT, titulo: 'Loja de dezembro', agente: 'dev', quando: at(-4), mensagens: w.talk ?? TALK };
      if (route === '/api/esteira/conversa') return json(mine());
      if (route === '/api/esteira/cards') return json({ cards: w.data.tarefas.map((x) => ({ ...x, origem: CHAT })) });
      if (route === '/api/esteira/card' && u.searchParams.get('numero')) return json(w.card);
      if (route === '/api/conversas/mensagens') { const n = Number(u.searchParams.get('id').slice(-4)); (w.reads ??= []).push(n); return w.said?.[n] ? json({ mensagens: w.said[n], maisAntigas: false, maisNovas: false }) : json({ erro: 'Conversa não encontrada.' }, 404); }
      if (route === '/api/esteira/opcoes') return json({ modelos: [], semAcesso: null });
      if (route === '/api/esteira/esperando') return json({ itens: [] });
      if (route === '/api/conversas') return json(u.searchParams.get('id') ? { conversa: { ...chat, ...mine() } } : { conversas: [chat] });
      return json({ erro: 'Card não encontrado.' }, 404);
    });
  }
  const p = await ctx.newPage(); p.setDefaultTimeout(12_000);
  p.on('pageerror', (e) => w.errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) w.errors.push(m.text()); });
  p.address = `${house.url}/conversa?agente=dev&abrir=${CHAT}`;
  await p.goto(p.address); await p.waitForSelector(wait); await p.evaluate(() => document.fonts.ready);
  return p;
}
const photo = async (p, name) => { if (PHOTOS) { mkdirSync(PHOTOS, { recursive: true }); await p.screenshot({ path: join(PHOTOS, `${name}.png`) }); } };
const reread = async (p) => { await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(200); };
// Leaving the page sends at once what is held: the tests that are not about the 5 s do not wait them.
const leave = (p) => p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; });
const tab = (p, n) => p.locator('.ch-aba', { hasText: `#${n}` });
const states = (p) => p.locator('.ch-aba small').allTextContents();
const option = (p, n) => p.locator('.ch-pane .ch-opcao').nth(n);
const next = (p) => p.locator('[data-k=proxima]');
const place = (p) => p.evaluate(() => ['.ch-pede', '.ch-lista', '[data-k=proxima]', '.ch-pe', ...[...document.querySelectorAll('.ch-aba')].map((n) => `#${n.id}`)].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [s, r.x, r.y, r.width, r.height].map((v) => (typeof v === 'number' ? Math.round(v) : v)).join(' '); }));
const until = async (fn, what) => { const end = Date.now() + 12_000; while (!fn()) { if (Date.now() > end) assert.fail(`waited for ${what}`); await new Promise((ok) => setTimeout(ok, 30)); } };
const answered = (w) => Object.fromEntries(w.sent('responder').map((b) => [b.numero, Object.values(b.respostas).join('+')]));

for (const [width, height] of [[1440, 900], [390, 844]]) test(`five answers in a row, each to its own task, nothing moves and none waits for a send (${width})`, opts, async (t) => {
  const w = world(FIVE()), p = await open(t, await start(t), w, { width, height });
  const release = []; w.before = (route) => (route === '/api/esteira/responder' ? new Promise((ok) => release.push(ok)) : null); // every send stays under way
  assert.deepEqual(await p.locator('.ch-aba .tf-num [aria-hidden]').allTextContents(), ['#41', '#42', '#43', '#44', '#45']);
  await photo(p, `list-${width}`);
  // Real clicks at fixed points: the option is where it was, and so is Next.
  const still = async () => (await place(p)).filter((x) => width > 760 || !x.startsWith('#')); // on the phone the strip itself scrolls to the open number
  const fixed = await still(), box = async (l) => { const r = await l.boundingBox(); return [r.x + 40, r.y + r.height / 2]; };
  const [nx, ny] = await box(next(p)), t0 = Date.now(), picks = [0, 1, 0, 1, 0];
  for (const i of picks) { const [x, y] = await box(option(p, i)); await p.mouse.click(x, y); await p.mouse.click(nx, ny); }
  const took = Date.now() - t0; assert.ok(took < 2500, `${took} ms`);
  assert.deepEqual(await still(), fixed); assert.deepEqual(w.posts.filter(([r]) => /responder/.test(r)), [], 'held for 5 s');
  assert.deepEqual(await states(p), ['Vai em 5 s: Tabela fixa (Recomendado)', 'Vai em 5 s: Sim, os dois somam', 'Vai em 5 s: Sim, junta as contas', 'Vai em 5 s: Excel', 'Vai em 5 s: 5 unidades']);
  await photo(p, `held-${width}`);
  await until(() => release.length === 5, 'the five sends'); assert.deepEqual(await still(), fixed);
  assert.deepEqual(answered(w), { 41: 'Tabela fixa (Recomendado)', 42: 'Sim, os dois somam', 43: 'Sim, junta as contas', 44: 'Excel', 45: '5 unidades' });
  // They end in another order, and one is refused by the network: only that one asks to try again.
  const nth = (n) => w.sent('responder').findIndex((b) => b.numero === n);
  release[nth(44)](); await tab(p, 44).locator('small', { hasText: 'Enviada: Excel' }).waitFor({ state: 'attached' });
  release[nth(42)]({ status: 502, corpo: { erro: 'O servidor não respondeu.' } }); await tab(p, 42).locator('small', { hasText: 'Não foi' }).waitFor({ state: 'attached' });
  for (const n of [45, 41, 43]) release[nth(n)]();
  await p.waitForFunction(() => document.querySelectorAll('.ch-aba .ch-sinal.sent').length === 4); assert.deepEqual(await still(), fixed, 'answered ones stay where they are');
  await tab(p, 42).click(); assert.match(await p.locator('.ch-aviso').innerText(), /O servidor não respondeu/); await photo(p, `failed-${width}`);
  w.before = null; await p.locator('.ch-pe [data-k=repete]').click(); await p.waitForFunction(() => document.querySelectorAll('.ch-aba .ch-sinal.sent').length === 5);
  assert.equal(w.sent('responder').filter((b) => b.numero === 42).length, 2); assert.equal(w.sent('responder').length, 6);
  await photo(p, `sent-${width}`);
  // They leave when the owner says so, and the conversation keeps the notes.
  assert.equal(await p.locator('.ch-nota').count(), 0); await p.locator('[data-k=esconde]').click();
  assert.equal(await p.locator('.ch-pede').count(), 0); assert.equal(await p.locator('.ch-nota').count(), 5);
  assert.deepEqual(w.errors, []);
});

test('within the 5 s a choice changes or is undone, and only the last one goes', opts, async (t) => {
  const w = world(FIVE()), p = await open(t, await start(t), w);
  await option(p, 0).click(); await option(p, 1).click(); assert.deepEqual(await p.locator('.ch-opcao').evaluateAll((l) => l.map((n) => n.ariaPressed)), ['false', 'true']);
  await tab(p, 43).click(); await option(p, 0).click(); await p.locator('[data-k=desfaz]').click();
  assert.equal(await p.locator('.ch-pe .ch-estado').innerText(), 'Esperando você'); assert.equal(await p.locator('[aria-pressed=true]').count(), 0);
  await until(() => w.sent('responder').length, 'the send'); await p.waitForTimeout(1500);
  assert.deepEqual(answered(w), { 41: 'Direto dos Correios' }); assert.deepEqual(w.errors, []);
});

test('after it is sent, another choice goes to the task as a message, and the screen says it does not undo; also while the first is on its way', opts, async (t) => {
  const w = world(FIVE()), p = await open(t, await start(t), w);
  await option(p, 0).click(); await leave(p); await p.locator('.ch-estado.sent').waitFor(); assert.match(await p.locator('.ch-aviso').innerText(), /vai como mensagem para a tarefa. Não desfaz o que ela já começou/);
  await photo(p, 'sent-note-1440');
  await option(p, 1).click(); assert.equal(await p.locator('.ch-pe .ch-estado span').innerText(), 'Vai em 5 s: Direto dos Correios');
  await p.locator('[data-k=desfaz]').click(); assert.equal(await p.locator('.ch-opcao').first().getAttribute('aria-pressed'), 'true', 'back to what the task has');
  await option(p, 1).click(); await leave(p); await until(() => w.sent('mensagem').length, 'the message');
  assert.deepEqual(w.sent('mensagem'), [{ numero: 41, texto: 'Mudei a resposta de "Qual frete usar no Norte?" para: Direto dos Correios' }]); assert.equal(w.sent('responder').length, 1);
  // The first send is still on its way: the click counts, and goes after it.
  let release; w.before = (route, b) => (b.numero === 43 && route.endsWith('responder') ? new Promise((ok) => { release = ok; }) : null);
  await tab(p, 43).click(); await option(p, 0).click(); await leave(p); await until(() => release, 'the first'); await option(p, 1).click();
  assert.equal(await p.locator('.ch-pe .ch-estado span').innerText(), 'Enviando. Depois vai a mudança: Não, pede a senha uma vez');
  release(); await p.locator('.ch-estado.held').waitFor(); await leave(p); await until(() => w.sent('mensagem').length === 2, 'the change'); assert.match(w.sent('mensagem')[1].texto, /para: Não, pede a senha uma vez$/);
  assert.deepEqual(w.errors, []);
});

const CHANGE = `Troca o botão de comprar para verde.\n\n${'E mantém o texto que já está lá, sem abreviar. '.repeat(40)}FIM`;
const CONFIRMS = () => [conf(62, 'cancelar'), conf(63, 'cancelar'), conf(64, 'mudar', { pergunta: 'Pedir esta mudança na tarefa #64?', texto: CHANGE, sim: 'Pedir a mudança' }), conf(65, 'cancelar')];
for (const [width, height] of [[1440, 900], [390, 844]]) test(`confirmations: ticked one by one, the button names them, undo keeps the others, and a change is read whole (${width})`, opts, async (t) => {
  const w = world(FIVE().slice(0, 2), CONFIRMS()), p = await open(t, await start(t), w, { width, height });
  assert.equal(await p.locator('.ch-aba').count(), 3); const go = p.locator('[data-k=cancela-varias]');
  assert.equal(await go.innerText(), 'Escolha o que cancelar'); assert.equal(await go.isDisabled(), true); assert.equal(await p.locator('.ch-marcas input:checked').count(), 0, 'nothing comes ticked');
  await p.locator('.ch-marcas label').nth(0).click(); await p.locator('.ch-marcas label').nth(1).click();
  assert.equal(await go.innerText(), 'Cancelar #62 e #63'); await photo(p, `confirm-${width}`);
  const rows = () => p.locator('.ch-marcas li').evaluateAll((l) => l.map((n) => { const r = n.getBoundingClientRect(); return [Math.round(r.y), Math.round(r.height)]; })), was = await rows();
  await go.click(); await p.locator('.ch-marcas li').nth(0).locator('[data-k$=desfaz]').click();
  await p.locator('.ch-marcas li').nth(1).locator('.ch-estado.sent').waitFor();
  assert.deepEqual(w.sent('confirmacao'), [{ id: CONFIRMS()[1].id, sim: true, conversa: CHAT }]);
  assert.match(await p.locator('.ch-marcas li').nth(1).innerText(), /Cancelada/); assert.match(await p.locator('.ch-marcas + p').innerText(), /não volta atrás/); assert.deepEqual(await rows(), was, 'no row moved'); assert.equal(await p.locator('.ch-marcas input').nth(1).isDisabled(), true);
  assert.equal(await p.locator('.ch-marcas input').nth(0).isEnabled(), true); await photo(p, `confirm-sent-${width}`);
  // The change: all its text, uncut, and only below it the button.
  const change = p.locator('.ch-conf', { hasText: 'Pedir esta mudança' }), text = change.locator('.ch-texto');
  assert.equal(await text.textContent(), CHANGE); assert.equal(await text.evaluate((n) => n.scrollHeight <= n.clientHeight + 1), true);
  assert.equal(await change.evaluate((n) => { const a = n.querySelector('.ch-texto').getBoundingClientRect(), b = n.querySelector('[data-k^=sim]').getBoundingClientRect(); return b.top >= a.bottom; }), true);
  await change.locator('[data-k^=sim]').click(); await leave(p); await change.locator('.ch-estado.sent').waitFor(); assert.equal(w.sent('confirmacao').length, 2);
  assert.deepEqual(w.errors, []);
});

test('what arrives while they click goes to the end and takes nobody\'s place; one alone has no list', opts, async (t) => {
  const five = FIVE(), w = world([five[0]]), p = await open(t, await start(t), w);
  assert.equal(await p.locator('.em-lista, [role=tab]').count(), 0); await photo(p, 'one-1440');
  await p.locator('.ch-pede h4').hover(); const y = () => p.locator('.ch-opcao').first().evaluate((n) => Math.round(n.getBoundingClientRect().y)), was = await y();
  w.data.tarefas.push(five[1], T(46, 'Fotos do produto', { estado: 'spec-para-aprovar', acao: { tipo: 'aprovar' }, plano: { versao: 'v1', partes: ['Subir a foto'] } })); w.data.confirmacoes = [conf(62, 'cancelar')]; await reread(p);
  assert.equal(await p.locator('.ch-pede h4').innerText(), SHIPPING.question); assert.equal(await y(), was); assert.equal(await p.locator('.ch-outro').innerText(), 'Mais 3 esperando você'); await photo(p, 'one-more-arrived-1440');
  await option(p, 0).click(); await p.locator('.ch-outro').click(); assert.equal(await p.locator('.ch-aba').count(), 4);
  // Now with the list: same task asks again, and another one too.
  await tab(p, 42).click(); const before = await place(p);
  w.data.tarefas.push(five[2], five[3]); w.data.confirmacoes.push(conf(63, 'cancelar')); await reread(p); const after = await place(p);
  assert.deepEqual(after.slice(0, before.length), before); assert.equal(await p.locator('.ch-aba').count(), 6); assert.equal(await p.locator('.ch-pede h4').innerText(), COUPON.question);
  await option(p, 1).click(); await until(() => w.sent('responder').length === 2, 'both'); assert.deepEqual(answered(w), { 41: 'Tabela fixa (Recomendado)', 42: 'Sim, os dois somam' });
  await p.waitForFunction(() => document.querySelectorAll('.ch-aba .ch-sinal.sent').length === 2);
  w.data.tarefas[0].acao = Q('q41b', STOCK); await reread(p); assert.equal(await p.locator('.ch-aba').count(), 7, 'the answered one stays, and the new question of #41 is another line');
  assert.deepEqual(w.errors, []);
});

test('reload, close and hide within the 5 s: what they answered goes, once', opts, async (t) => {
  const w = world(FIVE()), house = await start(t), p = await open(t, house, w);
  await option(p, 0).click(); await tab(p, 42).click(); await option(p, 1).click(); await p.reload(); await p.waitForSelector('.ch-pede');
  await until(() => w.data.avisos.length === 2, 'the two answers'); assert.deepEqual(answered(w), { 41: 'Tabela fixa (Recomendado)', 42: 'Sim, os dois somam' });
  await p.waitForFunction(() => Object.keys(localStorage).every((k) => !k.startsWith('vb:resposta:')));
  await p.locator('.ch-nota').first().waitFor({ state: 'attached' }).catch(() => {}); assert.equal(await p.locator('.ch-aba .ch-sinal.waiting').count(), 3);
  // Closed, the send does not even leave: the next opening of the same tab finishes it.
  await p.route('**/api/esteira/responder', (r) => r.abort()); await tab(p, 43).click(); await option(p, 0).click();
  await p.goto(`${house.url}/entrar`); await p.unroute('**/api/esteira/responder'); assert.equal(w.data.avisos.length, 2); await p.goto(p.address); await until(() => w.data.avisos.length === 3, 'the answer kept from before');
  assert.equal(answered(w)[43], 'Sim, junta as contas');
  // Hidden (another tab in front): it goes at once.
  await p.waitForSelector('.ch-aba'); await tab(p, 44).click(); await option(p, 0).click(); const t0 = Date.now();
  await leave(p);
  await until(() => w.data.avisos.length === 4, 'the one hidden'); assert.ok(Date.now() - t0 < 2500); assert.deepEqual(w.errors, []);
});

test('answered in another tab: shows as answered here, and a 409 is explained instead of asking to try again', opts, async (t) => {
  const w = world(FIVE(), [conf(62, 'cancelar')]), house = await start(t), p = await open(t, house, w), other = await open(t, house, w, { ctx: p.context() });
  await tab(other, 42).click(); await option(other, 0).click(); await tab(other, 43).click(); await option(other, 0).click(); await leave(other);
  await until(() => w.data.avisos.length === 2, 'the other tab');
  await reread(p); await tab(p, 42).locator('small', { hasText: 'Já respondida em outro lugar' }).waitFor(); await tab(p, 42).click();
  assert.match(await p.locator('.ch-aviso').innerText(), /Valeu a resposta "Não, só um por compra"/); assert.equal(await p.locator('.ch-opcao:enabled').count(), 0); await photo(p, 'elsewhere-1440');
  // Both chose for #44, and this one had not seen it.
  await tab(p, 44).click(); await option(p, 1).click(); w.before = (r, b) => { if (b.numero === 44) { w.before = null; const x = w.data.tarefas.find((y) => y.numero === 44); w.data.avisos.push({ id: 'duvida-q44', numero: 44, titulo: x.titulo, tipo: 'duvida', quando: at(-3), pergunta: x.acao.pergunta, respostas: { [EXPORT.question]: 'CSV' }, fechado: at(0) }); x.acao = null; return { status: 409, corpo: { erro: 'Essa pergunta já foi respondida.' } }; } return null; }; await leave(p);
  await p.locator('.ch-pe .ch-estado.gone').waitFor(); assert.match(await p.locator('.ch-aviso').innerText(), /Valeu a resposta "CSV"\. A sua, "Excel", não foi usada\./); assert.equal(await p.locator('[data-k=repete]').count(), 0);
  // A confirmation that fell.
  await p.locator('.ch-aba').first().click(); await p.locator('[data-k=sim]').click(); w.data.confirmacoes = []; await leave(p);
  await p.locator('.ch-pe .ch-estado.gone').waitFor(); assert.match(await p.locator('.ch-aviso').innerText(), /não vale mais/); assert.deepEqual(w.errors, []);
});

test('several parts, several choices, text, choosing a repo and undoing: each goes whole', opts, async (t) => {
  const SCREENS = { header: 'Telas', question: 'Em quais telas?', multiSelect: true, options: [O('Entrar'), O('Criar conta'), O('Carrinho')] };
  const w = world([T(41, 'Entrar com o Google', { acao: Q('q41', LOGIN, SCREENS) }), T(42, 'Site novo', { acao: Q('repo-42', { header: 'Repo', question: 'Em qual repo eu trabalho?', options: [O('acme/loja'), O('Criar o repo privado acme/site')] }) }), T(43, 'Frete', { acao: Q('desfazer-43', { header: 'Desfazer', question: 'O que eu faço nesta PR?', options: [O('Tudo do plano'), O('Só o que falta')] }) })]);
  const p = await open(t, await start(t), w), send = p.locator('[data-k=enviar]');
  assert.deepEqual(await p.locator('.ch-passo').allTextContents(), ['1 de 2', '2 de 2']); assert.equal(await send.isDisabled(), true);
  await p.locator('[data-k=op-1]').click(); await p.locator('[data-k="1-op-0"]').click(); await p.locator('[data-k="1-op-2"]').click(); await photo(p, 'parts-1440'); await send.click();
  await tab(p, 42).click(); await option(p, 1).click(); await tab(p, 43).click(); await p.locator('[data-k=liga]').click();
  const field = p.locator('.ch-escrita'); assert.equal(await field.evaluate((n) => n === document.activeElement), true); await field.fill('Só o frete do Norte');
  await reread(p); assert.equal(await field.inputValue(), 'Só o frete do Norte'); await photo(p, 'text-1440'); await field.press('Enter'); assert.equal(await p.locator('.ch-dita').innerText(), 'Só o frete do Norte');
  await until(() => w.sent('responder').length === 3, 'the three');
  assert.deepEqual(w.sent('responder').map((b) => [b.id, b.respostas]), [['q41', { [LOGIN.question]: 'Não, pede a senha uma vez', 'Em quais telas?': 'Entrar, Carrinho' }], ['repo-42', { 'Em qual repo eu trabalho?': 'Criar o repo privado acme/site' }], ['desfazer-43', { 'O que eu faço nesta PR?': 'Só o frete do Norte' }]]);
  assert.deepEqual(w.errors, []);
});

// Every kind pedidosAbertos can produce, in one list: what it says, its buttons, and what the main one sends.
test('every kind of request is in the list, says what it is, and its button sends the right thing', opts, async (t) => {
  const pr = 'https://github.com/acme/loja/pull/9', ready = { estado: 'pr-pronta', etapa: 'pr', papeis: [], pr, prCommit: 'c1', aceitaMain: true, conflito: 'limpo', testes: { estado: 'passaram', pode: true } };
  const PLAN = { versao: 'v1', partes: ['Guardar no navegador'] }, tasks = [T(70, 'Pergunta', { acao: Q('q70', EXPORT) }), T(71, 'Plano', { estado: 'spec-para-aprovar', acao: { tipo: 'aprovar' }, plano: PLAN }), T(72, 'Parada', { estado: 'travou', motivo: '5 voltas sem passar no qa', acao: { tipo: 'retomar' } }),
    T(73, 'Limite', { estado: 'na-fila', contaParada: 'limite', podeTrocarConta: true, conta: 'pessoal' }), T(74, 'Decisão', { estado: 'travou', acao: { tipo: 'decidir' } }), T(75, 'Comentário', { ...ready, acao: { tipo: 'comentario', pr } }), T(76, 'PR', { ...ready, podeMandarNaMain: true, acao: { tipo: 'pr', pr } }), T(77, 'No ar', { estado: 'conferir', papeis: [], acao: { tipo: 'conferir' } })];
  const yes = [['responder', 'Mandar a resposta'], ['criar-repo', 'Criar o repo'], ['desfazer', 'Desfazer a mudança'], ['mudar', 'Pedir a mudança'], ['retomar', 'Retomar a tarefa'], ['criar', 'Criar as tarefas'], ['lembrar', 'Guardar a preferência'], ['cancelar', 'Cancelar a tarefa']];
  const w = world(tasks, [...yes.map(([tipo, sim], i) => conf(80 + i, tipo, { pergunta: `Pergunta de ${tipo}?`, sim, texto: `Texto de ${tipo}` })), conf(90, 'aprovar', { pergunta: 'Aprovar o plano da tarefa #90?', sim: 'Ver o plano', plano: PLAN })]);
  const p = await open(t, await start(t), w), pane = p.locator('.ch-pane'), seen = {};
  for (const n of [70, 71, 72, 73, 74, 75, 76, 77, 90]) { await tab(p, n).click(); seen[n] = [await pane.locator('h4').innerText(), (await pane.locator('.ch-bt').allTextContents()).join(' | ')]; }
  assert.deepEqual(seen, { 70: [EXPORT.question, 'Responder com texto'], 71: ['Plano para aprovar', 'Aprovar | Ver o plano | Mudar'], 72: ['Travou', 'Retomar | Responder'], 73: ['Parada no limite', 'Trocar a conta | Ver detalhes'], 74: ['Falta a sua decisão', 'Ver detalhes'],
    75: ['Comentaram na PR', 'Ver detalhes | Abrir a PR'], 76: ['PR pronta', 'Mandar na main | Abrir a PR | Ver detalhes'], 77: ['No ar, falta você conferir', 'Ver detalhes | Pedir ajuste'], 90: ['Aprovar o plano da tarefa #90?', 'Aprovar | Ver o plano | Agora não'] });
  const twice = async (k) => { await pane.locator(`[data-k=${k}]`).click(); await pane.locator(`[data-k=${k}]`).click(); };
  await tab(p, 71).click(); await twice('aprovar'); await tab(p, 72).click(); await pane.locator('[data-k=sim]').click(); await tab(p, 76).click(); await twice('main');
  // The confirmations: each has its own yes, below its text.
  await p.locator('.ch-aba.grupo').click(); const parts = pane.locator('.ch-conf'); assert.equal(await parts.count(), yes.length);
  for (const [i, [tipo, sim]] of yes.entries()) { const c = parts.nth(i); assert.match(await c.innerText(), new RegExp(`Pergunta de ${tipo}\\?[\\s\\S]*Texto de ${tipo}[\\s\\S]*${sim}[\\s\\S]*Agora não`)); await c.locator('[data-k^=sim]').click(); }
  await leave(p); await until(() => w.sent('confirmacao').length === yes.length && w.sent('main').length, 'the sends');
  assert.deepEqual([w.sent('aprovar'), w.sent('retomar'), w.sent('main')], [[{ numero: 71, versao: 'v1' }], [{ numero: 72 }], [{ numero: 76, commit: 'c1' }]]);
  assert.deepEqual(w.sent('confirmacao').map((b) => [Number(b.id.slice(-4)), b.sim]).sort(), yes.map((_, i) => [80 + i, true])); assert.deepEqual(w.errors, []);
});

test('keyboard and screen reader: tabs by arrow, Next keeps the focus, and states are announced without moving it', opts, async (t) => {
  const w = world(FIVE()), p = await open(t, await start(t), w), focus = () => p.evaluate(() => document.activeElement.dataset.k ?? document.activeElement.id), said = () => p.locator('.ch-pede [role=status]').textContent();
  assert.deepEqual(await p.evaluate(() => [document.querySelectorAll('[role=tablist] [role=tab]').length, document.querySelectorAll('[role=tab][tabindex="0"]').length, document.querySelector('[role=tabpanel]').id === document.querySelector('[aria-selected=true]').getAttribute('aria-controls')]), [5, 1, true]);
  await p.locator('[aria-selected=true]').focus(); await p.keyboard.press('ArrowDown'); assert.equal(await p.locator('[aria-selected=true] .tf-num [aria-hidden]').innerText(), '#42'); assert.match(await focus(), /^aba-/); assert.match(await said(), /#42 Cupom.*outra promoção\?/);
  await p.keyboard.press('End'); assert.match(await p.locator('[aria-selected=true]').innerText(), /#45/); await p.keyboard.press('Home');
  await option(p, 0).focus(); await p.keyboard.press('Enter'); assert.equal(await focus(), 'op-0'); assert.match(await said(), /#41 Frete por faixa de CEP\. Vai em 5 s/);
  await next(p).focus(); await p.keyboard.press('Enter'); assert.equal(await focus(), 'proxima'); await p.locator('.ch-aba .ch-sinal.sent').waitFor();
  assert.equal(await focus(), 'proxima'); assert.match(await said(), /#41.*Enviada: Tabela fixa/); assert.equal(await p.locator('[aria-selected=true] .tf-num [aria-hidden]').innerText(), '#42', 'nothing advances by itself');
  assert.deepEqual(w.errors, []);
});

for (const language of ['pt', 'en']) test(`fits from 320 to 1920, in both themes and at every size (${language})`, opts, async (t) => {
  const w = world([...FIVE(), T(46, 'Uma tarefa com um nome bem comprido que não cabe em uma linha só', { estado: 'spec-para-aprovar', acao: { tipo: 'aprovar' }, plano: { versao: 'v1', partes: ['Guardar no navegador', 'Juntar com a conta ao entrar'] } })], CONFIRMS()), p = await open(t, await start(t), w, { language });
  const problems = () => p.evaluate(() => {
    const wide = document.documentElement.clientWidth, out = [], s = document.querySelector('.ch-pede').getBoundingClientRect();
    for (const n of document.querySelectorAll('.ch-pede, .ch-pede :is(button,h4,label,.ch-estado,.ch-aviso)')) { const r = n.getBoundingClientRect(); if (r.width > 2 && !n.closest('.ch-abas') && (r.right > Math.min(wide, s.right) + 1 || r.left < s.left - 1)) out.push(`${n.className} ${Math.round(r.left)}-${Math.round(r.right)}`); }
    if (document.documentElement.scrollWidth > wide) out.push('page'); return out.slice(0, 4);
  });
  for (const theme of ['dark', 'light']) for (const size of [15, 17, 22]) for (const width of [320, 390, 800, 1920]) {
    await p.setViewportSize({ width, height: 900 }); await p.evaluate(([x, y]) => { document.documentElement.dataset.theme = x; document.documentElement.style.setProperty('--fs', `${y}px`); }, [theme, size]);
    for (const n of [0, 1, 6]) { await p.locator('.ch-aba').nth(n).click(); await p.waitForTimeout(20); assert.deepEqual(await problems(), [], `${theme} ${size} ${width} tab ${n}`); if (size === 17 && [390, 1920].includes(width)) await photo(p, `fits-${language}-${theme}-${width}-${n}`); }
  }
  assert.deepEqual(w.errors, []);
});

// The agent looks after several tasks (GRANT_ACTIONS), or several go to main: a count in the title, one task per row, and what the yes allows.
const SEVEN = ['Cupom de desconto no fim da compra', 'Frete por faixa de CEP', 'Entrar com o Google', 'Baixar as vendas do mês em planilha, com as devoluções', 'Aviso de estoque baixo', 'Fotos do produto', 'Trocar a cor do botão'].map((titulo, i) => ({ numero: 59 + i, titulo }));
for (const [width, height, theme] of [[1280, 860, 'dark'], [390, 844, 'light']]) test(`handing seven tasks to the agent: rows, main said before the tap, and an error inside with Try again (${width})`, opts, async (t) => {
  const look = conf(1, 'cuidar-tarefas', { numero: null, titulo: null, pergunta: `Deixar o agente cuidar das tarefas ${SEVEN.map((x) => `#${x.numero}`).join(', ')} até o fim?`, texto: SEVEN.map((x) => `#${x.numero} ${x.titulo}`).join('\n'), itens: SEVEN, pode: [...GRANT_ACTIONS], sim: 'Deixar o agente cuidar' });
  const w = world([], [look]), p = await open(t, await start(t), w, { width, height, theme }), card = p.locator('.ch-pede');
  assert.equal(await card.locator('h4').innerText(), 'Deixar o agente cuidar de 7 tarefas até o fim?'); assert.equal(await card.locator('.ch-texto').count(), 0);
  assert.deepEqual(await card.locator('.ch-linhas li').evaluateAll((l) => l.map((n) => [n.querySelector('.tf-num [aria-hidden]').textContent, n.querySelector('.ch-alvo > span').textContent])), SEVEN.map((x) => [`#${x.numero}`, x.titulo]));
  const line = card.locator('.ch-pode-fazer'); assert.equal(await line.innerText(), 'Sem perguntar a você, ele vai poder aprovar os planos, responder às perguntas, pedir mudanças e mandar na main.'); assert.equal(await line.locator('b').innerText(), 'mandar na main');
  assert.equal(await card.evaluate((n) => n.querySelector('.ch-pode-fazer').getBoundingClientRect().bottom <= n.querySelector('[data-k=sim]').getBoundingClientRect().top), true);
  const over = () => p.evaluate(() => [...document.querySelectorAll('.ch-pede, .ch-pede *')].filter((n) => n.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length); assert.equal(await over(), 0);
  await card.scrollIntoViewIfNeeded(); await photo(p, `grant-${width}`);
  w.before = (route) => (route === '/api/esteira/confirmacao' ? { status: 500, corpo: { erro: 'Não consegui concluir. Tente atualizar a página.' } } : null);
  await card.locator('[data-k=sim]').click(); await leave(p); await card.locator('.ch-estado.failed').waitFor();
  assert.match(await card.locator('.ch-aviso').innerText(), /Não consegui concluir/); assert.equal(await p.locator('.ch-recado').count(), 0); assert.equal(await card.locator('.ch-linhas li').count(), 7, 'the item stays'); assert.equal(await over(), 0);
  await card.locator('[data-k=repete]').scrollIntoViewIfNeeded(); await photo(p, `grant-failed-${width}`);
  w.before = null; await card.locator('[data-k=repete]').click(); await card.locator('.ch-estado.sent').waitFor(); assert.equal(w.sent('confirmacao').length, 2);
  // To main, in the order they said, and creating.
  w.data.confirmacoes = [conf(2, 'mandar-main', { numero: null, titulo: null, pergunta: 'Mandar na main as tarefas #59, #60, #61, nesta ordem?', itens: SEVEN.slice(0, 3), sim: 'Mandar na main' }), conf(3, 'criar', { numero: null, titulo: null, pergunta: 'Criar mais 2 tarefas?', sim: 'Criar as tarefas', tarefas: [{ titulo: 'Troca a cor', pedido: 'Troca a cor do botão\npara verde', repo: 'acme/loja', modo: 'cuidadosa' }, { titulo: 'Sobe o node', pedido: 'Sobe o node', repo: null, modo: null }] })];
  await p.reload(); await p.locator('.ch-conf').first().waitFor();
  assert.deepEqual(await p.locator('.ch-conf h4').allTextContents(), ['Mandar 3 tarefas na main, nesta ordem?', 'Criar mais 2 tarefas?']); assert.equal(await p.locator('.ch-linhas li').count(), 3); assert.equal(await over(), 0); await photo(p, `main-and-create-${width}`);
  assert.deepEqual(w.errors, []);
});

const REASON = 'Os testes não rodam neste computador: o banco de **outro projeto** está usando a porta 5432.\n\nPosso usar outra porta, ou você fecha o outro banco? Estou esperando você escolher.';
for (const [width, height, theme] of [[1280, 860, 'dark'], [390, 844, 'light']]) test(`stuck: what the agent said last is under the reason, and answering comes first when resuming changes nothing (${width})`, opts, async (t) => {
  const stuck = (n, motivo, x = {}) => T(n, `Tarefa ${n}`, { estado: 'travou', etapa: 'dev', papeis: [{ id: 'dev', nome: 'Dev' }], motivo, acao: { tipo: 'retomar' }, ...x });
  const w = world([stuck(71, '2 voltas sem mudar nada'), stuck(72, 'a mesma falha 3 vezes'), stuck(73, '5 voltas sem passar no qa')]);
  w.said = { 71: [{ role: 'assistant', texto: 'Comecei.' }, { role: 'assistant', texto: REASON }, { role: 'user', texto: 'ok' }, { role: 'assistant', texto: '_Parado a pedido._', parado: true }], 72: [{ role: 'assistant', texto: 'palavra '.repeat(200) }] };
  const p = await open(t, await start(t), w, { width, height, theme });
  const box = p.locator('.ch-falou'), buttons = () => p.locator('.ch-pane .ch-acoes .ch-bt').evaluateAll((l) => l.map((b) => [b.textContent, b.classList.contains('cheio')]));
  await box.waitFor(); assert.deepEqual([...new Set(w.reads)], [71], 'only the one on the panel is read');
  assert.equal(await box.locator('p').innerText(), REASON.replaceAll('**', '').replace('\n\n', '\n')); assert.match(await p.locator('.ch-pane').innerText(), /2 voltas sem mudar nada[\s\S]*O que o agente disse por último/);
  assert.deepEqual(await buttons(), [['Responder', true], ['Retomar', false]]); await photo(p, `stuck-${width}`);
  await tab(p, 72).click(); await box.waitFor(); const cut = await box.locator('p').innerText(); assert.ok(cut.length <= 321 && cut.endsWith('palavra…'), cut); assert.deepEqual((await buttons())[0], ['Responder', true]);
  // Not said, or not read: the card is the usual one, and resuming is the way on.
  await tab(p, 73).click(); await until(() => w.reads.includes(73), 'the read'); assert.equal(await box.count(), 0); assert.deepEqual(await buttons(), [['Retomar', true], ['Responder', false]]);
  await tab(p, 71).click(); const opened = p.waitForRequest((r) => r.url().includes('/api/esteira/card?') && r.url().includes('numero=71')); await box.getByRole('button', { name: 'Ver tudo' }).click(); await opened;
});

test('every action a grant allows has its words on the screen', async () => { const { GRANTED } = await import('../public/chat-tasks.mjs'); assert.deepEqual(Object.keys(GRANTED).toSorted(), [...GRANT_ACTIONS].toSorted()); });
