// "Linked systems" on the Connections screen, on the real server against a made-up system with a real login: connect by address, mark and unmark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { SYSTEM, SYSTEM_MCP, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem, fakeImage, fakePage, fakeSvg } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { saveBrand } from '../../ops/connections/source-search.mjs';
import { arquivoConexao, arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), OPTIONS = { skip: !CHROME, timeout: 60000 };
let browser;
test.after(async () => { await browser?.close(); });

const integration = (nome, url, more) => ({ login: 'oauth', nome, url, tools: SYSTEM_RELEASED, ...more });
const mark = { equipe: true, definitions: SYSTEM_TOOLS };
const FIVE = {
  almoxa: integration('Almoxa', 'https://mcp.almoxa.example/mcp', mark), chamados: integration('Chamados', 'https://mcp.chamados.example/mcp', mark),
  contas: integration('Contas', 'https://mcp.contas.example/mcp'), mural: integration('Mural', 'https://mural.example/mcp', { tools: ['list_hours'] }),
};
const PEOPLE = { rui: { dono: true }, ana: { numero: '+5551900000001' }, caio: { telegram: { id: 77 } }, davi: {} };

async function open(t, { systems = {}, signedIn = [], width = 1280, height = 800, domain = 'painel.test', english = false, fake = {}, logos = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'linked-')), system = createFakeSystem(fake);
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'estado/conexoes'), { recursive: true }); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify(PEOPLE)); await writeFile(arquivoIntegracoes(root), JSON.stringify(systems));
  for (const [id, i] of Object.entries(systems)) await writeFile(arquivoConexao(root, id), JSON.stringify({ url: i.url, nome: i.nome, ...(id !== 'mural' && { bearer: system.tokenFor('rui@co') }) }));
  for (const [id, svg] of Object.entries(logos)) saveBrand(root, id, { dados: svg, tipo: 'svg' });
  const access = createTeamAccess({ root, fetch: system.fetch });
  for (const [person, connection] of signedIn) access.save({ person, connection, grant: { url: systems[connection].url, access: system.tokenFor(`${person}@co`), clientId: 'c', revogacao: `${SYSTEM}/revoke` } });
  const s = criarServidor({ raiz: root, senha: 'x', env: { PAINEL_DOMINIO: domain }, buscarFontes: system.fetch, buscarApps: async () => { throw new Error('no network in the test'); }, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscar: async () => ({ json: async () => ({}) }) });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${s.address().port}`;
  const signIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const [name, value] = signIn.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  t.after(async () => { await context.close(); s.closeAllConnections(); await new Promise((ok) => s.close(ok)); });
  await context.addCookies([{ name, value, url }, ...(english ? [{ name: 'painel_idioma', value: 'en', url }] : [])]);
  // The system's own page: authorizes, at once or when `hold` says so, or refuses.
  let refuse = false, held = Promise.resolve();
  await context.route(`${new URL(fake.login ?? SYSTEM).origin}/**`, async (r) => {
    await held;
    const asked = r.request().url(), q = new URL(asked).searchParams;
    r.fulfill({ status: 302, headers: { location: refuse ? `${q.get('redirect_uri')}?error=access_denied&state=${q.get('state')}` : system.approve(asked, 'rui@co') } });
  });
  const page = await context.newPage(); page.problems = []; page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => page.problems.push(e.message));
  await page.goto(`${url}/conexoes`);
  await page.locator('.sistemas .sis-lista, .sistemas .sis-vazio').first().waitFor();
  return { root, url, page, context, system, access, refuse: (v) => { refuse = v; }, hold: () => { let go; held = new Promise((ok) => { go = ok; }); return go; }, saved: async () => JSON.parse(await readFile(arquivoIntegracoes(root), 'utf8')) };
}
const photo = async (page, name, part = page) => { if (process.env.FOTOS) { await page.evaluate(() => document.fonts.ready); await part.screenshot({ path: join(process.env.FOTOS, `${name}.png`) }); } };
const row = (page, name) => page.locator('.sis-linha', { hasText: name });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

// A system whose login page is on its own site, which says its name and its logo.
const ALMOXA = 'https://almoxa-api.example/mcp', ALMOXA_SITE = 'https://almoxa.example';
const almoxa = (pages = { [`${ALMOXA_SITE}/`]: fakePage('<title>Almoxa</title><link rel="icon" href="/logo.svg">'), [`${ALMOXA_SITE}/logo.svg`]: fakeImage(fakeSvg('#0E9F8E')) }) =>
  ({ origin: new URL(ALMOXA).origin, login: `${ALMOXA_SITE}/entrar`, serverInfo: { name: 'almoxa-mcp' }, pages });
// The image that is really drawn, or the letter in its place.
const logoIn = (box) => box.locator('.ligar-marca').last().evaluate(async (e) => { const i = e.querySelector('img'); await i?.decode().catch(() => {}); return i?.naturalWidth ? new URL(i.src).pathname : e.textContent; });
const LOGO = /^\/marcas\/fontes\/almoxa_api\b.*\.svg$/;

test('without Composio: the systems, what each one does, who signed in and the switch; one that asks for no login says why', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page } = await open(t, { systems: FIVE, signedIn: [['ana', 'almoxa'], ['caio', 'almoxa'], ['ana', 'chamados']], width, height });
    await page.locator('.passo-composio').waitFor();
    assert.deepEqual(await page.locator('.sis-nome strong').allTextContents(), ['Almoxa', 'Chamados', 'Contas', 'Mural']);
    assert.deepEqual(await page.locator('.sis-faz').allTextContents(), ['1 lê, 1 muda dados', '1 lê, 1 muda dados', '1 lê, 1 muda dados', '1 lê']);
    assert.deepEqual(await page.locator('.sis-quem').allTextContents(), ['3 de 4 entraram', '2 de 4 entraram', 'Só você', 'Só você']);
    const switches = page.getByRole('switch');
    assert.deepEqual(await switches.evaluateAll((l) => l.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-checked'), b.disabled])),
      [['A equipe usa Almoxa', 'true', false], ['A equipe usa Chamados', 'true', false], ['A equipe usa Contas', 'false', false], ['A equipe usa Mural', 'false', true]]);
    assert.match(await row(page, 'Mural').innerText(), /Não pede login, então a equipe não pode usar/);
    assert.equal(await page.locator('.sis-nota').count(), 0);
    assert.ok(await fits(page), 'no sideways scroll');
    assert.ok(await page.evaluate(() => document.fonts.check('15px Manrope')));
    await photo(page, `systems-${width}`);
    assert.deepEqual(page.problems, []);
  }
});

test('the list shows each logo on white in both themes, or the letter, and keeps the rest of the row', OPTIONS, async (t) => {
  const logos = { almoxa: fakeSvg('#0E9F8E'), chamados: fakeSvg('#000') };
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const long = 'Controle de contas a pagar e a receber 2', systems = { ...FIVE, contas: { ...FIVE.contas, nome: long } };
    const { page } = await open(t, { systems, signedIn: [['ana', 'almoxa']], logos, width, height });
    for (const theme of ['dark', 'light']) {
      await page.evaluate((v) => { if (v === 'light') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; }, theme);
      assert.match(await logoIn(row(page, 'Almoxa')), /^\/marcas\/fontes\/almoxa\.svg$/);
      assert.match(await logoIn(row(page, 'Chamados')), /^\/marcas\/fontes\/chamados\.svg$/);
      assert.equal(await logoIn(row(page, long)), 'C');
      const tile = await row(page, 'Chamados').locator('.ligar-marca').evaluate((e) => [getComputedStyle(e).backgroundColor, e.offsetWidth, e.offsetHeight]);
      assert.deepEqual(tile, ['rgb(255, 255, 255)', 40, 40], `a black logo is seen in the ${theme} theme`);
      await photo(page, `list-${theme}-${width}`);
    }
    assert.match(await row(page, 'Almoxa').innerText(), /mcp\.almoxa\.example[\s\S]*1 lê, 1 muda dados[\s\S]*2 de 4 entraram/);
    assert.ok(await pencil(page, long).evaluate((b) => b.getBoundingClientRect().right <= innerWidth), 'a long name leaves room for the pencil');
    assert.ok(await fits(page), 'no sideways scroll');
    assert.deepEqual(page.problems, []);
  }
});

const pencil = (page, name) => page.getByRole('button', { name: `Trocar o nome do ${name}` });
const nameField = (page) => page.getByRole('textbox', { name: 'Nome do sistema' });

test('the owner changes the name in the list: Enter saves, Esc gives up, and the focus goes back to the pencil', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page, saved } = await open(t, { systems: FIVE, width, height }), field = nameField(page);
    const seen = () => pencil(page, 'Almoxa').evaluate((b) => getComputedStyle(b).opacity);
    if (width > 760) {
      await page.mouse.move(0, 0);
      assert.equal(await seen(), '0');
      await row(page, 'Almoxa').hover();
    }
    await page.waitForFunction((b) => getComputedStyle(b).opacity === '1', await pencil(page, 'Almoxa').elementHandle());
    await pencil(page, 'Almoxa').click();
    assert.deepEqual([await field.inputValue(), await isFocused(field), await field.evaluate((i) => i.selectionEnd - i.selectionStart)], ['Almoxa', true, 6]);
    await photo(page, `renaming-${width}`);
    assert.ok(await fits(page), 'no sideways scroll');

    await field.fill('Outro'); await page.keyboard.press('Escape');
    assert.deepEqual([await field.count(), await isFocused(pencil(page, 'Almoxa')), (await saved()).almoxa.nome], [0, true, 'Almoxa']);
    // With the keyboard alone, from the pencil.
    await page.keyboard.press('Enter');
    await field.fill('  '); await page.keyboard.press('Enter');
    await page.getByRole('alert').getByText('Escreva um nome para o sistema.').waitFor();
    assert.deepEqual([await isFocused(field), await field.getAttribute('aria-invalid')], [true, 'true']);
    await page.keyboard.type('Estoque  da loja');
    assert.deepEqual([await field.getAttribute('aria-invalid'), await page.getByRole('alert').count()], [null, 0]);
    await page.keyboard.press('Enter');
    await pencil(page, 'Estoque da loja').waitFor();
    assert.ok(await isFocused(pencil(page, 'Estoque da loja')));
    const { almoxa } = await saved();
    assert.deepEqual([almoxa.nome, almoxa.namedByOwner, almoxa.equipe], ['Estoque da loja', true, true]);

    await pencil(page, 'Contas').click(); await field.fill('Financeiro'); await page.getByRole('button', { name: 'Cancelar' }).click();
    assert.ok(await isFocused(pencil(page, 'Contas')));
    await pencil(page, 'Contas').click(); await field.fill('Financeiro'); await page.getByRole('button', { name: 'Salvar' }).click();
    await pencil(page, 'Financeiro').waitFor();
    assert.equal((await saved()).contas.nome, 'Financeiro');
    assert.deepEqual(page.problems, []);
  }
});

test('a refused name stays written, with the reason; a reread in the middle keeps what is being typed', OPTIONS, async (t) => {
  const { root, page, saved } = await open(t, { systems: FIVE }), field = nameField(page);
  let answer = (r) => r.fulfill({ status: 404, json: { erro: 'Este sistema não está mais ligado.' } });
  await page.route('**/api/fontes/renomear', (r) => answer(r));
  await pencil(page, 'Almoxa').click(); await field.fill('Almoxa Matriz'); await page.keyboard.press('Enter');
  await page.getByRole('alert').getByText('Este sistema não está mais ligado.').waitFor();
  assert.deepEqual([await field.inputValue(), await isFocused(field), await field.getAttribute('aria-invalid')], ['Almoxa Matriz', true, 'true']);
  await photo(page, 'rename-refused');
  answer = (r) => r.abort();
  await page.keyboard.press('Enter');
  await page.getByRole('alert').getByText('O nome não foi salvo. O painel não respondeu. Tente de novo.').waitFor();

  // Another system changes in the meantime, and the page reads again with the caret in the middle of the name.
  await field.fill('Almoxa Norte'); await field.evaluate((i) => i.setSelectionRange(3, 3));
  await writeFile(arquivoIntegracoes(root), JSON.stringify({ ...await saved(), contas: { ...FIVE.contas, nome: 'Contas a pagar' } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await row(page, 'Contas a pagar').waitFor();
  assert.deepEqual([await field.inputValue(), await isFocused(field), await field.evaluate((i) => i.selectionStart)], ['Almoxa Norte', true, 3]);
  answer = (r) => r.continue();
  await page.keyboard.press('Enter');
  await pencil(page, 'Almoxa Norte').waitFor();
  assert.equal((await saved()).almoxa.nome, 'Almoxa Norte');
  assert.deepEqual(page.problems, []);
});

test('with no system there is one button, inside the box; the reading shows its bones, and one that fails can be tried again', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page } = await open(t, { width, height }), box = page.locator('.sis-vazio'), connect = page.getByRole('button', { name: 'Ligar pelo endereço' });
    assert.deepEqual([await connect.count(), await box.getByRole('button').allInnerTexts()], [1, ['Ligar pelo endereço', 'Como funciona o login da equipe']]);
    await photo(page, `empty-${width}`);
    await connect.click(); await page.keyboard.press('Escape');
    assert.ok(await isFocused(connect));
    assert.ok(await fits(page));
  }
  const { page } = await open(t, { systems: FIVE });
  let works = false, held;
  await page.route('**/api/estado', (r) => { held = r; });
  await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); }); // the stored copy would take the place of the wait
  await page.reload({ waitUntil: 'commit' });
  await page.locator('.sis-espera .sis-linha').nth(2).waitFor();
  await photo(page, 'loading');
  while (!held) await page.waitForTimeout(20);
  await held.continue(); await row(page, 'Contas').waitFor();
  await page.unroute('**/api/estado');
  await page.route('**/api/estado', (r) => (works ? r.continue() : r.fulfill({ status: 500, json: {} })));
  await page.getByRole('switch', { name: 'A equipe usa Contas' }).click();
  const box = page.locator('.sis-vazio');
  await box.getByText('Não deu para carregar os sistemas ligados.').waitFor();
  await photo(page, 'list-failed');
  works = true; await box.getByRole('button', { name: 'Tentar de novo' }).click();
  await row(page, 'Contas').waitFor();
  assert.equal(await page.locator('.sis-topo').getByRole('button', { name: 'Ligar pelo endereço' }).count(), 1);
});

