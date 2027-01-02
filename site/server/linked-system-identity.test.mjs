// The name and the logo of a system connected by its address, on the real server against a made-up system: MCP on almoxa-api.example, login on almoxa.example.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arquivoConexao, arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { createFakeSystem, fakeImage, fakePage, fakePng, fakeSvg } from '../../ops/connections/fixtures/fake-system.mjs';
import { pastaFontes } from '../../ops/connections/source-search.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { createTeamLogin } from '../../ops/connections/team-login.mjs';
import { criarServidor } from './server.mjs';

const API = 'https://almoxa-api.example', SITE = 'https://almoxa.example', MCP = `${API}/mcp`;
const PAGES = { [`${SITE}/`]: fakePage('<title>Almoxa</title><link rel="icon" href="/logo.svg">'), [`${SITE}/logo.svg`]: fakeImage(fakeSvg('#123456')) };

// `systems`: what answers, each one on its own address.
async function start(t, ...systems) {
  const clock = { now: Date.now() }, root = await mkdtemp(join(tmpdir(), 'system-identity-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'estado')); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true }, ana: { numero: '+5551900000001' } })); await writeFile(arquivoIntegracoes(root), '{}');
  const committed = [], answering = (url) => systems.find((s) => [s.origin, ...Object.keys(s.pages)].some((a) => new URL(a).origin === new URL(url).origin));
  const s = criarServidor({ raiz: root, senha: 'x', env: {}, agora: () => clock.now, sincronizar: async ({ apenas }) => { committed.push(apenas); return { status: 'ok' }; }, pausaSync: 0, regenerarConfig: async () => {}, buscar: async () => ({ json: async () => ({}) }),
    buscarFontes: async (url, o) => answering(url)?.fetch(url, o) ?? new Response('', { status: 404 }) });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const signIn = async () => (await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) })).headers.get('set-cookie').split(';')[0];
  const headers = { cookie: await signIn() }, { csrf } = await (await fetch(`${url}/api/agente`, { headers })).json();
  // The dashboard's own session ends before a day does.
  const later = async (ms) => { clock.now += ms; headers.cookie = await signIn(); };
  const get = (path) => fetch(url + path, { headers });
  const post = async (path, body) => { const r = await fetch(`${url}/api/fontes/${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  const begin = (system, id = 'almoxa') => post('entrar', { id, url: `${system.origin}/mcp` });
  const signInTo = async (system, begun) => { const back = new URL(system.approve(begun.url, 'rui@co')); return (await fetch(url + back.pathname + back.search, { headers, redirect: 'manual' })).headers.get('location'); };
  async function connect(system, { id, ...choice } = {}) {
    const begun = await begin(system, id);
    assert.equal(await signInTo(system, begun), `/conexoes?fonte=${begun.id}`);
    const tools = await post('ferramentas', { id: begun.id });
    return { begun, tools, done: await post('confirmar', { id: begun.id, ...choice }) };
  }
  const saved = async () => JSON.parse(await readFile(arquivoIntegracoes(root), 'utf8'));
  return { root, url, headers, csrf, clock, later, committed, get, post, begin, signInTo, connect, saved, logos: () => (existsSync(pastaFontes(root)) ? readdirSync(pastaFontes(root)) : []) };
}
// A system whose login page is on its own site. `origin` is also the key `answering` looks for.
const almoxa = (more = {}) => { const origin = more.origin ?? API; return Object.assign(createFakeSystem({ origin, login: `${SITE}/entrar`, pages: { ...PAGES }, ...more }), { origin }); };

test('the name: what the MCP calls itself, the site, the technical name and, last, the address', async (t) => {
  const technical = { name: 'almoxa-mcp' };
  for (const [system, during, name] of [
    [almoxa({ serverInfo: { ...technical, title: 'Almoxa Estoque' } }), 'Almoxa', 'Almoxa Estoque'],
    [almoxa({ serverInfo: technical }), 'Almoxa', 'Almoxa'],
    [almoxa({ serverInfo: technical, pages: {} }), null, 'almoxa-mcp'],
    [almoxa({ pages: {} }), null, 'Fly'],
  ]) {
    const { connect, saved } = await start(t, system), { begun, tools, done } = await connect(system, { id: 'fly' });
    assert.deepEqual([begun.id, begun.nome, tools.nome, done.status], ['fly', during, name, 200]);
    const { fly } = await saved();
    assert.deepEqual([fly.nome, fly.namedByOwner, fly.url], [name, undefined, MCP]);
  }
});

test('the logo is there from the login on, comes from the system itself, and is served with its own policy', async (t) => {
  const system = almoxa(), { begin, signInTo, post, get } = await start(t, system), begun = await begin(system);
  const image = async (marca) => { const r = await get(marca); return [r.status, r.headers.get('content-type'), r.headers.get('content-security-policy'), r.headers.get('x-content-type-options'), await r.text()]; };
  assert.deepEqual(await image(begun.marca), [200, 'image/svg+xml', "default-src 'none'; style-src 'unsafe-inline'", 'nosniff', fakeSvg('#123456')]);
  await signInTo(system, begun);
  system.serverInfo = { name: 'almoxa-mcp', icons: [{ src: `data:image/svg+xml;base64,${Buffer.from(fakeSvg('#abcdef')).toString('base64')}` }] };
  const { marca } = await post('ferramentas', { id: 'almoxa' });
  assert.notEqual(marca, begun.marca);
  assert.equal((await image(marca))[4], fakeSvg('#abcdef'));
  await post('confirmar', { id: 'almoxa' });
  assert.equal((await (await get('/api/estado')).json()).conexoes.find((c) => c.id === 'almoxa').marca, marca);
});

test('a login that belongs to someone else gives neither name nor logo, and its site is not opened', async (t) => {
  const ID = 'https://id.example', pages = { [`${ID}/`]: fakePage('<title>Identity Co</title><link rel="icon" href="/i.svg">'), [`${ID}/i.svg`]: fakeImage(fakeSvg()) };
  const system = almoxa({ issuer: ID, login: `${ID}/login`, pages }), { connect } = await start(t, system);
  const { begun, tools } = await connect(system);
  assert.deepEqual([begun.nome, begun.marca, tools.nome, tools.marca], [null, null, 'Almoxa', null]); // "Almoxa" is the address here
  assert.ok(!system.asked.includes(`${ID}/`) && !system.asked.includes(`${ID}/i.svg`));
});

test('the same name twice gets a number; the name the owner writes is theirs, and signing in again keeps it', async (t) => {
  const first = almoxa(), second = almoxa({ origin: 'https://filial.example' });
  const { connect, saved, post } = await start(t, first, second);
  await connect(first, { id: 'fly' });
  const { begun, tools } = await connect(second, { id: 'fly' });
  assert.deepEqual([begun.id, begun.nome, tools.nome], ['fly_2', 'Almoxa 2', 'Almoxa 2']);
  for (const nome of ['', ' \u200b\n', 7, null]) { const r = await post('confirmar', { id: 'fly_2', nome }); assert.deepEqual([r.status, r.erro], [400, 'Escreva um nome para o sistema.']); }
  assert.equal((await post('confirmar', { id: 'fly_2', nome: '  Almoxa <b>Filial</b>\n' })).status, 200);
  const named = async () => Object.values(await saved()).map((i) => [i.nome, i.namedByOwner]);
  assert.deepEqual(await named(), [['Almoxa', undefined], ['Almoxa Filial', true]]);
  const again = await connect(second, { id: 'fly' });
  assert.deepEqual([again.begun.id, again.begun.nome, again.tools.nome], ['fly_2', 'Almoxa Filial', 'Almoxa Filial']);
  assert.deepEqual(await named(), [['Almoxa', undefined], ['Almoxa Filial', true]]);
});

test('cancelling and disconnecting delete the logo; another system with the same id shows its own', async (t) => {
  const system = almoxa(), { begin, signInTo, connect, post, logos } = await start(t, system);
  const begun = await begin(system);
  assert.deepEqual(logos(), ['almoxa.svg']);
  assert.equal((await post('descartar', { id: 'almoxa' })).status, 200); // before the login ends
  assert.deepEqual(logos(), []);
  await signInTo(system, await begin(system)); await post('ferramentas', { id: 'almoxa' });
  await post('descartar', { id: 'almoxa' });
  assert.deepEqual(logos(), []);
  await connect(system);
  assert.equal((await post('descartar', { id: 'almoxa' })).status, 409);
  assert.deepEqual(logos(), ['almoxa.svg']);
  assert.equal((await post('remover', { id: 'almoxa' })).status, 200);
  assert.deepEqual(logos(), []);
  system.pages[`${SITE}/logo.svg`] = fakeImage(fakePng(64));
  const other = await begin(system);
  assert.notEqual(other.marca, begun.marca);
  assert.deepEqual(logos(), ['almoxa.png']);
  system.pages = {};
  assert.equal((await begin(system)).marca, null, 'a login that did not end leaves nothing for the next one');
});

test('a system that sends bad images is connected all the same, without a logo', async (t) => {
  const icons = [`${SITE}/page`, `${SITE}/heavy`, `${SITE}/inside`, 'http://10.0.0.1/i.png', 'https://localhost/i.png', 'data:text/html,<svg>'].map((src) => ({ src }));
  const system = almoxa({ serverInfo: { title: '<b>Almoxa</b>', icons }, pages: { [`${SITE}/page`]: fakePage('<svg>'), [`${SITE}/heavy`]: fakeImage(fakePng(512, 200_001)), [`${SITE}/inside`]: [302, '', { location: 'https://127.0.0.1/i.png' }] } });
  const { connect, logos } = await start(t, system), { tools, done } = await connect(system);
  assert.deepEqual([tools.nome, tools.marca, done.status, logos()], ['Almoxa', null, 200, []]);
});

test('a site that never answers holds the login for 2 seconds at most, and the connection ends with the next name', async (t) => {
  const system = almoxa({ serverInfo: { name: 'almoxa-mcp' }, pages: { [`${SITE}/`]: () => new Promise(() => {}) } }), { begin, signInTo, post } = await start(t, system);
  const before = performance.now(), begun = await begin(system);
  assert.ok(performance.now() - before < 2900);
  assert.deepEqual([begun.status, begun.nome, begun.marca], [200, null, null]);
  await signInTo(system, begun);
  system.pages = {}; // down for good
  assert.equal((await post('ferramentas', { id: 'almoxa' })).nome, 'almoxa-mcp');
  assert.equal((await post('confirmar', { id: 'almoxa' })).status, 200);
});

// A system connected before Revy asked who it is: only the name taken from the address, and no logo.
const seed = async (root, systems, more = {}) => {
  const all = {};
  for (const [id, [nome, system, extra]] of Object.entries(systems)) {
    all[id] = { ativa: true, login: 'oauth', nome, url: `${system.origin}/mcp`, tools: ['acao_add_hours', 'list_hours'], ...extra };
    await mkdir(join(root, 'estado/conexoes'), { recursive: true });
    await writeFile(arquivoConexao(root, id), JSON.stringify({ nome, url: `${system.origin}/mcp`, access: system.tokenFor('rui@co'), refresh: 'the-only-one', clientId: 'c', token: `${system.origin}/token`, ...more }));
  }
  await writeFile(arquivoIntegracoes(root), JSON.stringify(all));
  return all;
};
const until = async (what) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((ok) => setTimeout(ok, 20)); } assert.fail('it did not happen'); };
const settle = () => new Promise((ok) => setTimeout(ok, 120));
const row = async (get, id) => (await (await get('/api/estado')).json()).conexoes.find((c) => c.id === id);

test('systems connected before get their name and logo when the owner opens the dashboard, and nothing else changes', async (t) => {
  const first = almoxa(), second = almoxa({ origin: 'https://filial.example', serverInfo: { title: 'Almoxa' } }), { root, get, saved, logos } = await start(t, first, second);
  const team = { equipe: true, definitions: [{ name: 'list_hours' }] }, before = await seed(root, { fly: ['Fly', first, team], fly_2: ['Fly 2', second] });
  const grant = join(root, 'estado/conexoes/team/ana/fly/grant.json'), login = await readFile(arquivoConexao(root, 'fly'), 'utf8');
  await mkdir(join(grant, '..'), { recursive: true }); await writeFile(grant, '{"id":"g","access":"a"}');
  await get('/api/estado');
  await until(async () => logos().length === 2 && !Object.values(await saved()).some((i) => i.nome.startsWith('Fly')));
  const after = await saved(), names = Object.values(after).map((i) => i.nome).sort();
  assert.deepEqual(names, ['Almoxa', 'Almoxa 2']);
  for (const id of ['fly', 'fly_2']) assert.deepEqual({ ...after[id], nome: '' }, { ...before[id], nome: '' });
  assert.match((await row(get, 'fly')).marca, /fly\.svg/);
  assert.deepEqual([await readFile(arquivoConexao(root, 'fly'), 'utf8'), await readFile(grant, 'utf8'), first.renewals, first.revoked], [login, '{"id":"g","access":"a"}', 0, []]);
});

test('looking for who it is does not hold the screen, tries once a day, and does not touch the login', async (t) => {
  const system = almoxa({ pages: { [`${SITE}/`]: () => { throw new Error('down'); } } }), { root, get, clock, later, saved } = await start(t, system);
  await seed(root, { fly: ['Fly', system] }, { expira: clock.now - 1 });
  const login = await readFile(arquivoConexao(root, 'fly'), 'utf8'), tries = () => system.asked.filter((a) => a === `${SITE}/`).length;
  await Promise.all([get('/api/estado'), get('/api/estado'), get('/api/estado')]);
  await until(() => tries() === 1);
  await settle(); await get('/api/estado'); await later(23 * 3_600_000); assert.equal((await row(get, 'fly')).nome, 'Fly'); await settle();
  assert.equal(tries(), 1);
  // Renewing here, while an agent does it too, could end the owner's login.
  assert.deepEqual([system.renewals, await readFile(arquivoConexao(root, 'fly'), 'utf8')], [0, login]);
  await later(3_600_001);
  await get('/api/estado');
  await until(() => tries() === 2);
  system.pages = { ...PAGES }; await later(86_400_001);
  // One that never answers: the screen comes all the same.
  const slow = system.fetch; let asked = 0; system.fetch = (url, o) => { asked++; return String(url).startsWith(API) ? new Promise(() => {}) : slow(url, o); };
  const began = performance.now(); assert.equal((await row(get, 'fly')).nome, 'Fly');
  assert.ok(performance.now() - began < 1500);
  await until(() => asked > 0);
  system.fetch = slow; await later(86_400_001);
  await get('/api/estado');
  await until(async () => (await saved()).fly.nome === 'Almoxa');
  const found = tries(); await later(86_400_001); await get('/api/estado'); await settle();
  assert.equal(tries(), found, 'with both, it stops');
});

test('the name the owner wrote stays, even when it is the one of the address: in the lookup and on a new login', async (t) => {
  for (const nome of ['Estoque da Matriz', 'Fly']) {
    const system = almoxa({ serverInfo: { title: 'Almoxa' } }), { root, get, post, connect, saved, logos } = await start(t, system);
    await seed(root, { fly: ['Fly', system] });
    assert.equal((await post('renomear', { id: 'fly', nome })).status, 200);
    await get('/api/estado');
    await until(() => logos().length === 1); await settle();
    assert.equal((await saved()).fly.nome, nome);
    const { begun, tools } = await connect(system, { id: 'fly' });
    assert.deepEqual([begun.nome, tools.nome, (await saved()).fly.nome, (await saved()).fly.namedByOwner], [nome, nome, nome, true]);
  }
});

// An agent used the system and renewed the owner's login.
const renewed = async (root, id, expira) => writeFile(arquivoConexao(root, id), JSON.stringify({ ...JSON.parse(await readFile(arquivoConexao(root, id), 'utf8')), expira }));

test('with the login expired nothing is settled: the system is asked as soon as the login is good again, and its own name wins', async (t) => {
  const system = almoxa({ serverInfo: { title: 'Almoxa Estoque' } }), { root, get, clock, saved } = await start(t, system);
  await seed(root, { fly: ['Fly', system] }, { expira: clock.now - 1 });
  await get('/api/estado');
  await until(async () => (await saved()).fly.nome === 'Almoxa'); // what the site says, meanwhile
  const asked = system.asked.length;
  await get('/api/estado'); await settle();
  assert.equal(system.asked.length, asked, 'while it is expired, nothing more today');
  await renewed(root, 'fly', clock.now + 3_600_000);
  await get('/api/estado'); // the same day
  await until(async () => (await saved()).fly.nome === 'Almoxa Estoque');
});

test('a name and a logo that only the MCP gives arrive once the login is good, without waiting a day', async (t) => {
  const icons = [{ src: `data:image/svg+xml;base64,${Buffer.from(fakeSvg('#abcdef')).toString('base64')}` }];
  const system = almoxa({ serverInfo: { title: 'Almoxa', icons }, pages: {} }), { root, get, clock, saved, logos } = await start(t, system);
  await seed(root, { fly: ['Fly', system] }, { expira: clock.now - 1 });
  await get('/api/estado'); await settle();
  assert.deepEqual([(await saved()).fly.nome, logos()], ['Fly', []]);
  await renewed(root, 'fly', clock.now + 3_600_000);
  await get('/api/estado');
  await until(async () => (await saved()).fly.nome === 'Almoxa' && logos().length === 1);
});

test('a system that did not answer is asked again the next day, and its own name takes the place of the site\'s', async (t) => {
  const system = almoxa({ serverInfo: { title: 'Almoxa Estoque' } }), { root, get, later, saved } = await start(t, system);
  await seed(root, { fly: ['Fly', system] }, { loginPage: `${SITE}/entrar` });
  const answering = system.fetch; system.fetch = (url, o) => (String(url).startsWith(API) ? Promise.reject(new Error('down')) : answering(url, o));
  await get('/api/estado');
  await until(async () => (await saved()).fly.nome === 'Almoxa'); await settle();
  system.fetch = answering;
  await get('/api/estado'); await settle();
  assert.equal((await saved()).fly.nome, 'Almoxa', 'once a day');
  await later(86_400_001); await get('/api/estado');
  await until(async () => (await saved()).fly.nome === 'Almoxa Estoque');
});

test('a logo with the name still taken from the address is not complete: the name is looked for', async (t) => {
  const system = almoxa({ serverInfo: { title: 'Almoxa' } }), { root, get, saved } = await start(t, system);
  await seed(root, { fly: ['Fly', system] });
  await mkdir(pastaFontes(root), { recursive: true }); await writeFile(join(pastaFontes(root), 'fly.svg'), fakeSvg()); // the login found it, and no name
  await get('/api/estado');
  await until(async () => (await saved()).fly.nome === 'Almoxa');
});

test('a system disconnected while it was being looked for leaves no logo behind', async (t) => {
  let go; const wait = new Promise((ok) => { go = ok; });
  const system = almoxa(); system.pages[`${SITE}/logo.svg`] = async () => { await wait; return PAGES[`${SITE}/logo.svg`]; };
  const { root, get, post, saved, logos } = await start(t, system);
  await seed(root, { fly: ['Fly', system] });
  await get('/api/estado'); await until(() => system.asked.includes(`${SITE}/logo.svg`));
  assert.equal((await post('remover', { id: 'fly' })).status, 200);
  go(); await settle();
  assert.deepEqual([await saved(), logos()], [{}, []]);
});

test('a name saved while another system is being disconnected stays', async (t) => {
  const first = almoxa(), second = almoxa({ origin: 'https://filial.example' }), { root, post, saved } = await start(t, first, second);
  await seed(root, { fly: ['Fly', first], filial: ['Filial', second] }, { revogacao: `${API}/revoke` });
  let go; const wait = new Promise((ok) => { go = ok; }), answering = first.fetch;
  let revoking = false; first.fetch = async (url, o) => { if (String(url).endsWith('/revoke')) { revoking = true; await wait; } return answering(url, o); };
  const removing = post('remover', { id: 'fly' });
  await until(() => revoking);
  assert.equal((await post('renomear', { id: 'filial', nome: 'Estoque da Filial' })).status, 200);
  go();
  assert.equal((await removing).status, 200);
  assert.deepEqual(Object.entries(await saved()).map(([id, i]) => [id, i.nome]), [['filial', 'Estoque da Filial']]);
});

test('only the owner renames, and the new name is on the list, on the map, in People and on the team login page', async (t) => {
  const system = almoxa(), { root, url, headers, csrf, get, post, saved, committed } = await start(t, system);
  await seed(root, { fly: ['Fly', system, { equipe: true, definitions: [] }] });
  const send = (more, body = { id: 'fly', nome: 'X' }) => fetch(`${url}/api/fontes/renomear`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-painel-csrf': csrf, ...more }, body: JSON.stringify(body) }).then((r) => r.status);
  assert.deepEqual([await send({ cookie: '' }), await send({ 'x-painel-csrf': 'no' }), await send({ origin: 'https://other.example' })], [401, 403, 403]);
  for (const [body, status, text] of [[{ id: 'fly', nome: ' \n' }, 400, 'Escreva um nome para o sistema.'], [{ id: 'fly' }, 400, 'Escreva um nome para o sistema.'], [{ id: 'gone', nome: 'X' }, 404, 'Este sistema não está mais ligado.'], [{ id: 'toString', nome: 'X' }, 400], [{ id: '../x', nome: 'X' }, 400]]) {
    const r = await post('renomear', body); assert.deepEqual([r.status, text ?? r.erro], [status, r.erro], JSON.stringify(body));
  }
  assert.equal((await saved()).fly.nome, 'Fly'); assert.deepEqual(committed, []);
  assert.deepEqual(await post('renomear', { id: 'fly', nome: ' Estoque  <i>Central</i> ' }), { status: 200, id: 'fly', nome: 'Estoque Central', commit: 'ok' });
  assert.deepEqual(committed, [['config/integracoes.json']]);
  assert.equal((await row(get, 'fly')).nome, 'Estoque Central');
  assert.ok((await (await get('/api/pessoas')).text()).includes('"nome":"Estoque Central"'));
  const login = createTeamLogin({ root, access: createTeamAccess({ root, fetch: system.fetch }), fetch: system.fetch, domain: 'painel.test' });
  const link = new URL((await login.invite({ person: 'ana', connection: 'fly', chat: { channel: 'whatsapp', agent: 'revy', to: '+5551900000001' } })).url);
  assert.match(await (await fetch(url + link.pathname)).text(), /Entre no Estoque Central com a sua conta/);
});
