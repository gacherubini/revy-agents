// The Developer on the person's own computer, through the real dashboard: connecting, choosing, and what the screens say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { criarServidor } from './server.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { bancoDeTeste, semBanco } from '../../ops/tests/database-fixture.mjs';
import { ate } from '../../ops/tests/pipeline-fixture.mjs';
import { atPlace, criarCard, evento, eventos, lerCard, listarCards, mudar } from '../../ops/pipeline/cards.mjs';
import { connectHome } from '../../ops/pipeline/link/home.mjs';
import { LINK_VERSION } from '../../ops/pipeline/link/operations.mjs';

const DEV = { nome: 'Dev', personagem: 'trabalho', faz: 'programa', instrucoes: 'x', modelo: 'claude', contas: [] };
async function open(t, { place = 'computer', terminal = false, claudeCode } = {}) {
  const banco = await bancoDeTeste(t, { migrado: true }), raiz = mkdtempSync(join(tmpdir(), 'home-dash-')); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado']) mkdirSync(join(raiz, d)); writeFileSync(join(raiz, '.env'), '');
  const put = (n, v) => writeFileSync(join(raiz, 'config', n), JSON.stringify(v));
  put('cliente.json', { modulos: { desenvolvedor: true }, terminal, esteira: { donosMain: [], orgsBarradas: [] } }); const people = (bia) => put('pessoas.json', { ana: { dono: true }, bia }); people({ dono: true });
  put('agentes.json', { agentes: { dev: { ...DEV, esteira: { place } } } });
  definirSenha(raiz, 'ana', 'senha-da-ana-123'); definirSenha(raiz, 'bia', 'senha-da-bia-123');
  const s = criarServidor({ raiz, senha: 'x', sincronizar: () => ({ status: 'ok' }), pausaSync: 0, env: {}, banco: async () => banco, agora: () => Date.now(), ...(claudeCode && { claudeCode }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise((r) => { s.closeAllConnections(); s.close(r); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const enter = async (usuario, senha) => {
    const cookie = (await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha }) })).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const get = async (path) => { const r = await fetch(url + path, { headers: { cookie } }); return { status: r.status, body: await r.json().catch(() => null) }; }, { csrf } = (await get('/api/agentes')).body;
    return { get, post: async (path, body) => { const r = await fetch(url + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; } };
  };
  const connect = async (body) => { const r = await fetch(`${url}/link/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Mac de casa', platform: 'darwin', version: LINK_VERSION, ...body }) }); return { status: r.status, body: await r.json() }; };
  return { banco, url, raiz, connect, ana: await enter('ana', 'senha-da-ana-123'), // Someone of the team, who is no longer an owner.
    bia: async () => { const b = await enter('bia', 'senha-da-bia-123'); people({ agentes: ['dev'] }); return b; } };
}
const dbTest = (name, fn) => test(name, { skip: semBanco }, fn);

dbTest('only the owner connects and removes a computer; without a key the link answers nothing', async (t) => {
  const p = await open(t), bia = await p.bia();
  for (const path of ['/api/esteira/computador/pedir', '/api/esteira/computador/remover']) assert.ok([401, 403].includes((await bia.post(path, {})).status), 'no longer an owner');
  assert.ok([401, 403].includes((await bia.get('/api/esteira/computador')).status));
  assert.equal((await fetch(`${p.url}/api/esteira/computador/pedir`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  for (const path of ['/link/do', '/link/next', '/link/file?card=1&path=spec.md', '/link/x']) for (const headers of [{}, { authorization: 'Bearer x' }]) assert.equal((await fetch(p.url + path, { headers, method: path === '/link/do' ? 'POST' : 'GET' })).status, 401, path);
  assert.equal((await p.connect({ ticket: 'made up' })).status, 401);
  assert.deepEqual((await p.ana.get('/api/esteira/computador')).body.computador, null);
  const { ticket } = (await p.ana.post('/api/esteira/computador/pedir', {})).body, old = await p.connect({ ticket, version: LINK_VERSION - 1 });
  assert.deepEqual([old.status, old.body.update], [426, 'computer']);
  assert.equal((await p.connect({ ticket })).status, 401, 'used once');
  const again = (await p.ana.post('/api/esteira/computador/pedir', {})).body.ticket, { id, key } = (await p.connect({ ticket: again })).body;
  const c = (await p.ana.get('/api/esteira/computador')).body.computador;
  assert.deepEqual([c.id, c.name, c.connected, JSON.stringify(c).includes(key)], [id, 'Mac de casa', false, false]);
  assert.deepEqual((await p.ana.post('/api/esteira/computador/remover', { id })).body, { removido: true });
  assert.equal((await fetch(`${p.url}/link/next`, { headers: { authorization: `Bearer ${key}`, 'x-revy-link': String(LINK_VERSION) } })).status, 401);
});

dbTest('a task goes to the computer, the screens say what it waits for, and it works there without a terminal on the server', async (t) => {
  const p = await open(t);
  const ask = () => p.ana.post('/api/esteira/criar', { agente: 'dev', repo: 'acme/x', pedido: 'Exporta CSV' });
  const none = await ask(); assert.equal(none.status, 409); assert.match(none.body.erro, /nenhum está conectado/);
  const { ticket } = (await p.ana.post('/api/esteira/computador/pedir', {})).body, { id, key } = (await p.connect({ ticket })).body;
  const made = await ask(); assert.equal(made.status, 200, JSON.stringify(made.body));
  const { numero } = made.body.card, shown = async () => (await p.ana.get('/api/esteira/cards?agente=dev')).body.cards.find((c) => c.numero === numero);
  let c = await shown();
  assert.deepEqual([c.computador, c.espera.frase, c.espera.tipo, c.conta], ['Mac de casa', 'Esperando o seu computador ligar.', 'computador', null]);
  assert.equal((await p.ana.post('/api/esteira/mensagem', { numero, texto: 'com cabeçalho' })).body.waiting, true);
  assert.deepEqual([(c = await shown()).espera.frase, c.esperandoVoce], ['Guardei. Faço assim que o seu computador ligar.', false]);
  assert.equal((await p.ana.get('/api/esteira/opcoes?agente=dev')).body.semAcesso, null);
  const done = [], home = connectHome({ url: p.url, key, onAction: async (name, args) => { done.push([name, args[0]?.texto ?? args[0]]); return { entregue: true }; } }); t.after(() => home.close());
  await ate(async () => (await shown()).espera === null && done.length === 2);
  assert.deepEqual(done, [['adotar', numero], ['mensagem', 'com cabeçalho']]);
  await home.ask('alive', [{ cards: { [numero]: { fase: { nome: 'checagem', texto: 'Rodando os testes', desde: Date.now() }, ocupado: true, espera: null } }, talks: [{ conversa: c.conversa, texto: 'Lendo', etapa: 'dev', dono: 'bia' }, { conversa: randomUUID(), texto: 'x' }], now: Date.now() }]);
  const one = (await p.ana.get(`/api/esteira/card?conversa=${c.conversa}`)).body;
  assert.deepEqual([one.fase.texto, one.podeParar], ['Rodando os testes', true]);
  assert.deepEqual((await p.ana.get('/api/esteira/vps')).body.conversas.map((x) => [x.conversa, x.dono, x.card]), [[c.conversa, 'ana', numero]]);
  assert.equal((await p.ana.post('/api/esteira/app/abrir', { numero })).status, 404, 'its PR is not ready');
  await home.ask('alive', [{ cards: {}, talks: [], pause: true }]);
  assert.equal((await shown()).espera.frase, 'Pausado no seu computador.');
  home.close();
  await p.ana.post('/api/esteira/computador/remover', { id });
  c = await shown(); assert.deepEqual([c.espera.frase, c.computador, c.atHome], ['O computador desta tarefa foi removido.', null, true]);
  const back = (await p.connect({ ticket: (await p.ana.post('/api/esteira/computador/pedir', {})).body.ticket, previous: key })).body;
  assert.equal(back.id, id, 'the same computer comes back to its tasks'); assert.notEqual(back.key, key);
  assert.equal((await p.ana.post('/api/esteira/cancelar', { numero })).status, 200);
});

dbTest('the app of a card that ran on the computer opens there: the server only asks, and shows what it says', async (t) => {
  const p = await open(t), { ticket } = (await p.ana.post('/api/esteira/computador/pedir', {})).body, { id, key } = (await p.connect({ ticket })).body;
  const { numero } = (await p.ana.post('/api/esteira/criar', { agente: 'dev', repo: 'acme/x', pedido: 'Exporta CSV' })).body.card, PR = 'https://github.com/acme/x/pull/4';
  const go = (what, body = {}) => p.ana.post(`/api/esteira/app/${what}`, { numero, ...body }), read = async () => (await p.ana.get(`/api/esteira/app?numero=${numero}`)).body.app;
  const asked = []; let answer = null, old = false;
  const home = connectHome({ url: p.url, key, onAction: async (name, args) => {
    if (!name.startsWith('look.app.')) return { entregue: true };
    if (old) throw Object.assign(new Error('not on the list'), { status: 400 });
    asked.push([name, ...args]); if (answer instanceof Error) throw answer; return answer;
  } }); t.after(() => home.close());
  await ate(async () => (await p.ana.get('/api/esteira/computador')).body.computador?.connected);
  await p.banco.consultar("update esteira_cards set estado = 'pr-pronta', pr = $2 where numero = $1", [numero, PR]); await evento(p.banco, numero, 'pr', { pr: PR, commit: 'c1' });
  mkdirSync(join(p.raiz, 'estado', 'esteira', String(numero)), { recursive: true }); writeFileSync(join(p.raiz, 'estado', 'esteira', String(numero), 'app.json'), JSON.stringify({ comando: 'npm start' }));
  const here = { numero, tarefa: true, computador: 'Mac de casa' }; assert.deepEqual(await read(), { ...here, estado: 'pronto' });
  // An app from before this says so, instead of "not on the list".
  old = true; const before = await go('abrir'); assert.equal(before.status, 409); assert.match(before.body.erro, /Atualize o aplicativo/); old = false;
  answer = { numero, tarefa: true, estado: 'abrindo', passo: 1, progresso: 0.3, faltaS: 9 };
  assert.deepEqual((await go('abrir')).body.app, { ...here, estado: 'abrindo', passo: 1, progresso: 0.3, faltaS: 9 }); assert.deepEqual(asked, [['look.app.open', numero, { tarefa: true, commit: 'c1' }]]);
  // It opened: said with what is alive there. Nothing beyond what the screen uses passes.
  const alive = (app) => home.ask('alive', [{ cards: {}, talks: [], now: Date.now(), app }]);
  await alive({ numero, tarefa: true, estado: 'aberto', acesso: [{ usuario: 'ana', senha: 'x', outro: 1 }], prCommit: 'c1', url: 'http://127.0.0.1:1/#ticket' });
  assert.deepEqual(await read(), { ...here, estado: 'aberto', acesso: [{ usuario: 'ana', senha: 'x' }] });
  answer = { numero, tarefa: true, estado: 'aberto', acesso: [], prCommit: 'c1' }; const entered = await go('entrar'); assert.deepEqual([entered.status, entered.body.url, asked.at(-1)[0]], [200, undefined, 'look.app.enter']);
  await evento(p.banco, numero, 'pr', { pr: PR, commit: 'c2' }); assert.equal((await read()).antiga, true);
  await alive({ numero: 99999, tarefa: true, estado: 'aberto' }); assert.equal((await read()).estado, 'pronto', 'a card that does not run there says nothing');
  answer = null; await alive({ numero, tarefa: true, estado: 'aberto', acesso: [] }); assert.equal((await go('parar')).body.app.estado, 'pronto'); assert.equal(asked.at(-1)[0], 'look.app.stop');
  answer = Object.assign(new Error('Sem navegador.'), { status: 409 }); assert.equal((await go('abrir')).status, 409);
  // The server knows how to open it, that computer does not: the screen offers to find out, there.
  answer = Object.assign(new Error('x'), { status: 409, code: 'sem-receita' }); assert.deepEqual((await go('abrir')).body.app, { ...here, estado: 'descobrir' });
  answer = null; assert.deepEqual((await go('pedir')).body.app, { ...here, estado: 'descobrir', pedido: true }); assert.deepEqual(asked.at(-1), ['look.app.ask', numero, { tipo: 'descobrir' }]);
  // Off: nothing is open as far as anyone here knows, and asking says why it cannot be.
  answer = null; await alive({ numero, tarefa: true, estado: 'aberto', acesso: [] }); await p.ana.post('/api/esteira/computador/remover', { id });
  assert.equal((await go('abrir')).status, 409);
});

dbTest('away for more than ten minutes with a task waiting: one notice, not one per check', async (t) => {
  const { developerAtHome } = await import('../../ops/pipeline/link/developer.mjs'), banco = await bancoDeTeste(t, { migrado: true }), said = [];
  const make = () => developerAtHome({ raiz: tmpdir(), banco, local: {}, conversas: {}, placeOf: () => true, sincronizar: async () => ({}), avisos: { dizer: async (texto, conversa) => { said.push([texto, conversa]); } } }), one = make(); t.after(() => one.close());
  const { id } = await one.computers.connect({ ticket: one.computers.newTicket(), name: 'PC', platform: 'win32', version: LINK_VERSION });
  const card = await criarCard(atPlace(banco, id), { agente: 'dev', pessoa: 'ana', titulo: 'x', pedido: 'x', conversa: randomUUID() });
  await one.tell(); assert.equal(said.length, 0, 'it was here a moment ago');
  await banco.consultar("update developer_computers set last_seen = now() - interval '11 minutes'");
  await one.tell(); await one.tell(); const other = make(); t.after(() => other.close()); await other.tell();
  assert.deepEqual(said.map((s) => s[1]), [card.conversa]);
  assert.equal((await eventos(banco, card.numero)).length, 1); await mudar(banco, card.numero, { estado: 'cancelado' });
  assert.equal((await listarCards(banco)).length, 1); assert.equal((await lerCard(banco, card.numero)).computer, id);
});

dbTest('paused is remembered by a server that starts again, and is not told as being off', async (t) => {
  const { developerAtHome } = await import('../../ops/pipeline/link/developer.mjs'), banco = await bancoDeTeste(t, { migrado: true }), said = [];
  const make = () => { const one = developerAtHome({ raiz: tmpdir(), banco, local: {}, conversas: { registrar: async () => {} }, placeOf: () => true, sincronizar: async () => ({}), avisos: { dizer: async (texto) => { said.push(texto); } } }); t.after(() => one.close()); return one; };
  const one = make(), { id, key } = await one.computers.connect({ ticket: one.computers.newTicket(), name: 'PC', platform: 'win32', version: LINK_VERSION });
  const card = await criarCard(atPlace(banco, id), { agente: 'dev', pessoa: 'ana', titulo: 'x', pedido: 'x', conversa: randomUUID() });
  const server = (await import('node:http')).createServer((q, r) => one.link.handle(q, r)); await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); t.after(() => { server.closeAllConnections(); server.close(); });
  let fails = true; const home = connectHome({ url: `http://127.0.0.1:${server.address().port}`, key, onAction: async () => { await new Promise((ok) => setTimeout(ok, 200)); if (fails) throw Object.assign(new Error('Este card não está com a PR pronta.'), { status: 409 }); } }); t.after(() => home.close());
  await ate(() => one.link.online(id));
  assert.equal((await one.link.ask(id, 'aprovar', [card.numero], { card: card.numero, ms: 20 })).waiting, true);
  await ate(() => said.length === 1); const why = 'Não consegui fazer o que você pediu: Este card não está com a PR pronta.';
  assert.deepEqual([said, (await eventos(banco, card.numero)).filter((e) => e.tipo === 'aviso').map((e) => e.dados.texto)], [[why], [why]]);
  await home.ask('alive', [{ cards: {}, talks: [], pause: true }]); home.close();
  await banco.consultar("update developer_computers set last_seen = now() - interval '11 minutes'");
  const other = make(); await other.tell();
  assert.deepEqual([said.length, other.waitOf(await lerCard(banco, card.numero)).frase, (await other.status()).paused], [1, 'Pausado no seu computador.', true]);
});

dbTest("the Monitor's row of a reply: only for a card of that computer, and whose it is comes from the card", async (t) => {
  const { developerAtHome } = await import('../../ops/pipeline/link/developer.mjs'), { databaseTurns } = await import('../../ops/observability/turns.mjs'), banco = await bancoDeTeste(t, { migrado: true }), turns = databaseTurns(async () => banco);
  const one = developerAtHome({ raiz: tmpdir(), banco, local: {}, conversas: {}, placeOf: () => true, sincronizar: async () => ({}), writeTurn: (row) => turns.registrar(row) }); t.after(() => one.close());
  const { id, key } = await one.computers.connect({ ticket: one.computers.newTicket(), name: 'PC', platform: 'win32', version: LINK_VERSION }), born = (computer) => criarCard(atPlace(banco, computer), { agente: 'dev', pessoa: 'ana', titulo: 'x', pedido: 'x', conversa: randomUUID() });
  const mine = await born(id), other = await born(null);
  const server = (await import('node:http')).createServer((q, r) => one.link.handle(q, r)); await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); t.after(() => { server.closeAllConnections(); server.close(); });
  const home = connectHome({ url: `http://127.0.0.1:${server.address().port}`, key }); t.after(() => home.close());
  const row = { pessoa: 'bia', agente: 'horta', canal: 'whatsapp', motor: 'claude-code', modelo: 'claude', sessao: randomUUID(), conversa: other.conversa, etapa: 'dev', quando: Date.now(), duracaoMs: 5, entrada: 7, ferramentas: [], resultado: 'ok' };
  await home.ask('turn', [{ ...row, card: mine.numero }]); await home.ask('turn', [{ ...row, card: mine.numero }]);
  for (const card of [other.numero, 999, undefined]) await assert.rejects(home.ask('turn', [{ ...row, sessao: randomUUID(), card }]), (e) => e.status === 404);
  const { rows } = await banco.consultar('select pessoa, agente, canal, conversa, card, entrada from turnos');
  assert.deepEqual(rows.map((r) => ({ ...r, card: Number(r.card), entrada: Number(r.entrada) })), [{ pessoa: 'ana', agente: 'dev', canal: 'fabrica', conversa: mine.conversa, card: mine.numero, entrada: 7 }]);
});

dbTest('a task about the folder of Revy itself still needs Full access: it runs on the server', async (t) => {
  const p = await open(t), { setBrain } = await import('../../ops/pipeline/config.mjs'); setBrain('acme/brain'); t.after(() => setBrain(null));
  await p.connect({ ticket: (await p.ana.post('/api/esteira/computador/pedir', {})).body.ticket });
  const r = await p.ana.post('/api/esteira/criar', { agente: 'dev', repo: 'acme/brain', pedido: 'arruma a rotina' });
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.match(r.body.erro, /Acesso completo|terminal/);
  const here = await criarCard(atPlace(p.banco, null), { agente: 'dev', pessoa: 'ana', titulo: 'x', pedido: 'x', conversa: randomUUID() });
  assert.equal((await p.ana.post('/api/esteira/mensagem', { numero: here.numero, texto: 'oi', agente: 'dev' })).status, 409, 'the agent in the request does not open a card of the server');
});

dbTest('with the setting on the server nothing changes: no computer is needed', async (t) => {
  const p = await open(t, { place: null });
  const r = await p.ana.post('/api/esteira/criar', { agente: 'dev', repo: 'acme/x', pedido: 'x' });
  assert.equal(r.status, 409); assert.match(r.body.erro, /Acesso completo|terminal/);
});

dbTest('which Claude account is on the computer: kept from what it says, asked now with fresh, and named as the account here', async (t) => {
  const { criarClaudeCode } = await import('./claude-code.mjs'), folder = mkdtempSync(join(tmpdir(), 'home-claude-')); t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, 'config')); writeFileSync(join(folder, 'config', 'cliente.json'), JSON.stringify({ modulos: { contasClaude: true } }));
  writeFileSync(join(folder, 'config', 'contas-claude.json'), JSON.stringify({ padrao: 'pessoal', contas: ['pessoal', 'casa', 'sem-leitura'].map((nome) => ({ nome })) }));
  // The accounts of the server: "casa" is the one of the computer; the last could not be read.
  let runs = 0; const identity = async ({ configDir }) => { runs++; const d = configDir ?? ''; return /sem-leitura$/.test(d) ? null : { state: 'signed', email: /casa$/.test(d) ? 'ana@example.com' : 'outra@example.com', plan: 'pro', org: null }; };
  const p = await open(t, { claudeCode: criarClaudeCode({ raiz: folder, env: {}, identity, login: async () => ({ estado: 'logado', dica: '' }) }) });
  const look = async (q = '') => (await p.ana.get(`/api/esteira/computador?agente=dev${q}`)).body, { key } = (await p.connect({ ticket: (await p.ana.post('/api/esteira/computador/pedir', {})).body.ticket })).body;
  let r = await look(); assert.deepEqual([r.works, r.computador.claude], [true, null], 'an app from before this says nothing');
  assert.equal((await p.ana.get('/api/esteira/computador?agente=outro')).body.works, false);
  const ANA = { state: 'signed', email: 'ana@example.com', plan: 'max', org: 'o1' }; let there = ANA; const asked = [];
  const home = connectHome({ url: p.url, key, onAction: async (name) => { asked.push(name); if (there === null) throw Object.assign(new Error('not on the list'), { status: 400 }); return there; } }); t.after(() => home.close());
  await home.ask('alive', [{ cards: {}, talks: [], claude: { ...ANA, token: 'secret' } }]);
  r = await look(); assert.deepEqual(r.computador.claude, { state: 'signed', email: 'ana@example.com', plan: 'max', account: 'casa', others: ['pessoal'] });
  const before = runs, plain = (await p.ana.get('/api/esteira/computador')).body; assert.deepEqual(['claude' in plain.computador, 'works' in plain, runs], [false, false, before], 'the settings poll runs no claude and gets no email');
  await home.ask('alive', [{ cards: {}, talks: [], claude: { state: 'unknown' } }]); assert.equal((await look()).computador.claude.account, 'casa', 'not knowing now keeps what it said');
  await home.ask('alive', [{ cards: {}, talks: [] }]); assert.equal((await look()).computador.claude.account, 'casa', 'a beat without it changes nothing');
  await ate(async () => (await look()).computador.connected);
  there = { state: 'out' }; assert.equal((await look()).computador.claude.state, 'signed'); assert.equal(asked.length, 0);
  assert.deepEqual((await look('&fresh=1')).computador.claude, { state: 'out' }); assert.deepEqual(asked, ['look.claude']);
  assert.deepEqual((await look()).computador.claude, { state: 'out' }, 'and it is kept');
  there = null; assert.deepEqual((await look('&fresh=1')).computador.claude, { state: 'out' }, 'an app that cannot answer: the last known stays');
  assert.equal((await p.banco.consultar('select claude from developer_computers')).rows.some((x) => JSON.stringify(x).includes('secret')), false);
  there = ANA; assert.equal((await look('&fresh=1')).computador.claude.account, 'casa');
  assert.deepEqual((await p.banco.consultar("select result from developer_link_actions where name = 'look.claude'")).rows.map((x) => x.result), [null, null, null]);
  await p.ana.post('/api/esteira/computador/remover', { id: r.computador.id });
  assert.deepEqual((await p.banco.consultar('select claude from developer_computers')).rows, [{ claude: null }], 'removed, its account leaves too');
});