test('marking takes one tap; unmarking says who loses the access, and only then cuts', OPTIONS, async (t) => {
  const { page, saved, access, system } = await open(t, { systems: FIVE, signedIn: [['ana', 'almoxa'], ['caio', 'almoxa'], ['ana', 'chamados']] });
  const contas = page.getByRole('switch', { name: 'A equipe usa Contas' }), almoxa = page.getByRole('switch', { name: 'A equipe usa Almoxa' });
  await contas.click();
  await row(page, 'Contas').getByText('1 de 4 entrou').waitFor();
  assert.equal((await saved()).contas.equipe, true);
  await page.waitForFunction(() => document.activeElement?.dataset.sistema === 'contas');
  const ask = page.locator('.sis-parar');
  await almoxa.click();
  await ask.getByText('2 pessoas perdem o acesso:').waitFor();
  assert.match(await ask.innerText(), /Ana e Caio\./);
  await photo(page, 'unmark');
  assert.equal(await ask.getByRole('button', { name: 'Cancelar' }).evaluate((b) => b === document.activeElement), true);
  await page.keyboard.press('Escape');
  assert.deepEqual([(await saved()).almoxa.equipe, access.list({ connection: 'almoxa' }).length, await almoxa.getAttribute('aria-checked')], [true, 2, 'true']);
  // One more person leaves while the page is open: the question is about who is in now. And the system does not confirm the other cut.
  await access.cut({ person: 'caio', connection: 'almoxa' });
  system.down = true;
  await almoxa.click();
  await ask.getByText('1 pessoa perde o acesso:').waitFor();
  await ask.getByRole('button', { name: 'Tirar o acesso da equipe' }).click();
  await row(page, 'Almoxa').getByText('Só você').waitFor();
  assert.equal(await row(page, 'Almoxa').getByRole('status').innerText(), 'Os acessos foram apagados aqui, mas o Almoxa não confirmou o corte de Ana. Confira lá se o acesso saiu.');
  assert.deepEqual([(await saved()).almoxa.equipe, access.list().map((a) => a.connection)], [undefined, ['chamados']]);
  // The app does not answer: the switch goes back, with the reason.
  await almoxa.click();
  await row(page, 'Almoxa').locator('.sis-nota.erro').waitFor();
  assert.equal(await almoxa.getAttribute('aria-checked'), 'false');
  assert.deepEqual(page.problems, []);
});

