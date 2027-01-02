// Marking a connection as "the team uses it", on the real server, against a made-up system with a real login.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarServidor } from './server.mjs';
import { SYSTEM_MCP, SYSTEM_TOOLS, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { createTeamLogin } from '../../ops/connections/team-login.mjs';
import { arquivoConexao, arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';

const ANA = { channel: 'whatsapp', agent: 'revy', to: '+5551900000001' };
const OPEN_MCP = 'https://open.test/mcp', TOKEN_MCP = 'https://token.test/mcp';
// A system that asks for no login at all.
const openSystem = (o) => {
  const m = JSON.parse(o.body);
  return new Response(m.id === undefined ? null : JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'tools/list' ? { tools: SYSTEM_TOOLS.slice(0, 1) } : {} }), { status: m.id === undefined ? 202 : 200 });
};

async function start(t, { domain = 'painel.test', people } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'team-mark-')), system = createFakeSystem(), gateway = { runs: 0, refuses: false };
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config/perfis'), { recursive: true }); await mkdir(join(root, 'estado')); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify(people ?? { rui: { dono: true }, ana: { numero: ANA.to }, caio: { telegram: { id: 77 } } }));
  await writeFile(join(root, 'config/perfis/ana.json'), JSON.stringify({ nome: 'Ana Lima' }));
  await writeFile(arquivoIntegracoes(root), '{}');
  // token.test is the made-up system without an automatic login: it only takes a pasted token.
  const tokenSystem = async (url, o) => {
    if (url !== TOKEN_MCP) return new Response('', { status: 404 });
    const r = await system.fetch(SYSTEM_MCP, o), headers = new Headers(r.headers);
    headers.delete('www-authenticate');
    return new Response(r.status === 202 ? null : await r.text(), { status: r.status, headers });
  };
  const net = (url, o = {}) => (String(url).startsWith('https://open.test') ? openSystem(o) : String(url).startsWith('https://token.test') ? tokenSystem(String(url), o) : system.fetch(url, o));
  const s = criarServidor({ raiz: root, senha: 'x', env: { PAINEL_DOMINIO: domain }, buscarFontes: async (url, o) => net(url, o), sincronizar: () => ({ status: 'ok' }), pausaSync: 0, buscar: async () => ({ json: async () => ({}) }),
    regenerarConfig: async () => { gateway.runs++; if (gateway.refuses) throw new Error('refused'); } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const signIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const headers = { cookie: signIn.headers.get('set-cookie').split(';')[0] }, { csrf } = await (await fetch(`${url}/api/agente`, { headers })).json();
  const said = []; // everything the dashboard answered
  const get = async (path) => { const text = await (await fetch(url + path, { headers })).text(); said.push(text); return JSON.parse(text); };
  const post = async (path, body) => {
    const r = await fetch(url + path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) }), text = await r.text();
    said.push(text);
    return { status: r.status, ...JSON.parse(text) };
  };
  const goBack = async (address) => (await fetch(url + new URL(address).pathname + new URL(address).search, { headers, redirect: 'manual' })).headers.get('location');
  const saved = async () => JSON.parse(await readFile(arquivoIntegracoes(root), 'utf8')), registry = async () => JSON.parse(await readFile(arquivoPessoas(root), 'utf8'));
  const row = async (id = 'hours') => (await get('/api/estado')).conexoes.find((c) => c.sistema?.id === id)?.sistema;
  // The owner pastes the address, signs in on the system's page and releases the tools.
  async function connect({ equipe, mark, address = SYSTEM_MCP, id = 'hours' } = {}) {
    const begun = await post('/api/fontes/entrar', { id, nome: 'Hours', url: address, ...(equipe !== undefined && { equipe }) });
    const back = await goBack(system.approve(begun.url, 'rui@co'));
    const tools = await post('/api/fontes/ferramentas', { id: begun.id });
    return { begun, back, tools, done: await post('/api/fontes/confirmar', { id: begun.id, ...(mark !== undefined && { equipe: mark }) }) };
  }
  const access = createTeamAccess({ root, fetch: system.fetch }), login = createTeamLogin({ root, access, fetch: system.fetch, domain: 'painel.test' });
  // Each person's own login, already confirmed.
  const signedIn = (person) => access.save({ person, connection: 'hours', grant: { url: SYSTEM_MCP, access: system.tokenFor(`${person}@co`), clientId: 'c', revogacao: 'https://system.test/revoke' } });
  return { root, url, system, gateway, access, login, get, post, goBack, saved, registry, row, connect, signedIn, said };
}

