// The sources on the Map, on real Chrome: the logo and the name of each linked system in the node, in the side list and on the card,
// and how each kind of source says it is connected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { SYSTEM, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem, fakeSvg } from '../../ops/connections/fixtures/fake-system.mjs';
import { saveBrand } from '../../ops/connections/source-search.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { arquivoConexao, arquivoErros, arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { diaDe } from '../../ops/common/errors.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), OPTIONS = { skip: !CHROME, timeout: 90000 };
let browser;
test.after(async () => { await browser?.close(); });

const system = (nome, url, more) => ({ login: 'oauth', nome, url, tools: SYSTEM_RELEASED, ...more }), team = { equipe: true, definitions: SYSTEM_TOOLS };
// Almoxa is used by the team, Mural asks for no login and Contas lost the one it had.
const SYSTEMS = {
  almoxa: system('Almoxa', 'https://almoxa-api.example/mcp', team), chamados: system('Chamados', 'https://mcp.chamados.example/mcp', team),
  contas: system('Contas', 'https://mcp.contas.example/mcp'), mural: system('Mural', 'https://mural.example/mcp', { tools: ['list_hours'] }),
  composio: { ativa: true, modo: 'leitura', url: '${COMPOSIO_MCP_URL}', headers: { Authorization: 'Bearer ${COMPOSIO_MCP_TOKEN}' }, tools: ['GMAIL_FETCH_EMAILS'] },
};