test('connect by address with the mark: the login ends in the other tab and this window goes on by itself', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page, context, saved } = await open(t, { width, height });
    assert.match(await page.locator('.sis-vazio').innerText(), /Nenhum sistema ligado ainda/);
    await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
    const box = page.locator('#ligar'), field = box.getByLabel('Endereço MCP do sistema');
    assert.equal(await box.locator('h2').innerText(), 'Ligar pelo endereço');
    await photo(page, `address-${width}`);
    await field.fill('mcp.system'); await page.keyboard.press('Enter');
    await box.getByRole('alert').getByText('O endereço começa com https://.').waitFor();
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
    await field.fill(SYSTEM_MCP); await box.getByRole('switch').click();
    assert.equal(await box.getByText('não tem endereço na internet').isVisible(), false);
    const other = context.waitForEvent('page');
    await box.getByRole('button', { name: 'Entrar no sistema' }).click();
    await box.getByLabel('Nome no Revy').waitFor();
    // The other tab closes by itself or, when the browser does not let it, says that it may be closed.
    const tab = await other;
    if (!tab.isClosed()) await tab.getByText('Esta aqui pode ser fechada.').waitFor().catch((e) => { if (!tab.isClosed()) throw e; });
    assert.equal(await box.getByRole('switch').getAttribute('aria-checked'), 'true', 'the mark survived the login');
    assert.deepEqual(await box.locator('.ligar-ferramentas > section').allInnerTexts().then((l) => l.map((x) => x.split(/\n+/))), [['Só leem', '1', 'Consultam, sem mudar nada.', 'List hours'], ['Mudam algo', '1', 'Continuam pedindo aprovação.', 'Add hours']]);
    assert.doesNotMatch(await box.innerText(), /nunca altera/);
    await photo(page, `tools-${width}`);
    assert.deepEqual(await saved(), {}, 'nothing before the tools are released');
    await box.getByRole('button', { name: 'Liberar ferramentas' }).click();
    await box.getByRole('heading', { name: 'System ligado' }).waitFor();
    assert.match(await box.innerText(), /cada pessoa recebe na conversa um link só dela/);
    await box.getByRole('button', { name: 'Concluir' }).click();
    assert.equal(await row(page, 'System').getByRole('switch').getAttribute('aria-checked'), 'true');
    assert.equal((await saved()).system.equipe, true);
    assert.ok(await fits(page));
    assert.deepEqual(page.problems, []);
  }
});