test('the mark made with the address survives the trip to the login, and the address is pasted once', async (t) => {
  const { connect, saved, row, gateway } = await start(t);
  const { back, tools } = await connect({ equipe: true });
  assert.equal(back, '/conexoes?fonte=hours');
  assert.deepEqual([tools.equipe, tools.podeEquipe], [true, true]);
  assert.deepEqual(tools.ferramentas.map((f) => [f.nome, f.muda]), [['list_hours', false], ['acao_add_hours', true]]);
  const { hours } = await saved();
  assert.equal(hours.equipe, true);
  assert.deepEqual(hours.definitions.map((d) => d.name), ['list_hours', 'add_hours']);
  assert.equal(gateway.runs, 1);
  assert.deepEqual(await row(), { id: 'hours', endereco: 'system.test/mcp', leem: 1, mudam: 1, equipe: true, podeEquipe: true, entraram: [], pessoas: 2 });
});

test('without the mark it stays off; the choice made with the tools on screen wins over the one made with the address', async (t) => {
  const { connect, saved, gateway } = await start(t);
  const { tools } = await connect();
  assert.equal(tools.equipe, false);
  assert.deepEqual([(await saved()).hours.equipe, gateway.runs], [undefined, 0]);
  await connect({ equipe: true, mark: false });
  assert.equal((await saved()).hours.equipe, undefined);
  await connect({ mark: true });
  assert.equal((await saved()).hours.equipe, true);
  // Signing in again never takes the mark off by itself: that is done in the list, which says who loses the access.
  await connect({ mark: false });
  assert.equal((await saved()).hours.equipe, true);
});

test('a login that did not end goes back to Connections, and nothing is connected', async (t) => {
  const { post, goBack, saved } = await start(t);
  const { url } = await post('/api/fontes/entrar', { id: 'hours', nome: 'Hours', url: SYSTEM_MCP, equipe: true }), state = new URL(url).searchParams.get('state');
  assert.equal(await goBack(`https://painel.test/api/fontes/retorno?error=access_denied&state=${state}`), '/conexoes?fonte_erro=hours');
  assert.equal(await goBack(`https://painel.test/api/fontes/retorno?error=access_denied&state=${state}`), '/mapa?fonte_erro=1');
  assert.deepEqual(await saved(), {});
});

test('a system already connected is marked and unmarked without the address; unmarking cuts the team and leaves the owner in', async (t) => {
  const { connect, post, row, saved, system, access, login, signedIn, gateway } = await start(t);
  await connect();
  assert.equal((await post('/api/fontes/equipe', { id: 'hours', equipe: true })).status, 200);
  assert.deepEqual((await saved()).hours.definitions.map((d) => d.name), ['list_hours', 'add_hours']);
  signedIn('ana'); signedIn('caio');
  assert.deepEqual((await row()).entraram, ['Ana Lima', 'Caio']);
  const { url } = await login.invite({ person: 'ana', connection: 'hours', chat: ANA });
  const off = await post('/api/fontes/equipe', { id: 'hours', equipe: false });
  assert.deepEqual([off.status, off.removed, off.unconfirmed], [200, 2, []]);
  assert.deepEqual(system.revoked.toSorted(), ['ana@co', 'caio@co']);
  assert.deepEqual([access.list({ connection: 'hours' }), login.pending(), login.peek(url.split('/').at(-1))], [[], [], null]);
  const { hours } = await saved();
  assert.deepEqual([hours.equipe, hours.definitions, hours.tools], [undefined, undefined, ['acao_add_hours', 'list_hours']]);
  assert.equal(gateway.runs, 2);
  assert.equal((await post('/api/fontes/ferramentas', { id: 'hours' })).ferramentas.length, 2); // with the owner's own access
});