async function open(t, { logos = {}, width = 1280, height = 800, english = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'map-sources-')), fake = createFakeSystem();
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'mcps')); await mkdir(join(root, 'estado/conexoes'), { recursive: true }); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true }, ana: {}, caio: {}, davi: {} })); await writeFile(arquivoIntegracoes(root), JSON.stringify(SYSTEMS));
  for (const id of ['almoxa', 'chamados', 'mural']) await writeFile(arquivoConexao(root, id), JSON.stringify({ url: SYSTEMS[id].url, nome: SYSTEMS[id].nome, ...(id !== 'mural' && { bearer: fake.tokenFor('rui@co') }) }));
  const access = createTeamAccess({ root, fetch: fake.fetch });
  for (const person of ['ana', 'caio']) access.save({ person, connection: 'almoxa', grant: { url: SYSTEMS.almoxa.url, access: fake.tokenFor(`${person}@co`), clientId: 'c', revogacao: `${SYSTEM}/revoke` } });
  await writeFile(join(root, 'estado/conexoes/composio-contas.json'), JSON.stringify([{ toolkit: 'googlesheets', conta: 'contato@loja.example' }]));
  await writeFile(join(root, 'mcps/p.mjs'), ''); await writeFile(join(root, 'config/mcps.json'), JSON.stringify({ pluggy: { arquivo: 'mcps/p.mjs', env: [], quem: 'dono' } }));
  const failures = arquivoErros(root, diaDe(Date.now()).slice(0, 7)); await mkdir(join(failures, '..'), { recursive: true });
  await writeFile(failures, `${JSON.stringify({ quando: new Date(Date.now() - 60000).toISOString(), pessoa: 'rui', origem: 'tool', tipo: 'modelo', frase: 'x' })}\n`);
  for (const [id, svg] of Object.entries(logos)) saveBrand(root, id, { dados: svg, tipo: 'svg' });
  const s = criarServidor({ raiz: root, senha: 'x', env: { PAINEL_DOMINIO: 'painel.test', COMPOSIO_MCP_URL: 'http://composio.test', COMPOSIO_MCP_TOKEN: 't' }, buscarFontes: fake.fetch, buscarApps: async () => { throw new Error('no network in the test'); }, buscarContas: async () => { throw new Error('no network in the test'); }, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscar: async () => ({ json: async () => ({}) }) });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${s.address().port}`;
  const signIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const [name, value] = signIn.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  t.after(async () => { await context.close(); s.closeAllConnections(); await new Promise((ok) => s.close(ok)); });
  await context.addCookies([{ name, value, url }, ...(english ? [{ name: 'painel_idioma', value: 'en', url }] : [])]);
  const page = await context.newPage(); page.problems = []; page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => page.problems.push(e.message));
  await page.goto(`${url}/mapa#conexoes`);
  await page.locator('#corpo .fonte').first().waitFor();
  return { root, page };
}
const photo = async (page, name) => { if (process.env.FOTOS) { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(process.env.FOTOS, `${name}.png`) }); } };
const theme = (page, v) => page.evaluate((x) => { if (x === 'light') document.documentElement.dataset.theme = x; else delete document.documentElement.dataset.theme; dispatchEvent(new Event('revy-tema')); }, v);
const row = (page, name) => page.locator('#corpo .fonte', { has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
// What is drawn in the tablet: the address of the image, or the letter.
const logoIn = (box) => box.locator('.ligar-marca').first().evaluate(async (e) => { const i = e.querySelector('img'); await i?.decode().catch(() => {}); return i?.naturalWidth ? new URL(i.src).pathname : e.textContent; });
// The pixels of a node: the middle of the logo and the hexagon above it.
const node = (page, id) => page.evaluate((key) => {
  const [x, y, r] = document.querySelector(`#nos-do-mapa li[data-id="fonte:${key}"]`).dataset.caixa.split(' ').map(Number), g = document.querySelector('#mapa').getContext('2d');
  return [[x, y], [x, y - r * .8]].map(([a, b]) => [...g.getImageData(Math.round(a), Math.round(b), 1, 1).data].slice(0, 3).join());
}, id);
const nodeIs = async (page, id, colors) => { for (let i = 0; i < 40; i++) { if (String(await node(page, id)) === String(colors)) break; await page.waitForTimeout(100); } assert.deepEqual(await node(page, id), colors, id); };
const WHITE = '255,255,255', GREEN = '14,159,142', BLACK = '0,0,0';

test('the logo in the node, in the list and on the card, on white in both themes; one that arrives later enters without reloading', OPTIONS, async (t) => {
  const { root, page } = await open(t, { logos: { chamados: fakeSvg('#000') } });
  await page.locator('#fechar-painel').click(); await page.waitForTimeout(600);
  assert.notEqual((await node(page, 'almoxa'))[1], WHITE, 'without a logo, the letter on the color of the theme');
  await page.evaluate(() => { location.hash = ''; location.hash = '#conexoes'; window.sameOne = true; });
  assert.equal(await logoIn(row(page, 'Almoxa')), 'A');
  await row(page, 'Almoxa').locator('button').first().click();
  const card = page.locator('#ficha');
  assert.equal(await logoIn(card), 'A');

  saveBrand(root, 'almoxa', { dados: fakeSvg('#0E9F8E'), tipo: 'svg' });
  await page.locator('#ficha img').waitFor({ timeout: 15000 });   // the map rereads by itself
  assert.match(await logoIn(card), /^\/marcas\/fontes\/almoxa\.svg$/);
  assert.match(await logoIn(row(page, 'Almoxa')), /^\/marcas\/fontes\/almoxa\.svg$/);
  assert.match(await logoIn(row(page, 'Chamados')), /^\/marcas\/fontes\/chamados\.svg$/);
  assert.equal(await page.evaluate(() => window.sameOne), true, 'the page was not reloaded');
  await photo(page, 'map-card-dark');
  await theme(page, 'light'); await photo(page, 'map-card-light');
  assert.deepEqual(await row(page, 'Chamados').locator('.ligar-marca').evaluate((e) => [getComputedStyle(e).backgroundColor, e.offsetWidth]), ['rgb(255, 255, 255)', 36]);
  await page.locator('#limpar').click(); await page.locator('#fechar-painel').click();
  for (const v of ['dark', 'light']) {
    await theme(page, v); await page.waitForTimeout(600);
    await nodeIs(page, 'almoxa', [GREEN, WHITE]); await nodeIs(page, 'chamados', [BLACK, WHITE]);
    await photo(page, `map-${v}`);
  }
  assert.deepEqual(page.problems, []);
});

// [source, line in the list, sentences of the card, buttons]
const PT = [
  ['Almoxa', 'Com a sua conta', /^Almoxa\nalmoxa-api\.example\/mcp\n+Ligado com a sua conta\.\n+Quem usa\n+Você e 2 de 3 da equipe\n+Ferramentas\n+1 lê, 1 muda algo\n+Abrir Conexões\nDesconectar/],
  ['Chamados', 'Com a sua conta', /Você\. A equipe ainda não entrou/],
  ['Mural', 'Sem login, só você usa', /Ligado sem login\. Só você usa\.\n+Quem usa\n+Só você\n/],
  ['Contas', 'Falta entrar de novo', /Falta entrar de novo\.\n+Enquanto isso, os agentes não usam o Contas\. Em Conexões, ligue pelo mesmo endereço\.\n+Abrir Conexões\nDesconectar/],
  ['Google Sheets', 'contato@loja.example', /contato@loja\.example\n+Ligado pela Composio, com a conta acima\./],
  ['Email', 'Falta ligar uma conta', /Falta ligar uma conta\. Escolha o app em Conexões\./],
  ['Pluggy', 'Na instalação do Revy', /Ligado na instalação do Revy\./],
  ['Composio', 'Ligado no Revy', /Ligado no Revy\./],
  ['Modelo', 'Falhou nas últimas 24 horas', /Falhou nas últimas 24 horas\.\n+Se continuar, confira a conta ou fale com quem cuida do serviço\./],
  ['Telegram', 'Não está ligado', /Ainda não está ligado, então os agentes não usam o Telegram\.\n+Ligar em Configurações/],
];
const EN = [
  ['Almoxa', 'With your account', /Connected with your account\.\n+Who uses it\n+You and 2 of 3 on the team\n+Tools\n+1 reads, 1 changes something\n+Open Connections\nDisconnect/],
  ['Mural', 'No login, only you use it', /Connected without a login\. Only you use it\./],
  ['Contas', 'Needs you to sign in again', /You need to sign in again\.\n+Until then, your agents don't use Contas\. In Connections, connect with the same address\./],
  ['Google Sheets', 'contato@loja.example', /Connected through Composio, with the account above\./],
  ['Email', 'No account connected yet', /No account connected yet\. Choose the app in Connections\./],
  ['Pluggy', 'In the Revy installation', /Set up in the Revy installation\./],
  ['Composio', 'Connected to Revy', /Connected to Revy\./],
  ['Model', 'Failed in the last 24 hours', /It failed in the last 24 hours\.\n+If it keeps failing, check the account or talk to whoever looks after the service\./],
  ['Telegram', 'Not connected', /Not connected yet, so your agents don't use Telegram\.\n+Connect in Settings/],
];
const NEVER = /configuração local|verificação|sem medição|não comprova|fonte do escritório|funcionando|local configuration|\bcheck:|not measured|doesn't prove|office source|is working/i;
const PORTUGUESE = /\b(não|ligado|conta|entrar|você|quem|ferramentas|abrir|falhou|falta)\b/i;

for (const [english, cases] of [[false, PT], [true, EN]]) test(`each source says how it is connected, in ${english ? 'English' : 'Portuguese'}, and never that it works`, OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page } = await open(t, { english, width, height, logos: { almoxa: fakeSvg('#0E9F8E') } }), card = page.locator('#ficha');
    const list = await page.locator('#corpo .linhas').innerText(), nodes = await page.locator('#nos-do-mapa').textContent();
    for (const text of [list, nodes]) assert.doesNotMatch(text, NEVER);
    await photo(page, `sources-${english ? 'en' : 'pt'}-${width}`);
    for (const [name, line, said] of cases) {
      assert.equal(await row(page, name).locator('small').innerText(), line);
      // The model's line goes to the chat and, on the phone, the list covers the card: the search reaches every source.
      await page.evaluate((n) => { [...document.querySelectorAll('#nos-do-mapa li[data-id^="fonte:"] button')].find((b) => b.textContent.startsWith(`${n},`)).click(); }, name);
      await page.locator('#detalhe h3', { hasText: name }).waitFor();
      const text = (await card.innerText()).replace(/^×\n+/, '');
      assert.match(text, said); assert.doesNotMatch(text, NEVER);
      if (english) assert.doesNotMatch(text, PORTUGUESE);
      if (width < 760) await page.evaluate(() => document.querySelector('#painel').classList.remove('on'));
      await photo(page, `card-${english ? 'en' : 'pt'}-${width}-${name.replace(' ', '-')}`);
      if (width < 760) await page.evaluate(() => document.querySelector('#painel').classList.add('on'));
      assert.ok(await card.evaluate((e) => e.scrollWidth <= e.clientWidth && document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    }
    const tone = (name) => row(page, name).getAttribute('data-tone');
    assert.deepEqual(await Promise.all(['Telegram', 'Contas', english ? 'Model' : 'Modelo', 'Almoxa'].map(tone)), ['off', 'warn', 'error', null]);
    assert.ok(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('15px Manrope') && document.fonts.check('17px Sora'))));
    assert.deepEqual(page.problems, []);
  }
});