test('the login does not end: the address and the choice stay for another try; the tab alone also goes on', OPTIONS, async (t) => {
  const { url, page, context, refuse, saved } = await open(t);
  await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  const box = page.locator('#ligar');
  await box.getByLabel('Endereço MCP do sistema').fill(SYSTEM_MCP); await box.getByRole('switch').click();
  refuse(true); await box.getByRole('button', { name: 'Entrar no sistema' }).click();
  await box.getByRole('heading', { name: 'O login não terminou' }).waitFor();
  assert.deepEqual(await box.locator('dd').allInnerTexts(), [SYSTEM_MCP, 'Você e a equipe']);
  await photo(page, 'login-failed');
  refuse(false); await box.getByRole('button', { name: 'Tentar de novo' }).click();
  await box.getByLabel('Nome no Revy').waitFor();
  assert.equal(await box.getByRole('switch').getAttribute('aria-checked'), 'true');
  // The first tab was closed in the middle: the one that came back does it alone.
  await page.close();
  const alone = await context.newPage(); await alone.goto(`${url}/conexoes?fonte=system`);
  await alone.locator('#ligar').getByRole('button', { name: 'Liberar ferramentas' }).click();
  await alone.locator('#ligar').getByRole('heading', { name: 'System ligado' }).waitFor();
  assert.equal(new URL(alone.url()).search, '');
  assert.equal((await saved()).system.equipe, true);
});

test('the tab that comes back alone, with the first one closed, still says which system it was and keeps what was chosen', OPTIONS, async (t) => {
  const { page, context, refuse, hold } = await open(t, { fake: almoxa() }), box = page.locator('#ligar'), letIn = hold();
  refuse(true);
  await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  await box.getByLabel('Endereço MCP do sistema').fill(ALMOXA); await box.getByRole('switch').click();
  const other = context.waitForEvent('page');
  await box.getByRole('button', { name: 'Entrar no sistema' }).click();
  await box.getByRole('heading', { name: 'Entre no Almoxa' }).waitFor();
  const alone = await other; await page.close(); letIn();
  const back = alone.locator('#ligar');
  await back.getByRole('heading', { name: 'O login não terminou' }).waitFor();
  assert.deepEqual([await back.locator('.ligar-par b').allInnerTexts(), await back.locator('dd').allInnerTexts()], [['Revy', 'Almoxa'], [ALMOXA, 'Você e a equipe']]);
  assert.match(await logoIn(back), LOGO);
  assert.equal(await alone.evaluate(() => localStorage.getItem('revy-ligando')), null, 'nothing is left behind in the browser');
});