test('the system does not confirm the cut: the access is gone here, and the answer says whose to check', async (t) => {
  const { connect, post, system, access, signedIn } = await start(t);
  await connect({ equipe: true }); signedIn('ana');
  system.down = true;
  const off = await post('/api/fontes/equipe', { id: 'hours', equipe: false });
  assert.deepEqual([off.status, off.removed, off.unconfirmed], [200, 1, ['Ana Lima']]);
  assert.deepEqual(access.list(), []);
});

test('connected with a pasted token and marked: the answer says no link will be sent', async (t) => {
  const { post, system, saved } = await start(t);
  const begun = await post('/api/fontes/entrar', { id: 'hours', nome: 'Hours', url: TOKEN_MCP, equipe: true });
  assert.equal(begun.pedeToken, true);
  assert.equal((await post('/api/fontes/token', { id: 'hours', token: system.tokenFor('rui@co') })).status, 200);
  const done = await post('/api/fontes/confirmar', { id: 'hours', equipe: true });
  assert.deepEqual([done.status, done.equipe, done.soToken, (await saved()).hours.equipe], [200, true, true, true]);
});

test('a system that asks for no login cannot be marked', async (t) => {
  const { post, saved, row, gateway } = await start(t);
  assert.deepEqual(await post('/api/fontes/entrar', { id: 'open', nome: 'Open', url: OPEN_MCP, equipe: true }).then((r) => [r.conectado, r.id]), [true, 'open']);
  assert.deepEqual(await post('/api/fontes/ferramentas', { id: 'open' }).then((r) => [r.equipe, r.podeEquipe]), [false, false]);
  const no = await post('/api/fontes/confirmar', { id: 'open', equipe: true });
  assert.deepEqual([no.status, no.erro], [400, 'Este sistema não pede login, então a equipe não pode usar.']);
  assert.deepEqual(await saved(), {});
  assert.equal((await post('/api/fontes/confirmar', { id: 'open' })).status, 200);
  assert.equal((await post('/api/fontes/equipe', { id: 'open', equipe: true })).status, 400);
  assert.deepEqual([(await saved()).open.equipe, (await row('open')).podeEquipe, gateway.runs], [undefined, false, 0]);
});

test('marking takes the old grants of that system off the sheets, and unmarking does not bring them back', async (t) => {
  const old = { tool: 'hours__list_hours', modo: 'leitura' }, other = { tool: 'stock__list_items', modo: 'leitura' };
  const { connect, post, get, registry } = await start(t, { people: { rui: { dono: true }, ana: { numero: ANA.to, liberado: [old, other] } } });
  await connect();
  assert.ok((await get('/api/pessoas')).apps.some((a) => a.slug === 'hours'));
  await post('/api/fontes/equipe', { id: 'hours', equipe: true });
  assert.deepEqual((await registry()).ana.liberado, [other]);
  assert.ok(!(await get('/api/pessoas')).apps.some((a) => a.slug === 'hours'));
  // A sheet opened before the mark still has the old grant in it when it is saved.
  assert.equal((await post('/api/pessoas/salvar', { pessoa: 'ana', papel: 'colaborador', desenvolvedor: false, liberado: [old, other] })).status, 200);
  assert.deepEqual((await registry()).ana.liberado, [other]);
  await post('/api/fontes/equipe', { id: 'hours', equipe: false });
  assert.deepEqual((await registry()).ana.liberado, [other]);
});

