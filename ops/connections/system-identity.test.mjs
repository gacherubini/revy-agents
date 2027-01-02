// What a system says about itself, on its MCP and on its site: which name and which image are taken, and what is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeSystem, fakeImage, fakePage, fakePng, fakeSvg } from './fixtures/fake-system.mjs';
import { deleteBrand, pastaFontes } from './source-search.mjs';
import { findIdentity } from './system-identity.mjs';
import { cleanName } from './system-name.mjs';

const MCP = 'https://almoxa-api.example/mcp', API = 'https://almoxa-api.example/', SITE = 'https://almoxa.example/';
function start(t, pages = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'identity-')), system = createFakeSystem({ pages });
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  const find = (more) => findIdentity({ raiz, id: 'almoxa', url: MCP, loginPage: `${SITE}entrar`, buscar: system.fetch, ...more });
  const files = () => (existsSync(pastaFontes(raiz)) ? readdirSync(pastaFontes(raiz)) : []);
  return { raiz, system, find, files, image: () => readFileSync(join(pastaFontes(raiz), files()[0])) };
}
const json = (body) => [200, JSON.stringify(body), { 'content-type': 'application/manifest+json' }];
const HEAD = '<link rel="manifest" href="/site.json"><meta content="Almoxa OG" property="og:site_name"><meta name="application-name" content="Almoxa App"><title>Almoxa &amp; Cia</title>';

test('the name of the site: manifest, og:site_name, application-name and the title, in this order', async (t) => {
  const { system, find } = start(t, { [`${SITE}site.json`]: json({ name: 'Almoxa Manifest' }) }), name = async (head) => { system.pages[SITE] = fakePage(head); return (await find()).nome; };
  assert.equal(await name(HEAD), 'Almoxa Manifest');
  system.pages[`${SITE}site.json`] = fakePage('<title>Not a manifest</title>');
  assert.equal(await name(HEAD), 'Almoxa OG');
  assert.equal(await name(HEAD.replace(/<meta content[^>]*>/, '')), 'Almoxa App');
  assert.equal(await name('<title>Almoxa &amp; Cia</title>'), 'Almoxa & Cia');
  assert.equal(await name('<title>Entrar | Almoxa</title>'), 'Almoxa');
});

test('what is not the name of a system: an error, another kind of answer, a page that only says "Login", another site', async (t) => {
  const { system, find } = start(t), title = '<title>Almoxa</title>', html = { 'content-type': 'text/html' };
  for (const page of [[404, title, html], [200, title, { 'content-type': 'application/json' }], fakePage('<title>Login</title>'), fakePage('<title> Sign in </title>'), fakePage('<title>404 Not Found</title>'),
    [302, '', { location: 'https://id.example/' }], () => { throw new Error('down'); }]) {
    system.pages = { [SITE]: page, 'https://id.example/': fakePage('<title>Identity Provider</title><link rel="icon" href="/i.png">'), 'https://id.example/i.png': fakeImage(fakePng(64)) };
    assert.deepEqual(await find(), { nome: null, marca: null });
  }
  assert.ok(!system.asked.includes('https://id.example/'));
  // www of the same site is the same site, and what the page points to is read from there.
  system.pages = { [SITE]: [301, '', { location: 'https://www.almoxa.example/inicio/' }], 'https://www.almoxa.example/inicio/': fakePage(`${title}<link rel="icon" href="logo.png">`), 'https://www.almoxa.example/inicio/logo.png': fakeImage(fakePng(64)) };
  const found = await find();
  assert.equal(found.nome, 'Almoxa');
  assert.match(found.marca, /^\/marcas\/fontes\/almoxa\.png\?v=[a-z0-9]+$/);
});