test('connected from the Map with the switch off, the last step says where the switch is', OPTIONS, async (t) => {
  const { url, page } = await open(t, { systems: FIVE });
  await page.goto(`${url}/mapa?fonte=contas`);
  const step = page.locator('.ligar-janela');
  await step.getByRole('button', { name: 'Liberar ferramentas' }).click();
  await step.getByText('ligue a chave “A equipe usa” em Conexões, em Sistemas ligados pelo endereço.').waitFor();
});

test('without an address on the internet: the list and the window say why the link is not sent, and point to the token', OPTIONS, async (t) => {
  const { page } = await open(t, { systems: FIVE, domain: '' });
  assert.equal(await page.locator('.sis-nota').innerText(), 'O painel não tem endereço na internet, então o link de entrada não sai. Em Pessoas você cola o token de cada pessoa, ou veja como dar um endereço ao painel.');
  assert.deepEqual(await page.locator('.sis-nota a').evaluateAll((l) => l.map((a) => a.getAttribute('href'))), ['/pessoas']);
  await photo(page, 'no-address');
  await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  const note = page.locator('#ligar').getByText('Você ainda pode colar o token de cada pessoa na ficha dela.');
  assert.equal(await note.isVisible(), false);
  await page.locator('#ligar').getByRole('switch').click();
  assert.equal(await note.isVisible(), true);
});

test('English: the same screen, without Portuguese left', OPTIONS, async (t) => {
  const { page } = await open(t, { systems: FIVE, signedIn: [['ana', 'almoxa']], domain: '', english: true });
  assert.match(await page.locator('.sistemas').innerText(), /Systems connected by address[\s\S]*In People you can paste each person's token, or see how to give the dashboard an address\.[\s\S]*2 of 4 signed in/);
  await page.getByRole('button', { name: 'Rename Almoxa' }).click();
  await page.getByRole('textbox', { name: 'System name' }).fill(' '); await page.keyboard.press('Enter');
  await page.getByRole('alert').getByText('Write a name for the system.').waitFor();
  assert.doesNotMatch(await page.locator('.sistemas').innerText(), /[ãçõ]|equipe|acesso|você|salvar|nome/i);
  await page.keyboard.press('Escape');
  await page.getByRole('switch', { name: 'The team uses Almoxa' }).click();
  await page.locator('.sis-parar').getByText('1 person loses access:').waitFor();
  assert.doesNotMatch(await page.locator('.sistemas').innerText(), /[ãçõ]|equipe|acesso|você/i);
});

test('a login that came back to the Map goes on there; a system already in the team keeps the mark, and Cancel changes nothing', OPTIONS, async (t) => {
  const { url, page, saved } = await open(t, { systems: FIVE }), before = await saved();
  await page.goto(`${url}/mapa?fonte=almoxa`);
  const step = page.locator('.ligar-janela');
  await step.getByText('O que os agentes podem fazer').waitFor();
  assert.equal(await step.getByLabel('Nome no Revy').inputValue(), 'Almoxa');
  assert.equal(await step.getByRole('switch').count(), 0);
  await photo(page, 'map', step);
  await step.getByRole('button', { name: 'Cancelar' }).click();
  await step.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.ligar-msg').innerText(), '');
  assert.deepEqual(await saved(), before);
  assert.deepEqual(page.problems, []);
});

test('a system that asks for no login: the window says why the team cannot use it, and connects it for the owner only', OPTIONS, async (t) => {
  const { url, page } = await open(t), asked = [];
  await page.route('**/api/fontes/ferramentas', (r) => r.fulfill({ json: { id: 'mural', nome: 'Mural', marca: null, podeEquipe: false, jaEquipe: false, equipe: false, ferramentas: [{ nome: 'list_posts', titulo: 'List posts', muda: false, ligada: true }] } }));
  await page.route('**/api/fontes/confirmar', (r) => { asked.push(r.request().postDataJSON()); r.fulfill({ json: { id: 'mural', liberadas: 1 } }); });
  await page.goto(`${url}/conexoes?fonte=mural`);
  const box = page.locator('#ligar');
  await box.getByRole('heading', { name: 'O Mural não pede login' }).waitFor();
  assert.equal(await box.getByRole('switch').count(), 0);
  assert.match(await box.innerText(), /Dá para ligar, mas só para você\./);
  await photo(page, 'open-system');
  await box.getByRole('button', { name: 'Ligar só para mim' }).click();
  await box.getByText('Não usa, porque o sistema não pede login.').waitFor();
  assert.deepEqual(asked, [{ id: 'mural', equipe: false }]);
});

test('connected with a pasted token: the last step asks for each person\'s token and promises no link', OPTIONS, async (t) => {
  const { url, page } = await open(t);
  await page.route('**/api/fontes/ferramentas', (r) => r.fulfill({ json: { id: 'folha', nome: 'Folha', marca: null, podeEquipe: true, jaEquipe: false, equipe: true, ferramentas: [{ nome: 'list_posts', titulo: 'List posts', muda: false, ligada: true }] } }));
  await page.route('**/api/fontes/confirmar', (r) => r.fulfill({ json: { id: 'folha', liberadas: 1, equipe: true, soToken: true } }));
  await page.goto(`${url}/conexoes?fonte=folha`);
  const box = page.locator('#ligar');
  await box.getByRole('button', { name: 'Liberar ferramentas' }).click();
  await box.getByRole('heading', { name: 'Folha ligado' }).waitFor();
  assert.match(await box.innerText(), /Falta colar o token de cada pessoa, na ficha dela em Pessoas\./);
  assert.doesNotMatch(await box.innerText(), /um link só dela/);
  await photo(page, 'token-done');
  // On a phone the footer buttons stretch: the label of the link stays in the middle, as in the ones that are buttons.
  await page.setViewportSize({ width: 390, height: 844 });
  const offCentre = await box.getByRole('link', { name: 'Abrir Pessoas' }).evaluate((a) => {
    const range = document.createRange(); range.selectNodeContents(a);
    const text = range.getBoundingClientRect(), link = a.getBoundingClientRect();
    return Math.abs((text.left + text.right) - (link.left + link.right)) / 2;
  });
  assert.ok(offCentre < 1, `label ${offCentre}px off the centre`);
  await photo(page, 'token-done-390');
});

test('each step shows the name and the logo of the system; the name in the field is the one that stays', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page, saved, hold } = await open(t, { width, height, fake: almoxa() }), box = page.locator('#ligar'), field = box.getByLabel('Nome no Revy');
    const signIn = async () => {
      await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
      await box.getByText('Passo 1 de 3').waitFor();
      await box.getByLabel('Endereço MCP do sistema').fill(ALMOXA); await page.keyboard.press('Enter');
    };
    const letIn = hold();
    await signIn();
    await box.getByRole('heading', { name: 'Entre no Almoxa' }).waitFor();
    assert.match(await logoIn(box), LOGO);
    assert.match(await box.innerText(), /Passo 2 de 3[\s\S]*Revy\s+Almoxa/);
    await photo(page, `waiting-${width}`);
    letIn();
    await field.waitFor();
    assert.deepEqual([await box.locator('h2').innerText(), await field.inputValue()], ['O que os agentes podem fazer', 'Almoxa']);
    assert.match(await logoIn(box), LOGO);
    await box.getByText('Passo 3 de 3').waitFor();
    await photo(page, `named-tools-${width}`);
    // An empty name does not go: the reason is beside the field, and nothing is saved.
    await field.fill('  '); await box.getByRole('button', { name: 'Liberar ferramentas' }).click();
    await box.getByRole('alert').getByText('Escreva um nome para o sistema.').waitFor();
    assert.deepEqual([await isFocused(field), await field.getAttribute('aria-invalid'), await saved()], [true, 'true', {}]);
    await field.fill('Outro');
    assert.equal(await box.getByText('É assim que você e a equipe vão ver o sistema.').isVisible(), true);
    await box.getByRole('button', { name: 'Cancelar' }).click();
    await page.waitForFunction(() => !document.querySelector('#ligar').open);
    assert.deepEqual(await saved(), {}, 'giving up saves nothing');

    await signIn(); await field.waitFor();
    await box.getByRole('button', { name: 'Liberar ferramentas' }).click();
    await box.getByRole('heading', { name: 'Almoxa ligado' }).waitFor();
    assert.match(await logoIn(box), LOGO);
    await photo(page, `done-${width}`);
    const names = async () => Object.values(await saved()).map((i) => [i.nome, i.namedByOwner]);
    assert.deepEqual(await names(), [['Almoxa', undefined]], 'a name nobody touched is not the choice of the owner');
    await box.getByRole('button', { name: 'Concluir' }).click();

    await signIn(); await field.fill('Estoque da loja'); await page.keyboard.press('Enter');
    await box.getByRole('heading', { name: 'Estoque da loja ligado' }).waitFor();
    assert.deepEqual(await names(), [['Estoque da loja', true]]);
    await box.getByRole('button', { name: 'Concluir' }).click();
    await row(page, 'Estoque da loja').waitFor();
    assert.ok(await fits(page));
    assert.deepEqual(page.problems, []);
  }
});