test('the gateway refuses the mark: the connection and the grants go back as they were', async (t) => {
  const old = { tool: 'hours__list_hours', modo: 'leitura' };
  const { connect, post, saved, registry, gateway } = await start(t, { people: { rui: { dono: true }, ana: { numero: ANA.to, liberado: [old] } } });
  await connect();
  const before = await saved();
  gateway.refuses = true;
  const r = await post('/api/fontes/equipe', { id: 'hours', equipe: true });
  assert.deepEqual([r.status, r.erro], [500, 'O gateway recusou a mudança; nada foi salvo.']);
  assert.deepEqual([await saved(), (await registry()).ana.liberado], [before, [old]]);
});

test('the gateway refuses the mark while the tools are released: nothing is connected, as the message says', async (t) => {
  const { connect, saved, gateway } = await start(t);
  gateway.refuses = true;
  const { done } = await connect({ equipe: true });
  assert.deepEqual([done.status, done.erro], [500, 'O gateway recusou a mudança; nada foi salvo.']);
  assert.deepEqual(await saved(), {});
  // Connected before for the owner only: it stays as it was.
  gateway.refuses = false;
  await connect();
  const before = await saved();
  gateway.refuses = true;
  assert.equal((await connect({ equipe: true })).done.status, 500);
  assert.deepEqual(await saved(), before);
});

test('marking starts with nobody in: an access left from before does not come back', async (t) => {
  const { connect, post, access, signedIn } = await start(t);
  await connect(); signedIn('ana');
  await post('/api/fontes/equipe', { id: 'hours', equipe: true });
  assert.deepEqual(access.list(), []);
  signedIn('ana');
  await post('/api/fontes/equipe', { id: 'hours', equipe: true }); // already marked: nobody is cut
  assert.equal(access.list().length, 1);
});

test('two systems of the same company do not take each other\'s place', async (t) => {
  const { connect, saved } = await start(t);
  await connect({ equipe: true });
  const { begun } = await connect({ address: 'https://stock.system.test/mcp', id: 'hours' });
  assert.deepEqual([begun.id, begun.nome], ['hours_2', null]); // neither says its name, and the one from the address is not shown as if it did
  const all = await saved();
  assert.deepEqual([all.hours.nome, all.hours_2.nome], ['Hours', 'Hours 2']);
  assert.deepEqual([all.hours.url, all.hours.equipe, all.hours_2.url, all.hours_2.equipe], [SYSTEM_MCP, true, 'https://stock.system.test/mcp', undefined]);
});

test('without an address on the internet the screen is told, and the mark still works', async (t) => {
  const withAddress = await start(t);
  assert.equal((await withAddress.get('/api/estado')).enderecoNaInternet, true);
  const { get, connect, saved } = await start(t, { domain: '' });
  await connect({ equipe: true });
  assert.equal((await get('/api/estado')).enderecoNaInternet, false);
  assert.equal((await saved()).hours.equipe, true);
});

test('only the owner marks; a wrong request changes nothing; no access shows up in any answer', async (t) => {
  const { root, url, connect, post, get, signedIn, access, saved, said } = await start(t);
  assert.equal((await fetch(`${url}/api/fontes/equipe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  await connect({ equipe: true }); signedIn('ana');
  for (const [body, status] of [[{ id: 'hours' }, 400], [{ id: 'hours', equipe: 'no' }, 400], [{ id: '../x', equipe: true }, 400], [{ id: 'nothing', equipe: true }, 404], [{ id: 'toString', equipe: false }, 400]]) assert.equal((await post('/api/fontes/equipe', body)).status, status, JSON.stringify(body));
  assert.equal((await post('/api/fontes/entrar', { id: 'x1', nome: 'X', url: SYSTEM_MCP, equipe: 'yes' })).status, 400);
  assert.deepEqual([(await saved()).hours.equipe, access.list().length], [true, 1]);
  await get('/api/estado'); await get('/api/pessoas');
  const owner = JSON.parse(await readFile(arquivoConexao(root, 'hours'), 'utf8')), { authorization } = await access.credentials({ person: 'ana', connection: 'hours' }).cabecalho();
  for (const secret of [owner.access, owner.refresh, authorization.slice(7)]) assert.ok(secret && !said.join('\n').includes(secret));
});