test('name and logo are looked for apart, first on the site of the MCP address; without loginPage the other one is not asked', async (t) => {
  const { system, find, image } = start(t, { [API]: fakePage('<title>Almoxa API</title>'), [SITE]: fakePage('<title>Almoxa</title><link rel="icon" href="/logo.svg">'), [`${SITE}logo.svg`]: fakeImage(fakeSvg()) });
  assert.equal((await find({ loginPage: undefined })).marca, null);
  assert.ok(!system.asked.some((a) => a.startsWith(SITE)));
  assert.equal((await find()).nome, 'Almoxa API');
  assert.equal(String(image()), fakeSvg());
});

test('the order of the name with what the MCP says', async (t) => {
  const { find } = start(t, { [SITE]: fakePage('<title>Almoxa</title>') }), serverInfo = { name: 'almoxa-mcp', title: 'Almoxa Estoque' };
  assert.equal((await find({ serverInfo })).nome, 'Almoxa Estoque');
  assert.equal((await find({ serverInfo: { name: 'almoxa-mcp' } })).nome, 'Almoxa');
  assert.equal((await find({ serverInfo: { name: 'almoxa-mcp' }, loginPage: undefined })).nome, 'almoxa-mcp');
  for (const odd of [null, 'x', [], { title: 7, name: {}, icons: 'x' }, { icons: [null, 3, {}, { src: 9 }] }]) assert.deepEqual(await find({ serverInfo: odd, loginPage: undefined }), { nome: null, marca: null });
});

test('the logo: what the MCP says before the site, and the biggest that fits; an SVG counts as the biggest', async (t) => {
  const at = (n) => `https://cdn.example/${n}`, icons = (...names) => ({ serverInfo: { icons: names.map((n) => ({ src: at(n) })) } });
  const { find, image, files } = start(t, {
    [at('16')]: fakeImage(fakePng(16)), [at('64')]: fakeImage(fakePng(64)), [at('512')]: fakeImage(fakePng(512, 200_001)), [at('svg')]: fakeImage(fakeSvg()),
    [SITE]: fakePage('<link rel="icon" sizes="32x32" href="/32.png"><link rel="apple-touch-icon" href="/180.png"><link rel="manifest" href="/site.json">'),
    [`${SITE}32.png`]: fakeImage(fakePng(32)), [`${SITE}180.png`]: fakeImage(fakePng(180)), [`${SITE}site.json`]: json({ icons: [{ src: 'img/192.png' }] }), [`${SITE}img/192.png`]: fakeImage(fakePng(192)),
  });
  await find();
  assert.deepEqual(image(), fakePng(192));
  await find(icons('16', '64', '512')); // the site's image, saved during the login, gives way to the system's own
  assert.deepEqual(image(), fakePng(64));
  await find(icons('64', 'svg'));
  assert.deepEqual([files(), String(image())], [['almoxa.svg'], fakeSvg()]);
});

test('favicon.ico is the last of the site, and does not come from another one', async (t) => {
  const ico = Buffer.from([0, 0, 1, 0, 1, 0, 48, 48, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0]), answer = [200, ico, { 'content-type': 'image/vnd.microsoft.icon' }];
  const { system, find } = start(t, { [`${SITE}favicon.ico`]: [302, '', { location: 'https://id.example/favicon.ico' }], 'https://id.example/favicon.ico': answer });
  assert.equal((await find()).marca, null);
  system.pages[`${SITE}favicon.ico`] = answer;
  assert.match((await find()).marca, /almoxa\.ico/);
});