test('while nobody says the name, the window shows the address and no guess; an image that fails gives way to the letter', OPTIONS, async (t) => {
  const { page, hold } = await open(t, { fake: almoxa({ [`${ALMOXA_SITE}/`]: () => new Promise(() => {}) }) }), box = page.locator('#ligar'), letIn = hold();
  await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  await box.getByLabel('Endereço MCP do sistema').fill(ALMOXA); await page.keyboard.press('Enter');
  await box.getByRole('heading', { name: 'Entre no sistema' }).waitFor();
  assert.match(await box.innerText(), /Revy\s+almoxa-api\.example/);
  assert.equal(await box.locator('.ligar-marca img').count(), 0);
  await photo(page, 'waiting-host');
  letIn();
  await box.getByLabel('Nome no Revy').waitFor();

  const broken = await open(t, { fake: almoxa() }), window = broken.page.locator('#ligar');
  await broken.page.route('**/marcas/fontes/**', (r) => r.fulfill({ status: 500 }));
  await broken.page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  await window.getByLabel('Endereço MCP do sistema').fill(ALMOXA); await broken.page.keyboard.press('Enter');
  await window.getByLabel('Nome no Revy').waitFor();
  await broken.page.waitForFunction(() => document.querySelector('#ligar .ligar-marca')?.textContent === 'A');
});

