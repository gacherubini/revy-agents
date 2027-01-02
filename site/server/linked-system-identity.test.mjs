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
import { criarServidor } from './server.mjs';

const API = 'https://almoxa-api.example', SITE = 'https://almoxa.example', MCP = `${API}/mcp`;
const PAGES = { [`${SITE}/`]: fakePage('<title>Almoxa</title><link rel="icon" href="/logo.svg">'), [`${SITE}/logo.svg`]: fakeImage(fakeSvg('#123456')) };

// `systems`: what answers, each one on its own address.
async function start(t, ...systems) {
  const root = await mkdtemp(join(tmpdir(), 'system-identity-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'estado')); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true } })); await writeFile(arquivoIntegracoes(root), '{}');
  const answering = (url) => systems.find((s) => [s.origin, ...Object.keys(s.pages)].some((a) => new URL(a).origin === new URL(url).origin));
  const s = criarServidor({ raiz: root, senha: 'x', env: {}, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscar: async () => ({ json: async () => ({}) }),
    buscarFontes: async (url, o) => answering(url)?.fetch(url, o) ?? new Response('', { status: 404 }) });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const signIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const headers = { cookie: signIn.headers.get('set-cookie').split(';')[0] }, { csrf } = await (await fetch(`${url}/api/agente`, { headers })).json();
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
  return { root, get, post, begin, signInTo, connect, saved, logos: () => (existsSync(pastaFontes(root)) ? readdirSync(pastaFontes(root)) : []) };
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