test('an image of another kind, too heavy or in an inside address is refused, on a redirect and in data: too', async (t) => {
  const { raiz, system, find, files } = start(t), data = (type, body) => `data:${type};base64,${Buffer.from(body).toString('base64')}`;
  let sent = 0;
  const endless = () => [200, new ReadableStream({ pull(c) { sent += 50_000; c.enqueue(new Uint8Array(50_000)); } }), { 'content-type': 'image/png' }];
  const page = 'https://cdn.example/';
  system.pages = { [`${page}html`]: fakePage('x'), [`${page}lie`]: [200, '<script>1</script>', { 'content-type': 'image/png' }], [`${page}jpg`]: [200, 'x', { 'content-type': 'image/jpeg' }], [`${page}inside`]: [302, '', { location: 'https://10.0.0.1/i.png' }], [`${page}endless`]: endless,
    'https://10.0.0.1/i.png': fakeImage(fakePng(64)), 'http://10.0.0.1/i.png': fakeImage(fakePng(64)), 'https://localhost/i.png': fakeImage(fakePng(64)) };
  for (const src of [`${page}html`, `${page}lie`, `${page}jpg`, `${page}inside`, `${page}endless`, 'http://10.0.0.1/i.png', 'https://localhost/i.png', 'file:///etc/passwd', data('text/html', '<svg/>'), data('image/png', fakePng(64, 200_001)), data('image/png', 'x')]) {
    assert.equal((await find({ serverInfo: { icons: [{ src }] }, loginPage: undefined })).marca, null, src.slice(0, 60));
  }
  assert.ok(sent < 1_000_000, 'reading stops at the limit');
  assert.ok(!system.asked.some((a) => /10\.0\.0\.1|localhost/.test(a)));
  assert.deepEqual(files(), []);
  assert.ok((await find({ serverInfo: { icons: [{ src: data('image/png', fakePng(64)) }] } })).marca);
  deleteBrand(raiz, 'almoxa');
  assert.deepEqual(files(), []);
});

test('a system on the home network keeps the name of its MCP, and its site is not read', async (t) => {
  const { system, find } = start(t, { 'https://192.168.0.20/': fakePage('<title>Router</title>') });
  assert.deepEqual(await find({ url: 'https://192.168.0.20/mcp', loginPage: 'https://192.168.0.20/login', serverInfo: { name: 'stock' } }), { nome: 'stock', marca: null });
  assert.deepEqual(system.asked, []);
});

test('past the time it gives what it already has, and a late answer saves nothing', async (t) => {
  let late; const wait = new Promise((ok) => { late = ok; });
  const { find, files } = start(t, { [API]: () => new Promise(() => {}), [SITE]: fakePage('<title>Almoxa</title><link rel="icon" href="/a.png">'), [`${SITE}a.png`]: async () => { await wait; return fakeImage(fakePng(64)); } });
  const before = performance.now();
  assert.deepEqual(await find({ prazoMs: 150 }), { nome: 'Almoxa', marca: null });
  assert.ok(performance.now() - before < 1500);
  late(); await new Promise((ok) => setTimeout(ok, 30));
  assert.deepEqual(files(), []);
});

test('a page made to be slow to read does not hold the computer', async (t) => {
  const { system, find } = start(t);
  for (const piece of ['<link ', '<title', '<meta "', '<link rel=', '<link a', "<meta a='", '<title>a', '&', ' - ']) {
    system.pages[SITE] = fakePage(piece.repeat(500_000 / piece.length));
    const before = performance.now(); await find();
    assert.ok(performance.now() - before < 1500, piece);
  }
});

test('a name is clean text of up to 40 characters', () => {
  const clean = { '<b>Almoxa</b>': 'Almoxa', 'Almoxa\n\t  Filial': 'Almoxa Filial', 'Al\u0000moxa': 'Al moxa', '\u202eAlmoxa\u200b\u2066': 'Almoxa', '1 < 2 > 0': '1 2 0', ' \u200f\n ': '', 'Controle de Estoque e Almoxarifado da Empresa': 'Controle de Estoque e Almoxarifado da' };
  for (const [raw, name] of Object.entries(clean)) assert.equal(cleanName(raw), name);
  assert.equal(cleanName('a'.repeat(200)), 'a'.repeat(40));
  assert.equal(cleanName(`${'a'.repeat(39)}😀`), 'a'.repeat(39));
  for (const other of [undefined, null, 7, {}, ['x']]) assert.equal(cleanName(other), '');
});