test('the tools: five in sight and the rest in place; a reading that fails can be tried again, and giving up is not undone by a late answer', OPTIONS, async (t) => {
  const { url, page } = await open(t), box = page.locator('#ligar');
  const tools = Array.from({ length: 9 }, (_, i) => ({ nome: `t${i}`, titulo: `Tool ${i}`, muda: false, ligada: true }));
  let answer = (r) => r.fulfill({ status: 502, json: { erro: 'O sistema não respondeu.' } });
  await page.route('**/api/fontes/ferramentas', (r) => answer(r));
  await page.goto(`${url}/conexoes?fonte=almoxa`);
  await box.getByText('O sistema não respondeu.').waitFor();
  const reply = (r) => r.fulfill({ json: { id: 'almoxa', nome: 'Almoxa', marca: null, podeEquipe: true, jaEquipe: false, equipe: false, ferramentas: tools } });
  answer = reply;
  await box.getByRole('button', { name: 'Tentar de novo' }).click();
  await box.getByText('Tool 4').waitFor();
  assert.deepEqual([await box.locator('li:visible').count(), await box.locator('.ligar-ferramentas section').count()], [5, 1]);
  await box.getByRole('button', { name: 'Ver mais 4' }).click();
  assert.deepEqual([await box.locator('li:visible').count(), await box.getByRole('button', { name: /Ver mais/ }).count(), await isFocused(box.getByText('Tool 5'))], [9, 0, true]);

  let late; answer = (r) => { late = r; };
  await page.goto(`${url}/conexoes?fonte=almoxa`);
  await box.getByText('Lendo o que ele permite fazer…').waitFor();
  await photo(page, 'reading');
  await box.getByRole('button', { name: 'Cancelar' }).click();
  await reply(late);
  await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  await page.waitForTimeout(300);
  assert.equal(await box.locator('h2').innerText(), 'Ligar pelo endereço');
  assert.deepEqual(page.problems, []);
});

test('a system without an automatic login: the token is asked for with its logo, and a refused one is corrected right there', OPTIONS, async (t) => {
  const { page } = await open(t), box = page.locator('#ligar'), sent = [];
  let works = false;
  await page.route('**/api/fontes/entrar', (r) => r.fulfill({ json: { pedeToken: true, id: 'folha', nome: 'Folha', marca: null } }));
  await page.route('**/api/fontes/token', (r) => { sent.push(r.request().postDataJSON()); r.fulfill({ json: { id: 'folha' } }); });
  await page.route('**/api/fontes/ferramentas', (r) => r.fulfill(works ? { json: { id: 'folha', nome: 'Folha', marca: null, podeEquipe: true, jaEquipe: false, equipe: true, ferramentas: [{ nome: 'list_posts', titulo: 'List posts', muda: false, ligada: true }] } } : { status: 502, json: { erro: 'O sistema recusou o token.' } }));
  await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
  await box.getByLabel('Endereço MCP do sistema').fill('https://folha.example/mcp'); await box.getByRole('switch').click(); await page.keyboard.press('Tab');
  await box.getByRole('button', { name: 'Entrar no sistema' }).click();
  await box.getByRole('heading', { name: 'Folha não tem login automático' }).waitFor();
  const field = box.getByLabel('Seu token do Folha');
  assert.equal(await logoIn(box), 'F');
  assert.match(await box.innerText(), /Passo 2 de 3[\s\S]*O de cada pessoa você cola na ficha dela, em Pessoas\./);
  await photo(page, 'token');
  await page.keyboard.press('Enter');
  await box.getByRole('alert').getByText('Cole o token para continuar.').waitFor();
  await field.fill('token-errado'); await page.keyboard.press('Enter');
  await box.getByText('O sistema recusou o token.').waitFor();
  assert.equal(await field.inputValue(), 'token-errado');
  works = true;
  await field.fill('token-certo'); await page.keyboard.press('Enter');
  assert.equal(await box.getByLabel('Nome no Revy').inputValue(), 'Folha');
  assert.deepEqual(sent, [{ id: 'folha', token: 'token-errado' }, { id: 'folha', token: 'token-certo' }]);
  assert.deepEqual(page.problems, []);
});

test('the window in English, from the address to the end, without Portuguese left', OPTIONS, async (t) => {
  const { page, hold, refuse } = await open(t, { fake: almoxa(), english: true, domain: '' }), box = page.locator('#ligar'), letIn = hold();
  const clean = async () => assert.doesNotMatch(await box.innerText(), /[ãçõáéíóú]|equipe|sistema|ligad|passo|voc/i);
  refuse(true);
  await page.getByRole('button', { name: 'Connect by address' }).click();
  await box.getByLabel("The system's MCP address").fill(ALMOXA); await box.getByRole('switch').click(); await clean();
  await page.keyboard.press('Tab'); await box.getByRole('button', { name: 'Sign in to the system' }).click();
  await box.getByRole('heading', { name: 'Sign in to Almoxa' }).waitFor(); await clean();
  letIn();
  await box.getByText('You and the team').waitFor(); await clean();
  refuse(false); await box.getByRole('button', { name: 'Try again' }).click();
  await box.getByLabel('Name in Revy').waitFor(); await clean();
  await box.getByRole('button', { name: 'Allow tools' }).click();
  await box.getByRole('heading', { name: 'Almoxa connected' }).waitFor(); await clean();
});

const guideOf = (page) => page.getByRole('dialog', { name: 'Como funciona o login da equipe' });
const isFocused = (locator) => locator.evaluate((e) => e === document.activeElement);
// Three ways out: the key, the button and a click outside the window.
const WAYS_OUT = [(page) => page.keyboard.press('Escape'), (page) => guideOf(page).getByRole('button', { name: 'Fechar' }).click(), (page) => page.mouse.click(5, 5)];

test('the guide to the team sign-in opens here, from the list and from the window, and closing it loses nothing', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page, context } = await open(t, { systems: FIVE, domain: '', width, height }), guide = guideOf(page), box = page.locator('#ligar');
    const outside = []; context.on('request', (r) => { if (new URL(r.url()).hostname !== '127.0.0.1') outside.push(r.url()); });
    const address = guide.locator('details', { hasText: 'Meu painel não tem endereço na internet' });
    const fromList = page.locator('.sistemas').getByRole('button', { name: 'Como funciona o login da equipe' });
    await fromList.click();
    await guide.getByText('São 10 minutos para cada parte').waitFor();
    assert.equal(await address.getAttribute('open'), null);
    assert.ok(await page.evaluate(() => document.fonts.check('15px Manrope') && document.fonts.check('17px Sora')));
    assert.ok(await fits(page), 'no sideways scroll');
    const fit = await guide.evaluate((d) => { const r = d.getBoundingClientRect(), b = [...d.children].at(-1); return { left: r.left, right: r.right, bottom: r.bottom, sideways: b.scrollWidth > b.clientWidth, scrolls: b.scrollHeight > b.clientHeight }; });
    assert.ok(fit.left >= 0 && fit.right <= width && fit.bottom <= height && !fit.sideways && (width > 760 || fit.scrolls), JSON.stringify(fit));
    await photo(page, `guide-${width}`);
    await page.keyboard.press('Escape');
    assert.deepEqual([await guide.count(), await isFocused(fromList)], [0, true]);

    const notice = page.locator('.sis-nota').getByRole('button', { name: 'como dar um endereço ao painel' });
    await notice.click();
    await address.getByText('Dar um endereço ao painel.').waitFor();
    assert.ok(await address.locator('summary').evaluate((e) => e === document.activeElement && e.getBoundingClientRect().bottom < innerHeight));
    await photo(page, `guide-address-${width}`);
    await page.keyboard.press('Escape');
    assert.ok(await isFocused(notice));

    await page.getByRole('button', { name: 'Ligar pelo endereço' }).click();
    const field = box.getByLabel('Endereço MCP do sistema'), toggle = box.getByRole('switch');
    await field.fill('https://almoxa-api.example/mc'); await toggle.click();
    for (const name of ['Como funciona o login da equipe', 'Ver o que fazer']) for (const leave of WAYS_OUT) {
      const link = box.getByRole('button', { name });
      await link.click();
      await guide.waitFor();
      assert.equal(await address.getAttribute('open') !== null, name === 'Ver o que fazer');
      await leave(page);
      await guide.waitFor({ state: 'detached' });
      assert.deepEqual([await box.isVisible(), await field.inputValue(), await toggle.getAttribute('aria-checked'), await isFocused(link)], [true, 'https://almoxa-api.example/mc', 'true', true]);
    }
    await photo(page, `address-with-guide-${width}`);
    assert.deepEqual([outside, context.pages().length, page.problems], [[], 1, []]);
  }
});

test('the window opens the same guide on the Map, in People and in Settings, and Esc closes only the guide', OPTIONS, async (t) => {
  const { url, page, context } = await open(t), guide = guideOf(page);
  page.setDefaultTimeout(10000);
  for (const [path, holder] of [['/mapa#conexoes', '.ligar'], ['/pessoas?pessoa=ana&aba=acesso', '#ligar-app'], ['/configuracoes', '#ligar .ligar']]) {
    await page.goto(`${url}${path}`);
    const window = page.locator(holder);
    await window.waitFor({ state: 'attached' });
    await page.waitForFunction((s) => document.querySelector(s)?.manual, holder);
    await window.evaluate((e) => { const d = e.closest('dialog'); if (d && !d.open) d.showModal(); e.manual(); });
    await window.getByLabel('Endereço MCP do sistema').fill('https://almoxa-api.example/mcp');
    const link = window.getByRole('button', { name: 'Como funciona o login da equipe' });
    await link.click();
    await guide.getByText('O que a pessoa faz').waitFor();
    await photo(page, `guide${path.replace(/\W/g, '-')}`);
    await page.keyboard.press('Escape');
    assert.deepEqual([await guide.count(), await window.getByLabel('Endereço MCP do sistema').inputValue(), await isFocused(link)], [0, 'https://almoxa-api.example/mcp', true], path);
  }
  assert.deepEqual([context.pages().length, page.problems], [1, []]);
});

test('the guide covers the six subjects in both languages, without a link out nor Portuguese left in English', OPTIONS, async (t) => {
  for (const [english, name, subjects] of [
    [false, 'Como funciona o login da equipe', [/entra com a própria conta/, /Recebe um link só dela/, /10 minutos/, /Colar um token por pessoa/, /\/team-login\/\*/, /remova a pessoa/]],
    [true, "How the team's sign-in works", [/signs in with their own account/, /a link of their own/, /10 minutes/, /Paste a token per person/, /\/team-login\/\*/, /remove the person/]],
  ]) {
    const { page } = await open(t, { systems: FIVE, english });
    await page.locator('.sistemas').getByRole('button', { name }).click();
    const guide = page.getByRole('dialog', { name });
    for (const s of await guide.locator('summary').all()) await s.click();
    const text = await guide.innerText();
    for (const subject of subjects) assert.match(text, subject);
    assert.equal(await guide.locator('a').count(), 0);
    if (english) assert.doesNotMatch(text, /[ãçõáéíóú]|equipe|acesso|painel|pessoa/i);
    await guide.getByRole('button', { name: english ? 'Copy' : 'Copiar' }).click();
    await guide.getByRole('button', { name: english ? 'Copied' : 'Copiado' }).waitFor();
    await guide.locator('details').last().scrollIntoViewIfNeeded();
    await photo(page, `guide-open-${english ? 'en' : 'pt'}`);
    assert.deepEqual(page.problems, []);
  }
});
