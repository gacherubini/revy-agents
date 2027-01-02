// "Linked systems" on the Connections screen, on the real server against a made-up system with a real login: connect by address, mark and unmark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { SYSTEM, SYSTEM_MCP, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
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

async function open(t, { systems = {}, signedIn = [], width = 1280, height = 800, domain = 'painel.test', english = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'linked-')), system = createFakeSystem();
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'estado/conexoes'), { recursive: true }); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify(PEOPLE)); await writeFile(arquivoIntegracoes(root), JSON.stringify(systems));
  for (const [id, i] of Object.entries(systems)) await writeFile(arquivoConexao(root, id), JSON.stringify({ url: i.url, nome: i.nome, ...(id !== 'mural' && { bearer: system.tokenFor('rui@co') }) }));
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
  // The system's own page: authorizes at once, or refuses.
  let refuse = false;
  await context.route(`${SYSTEM}/**`, (r) => {
    const asked = r.request().url(), q = new URL(asked).searchParams;
    r.fulfill({ status: 302, headers: { location: refuse ? `${q.get('redirect_uri')}?error=access_denied&state=${q.get('state')}` : system.approve(asked, 'rui@co') } });
  });
  const page = await context.newPage(); page.problems = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  await page.goto(`${url}/conexoes`);
  await page.locator('.sistemas .sis-lista, .sistemas .sis-vazio').first().waitFor();
  return { root, url, page, context, system, access, refuse: (v) => { refuse = v; }, saved: async () => JSON.parse(await readFile(arquivoIntegracoes(root), 'utf8')) };
}
const photo = async (page, name) => { if (process.env.FOTOS) { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(process.env.FOTOS, `${name}.png`) }); } };
const row = (page, name) => page.locator('.sis-linha', { hasText: name });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('without Composio: the systems, what each one does, who signed in and the switch; one that asks for no login says why', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page } = await open(t, { systems: FIVE, signedIn: [['ana', 'almoxa'], ['caio', 'almoxa'], ['ana', 'chamados']], width, height });
    await page.locator('.passo-composio').waitFor();
    assert.deepEqual(await page.locator('.sis-nome strong').allTextContents(), ['Almoxa', 'Chamados', 'Contas', 'Mural']);
    assert.deepEqual(await page.locator('.sis-faz').allTextContents(), ['1 lê, 1 muda algo', '1 lê, 1 muda algo', '1 lê, 1 muda algo', '1 lê']);
    assert.deepEqual(await page.locator('.sis-quem').allTextContents(), ['2 de 3 entraram', '1 de 3 entrou', 'Só você', 'Só você']);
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

test('marking takes one tap; unmarking says who loses the access, and only then cuts', OPTIONS, async (t) => {
  const { page, saved, access, system } = await open(t, { systems: FIVE, signedIn: [['ana', 'almoxa'], ['caio', 'almoxa'], ['ana', 'chamados']] });
  const contas = page.getByRole('switch', { name: 'A equipe usa Contas' }), almoxa = page.getByRole('switch', { name: 'A equipe usa Almoxa' });
  await contas.click();
  await row(page, 'Contas').getByText('Ninguém entrou ainda').waitFor();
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
    await box.getByRole('heading', { name: 'O que os agentes podem fazer no System' }).waitFor();
    // The other tab closes by itself or, when the browser does not let it, says that it may be closed.
    const tab = await other;
    if (!tab.isClosed()) await tab.getByText('Esta aqui pode ser fechada.').waitFor().catch((e) => { if (!tab.isClosed()) throw e; });
    assert.equal(await box.getByRole('switch').getAttribute('aria-checked'), 'true', 'the mark survived the login');
    assert.deepEqual(await box.locator('.ligar-ferramentas > div').allInnerTexts().then((l) => l.map((x) => x.split(/\n+/))), [['Só leem', 'List hours'], ['Mudam algo', 'Add hours']]);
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
  refuse(false); await box.getByRole('button', { name: 'Tentar de novo' }).click();
  await box.getByRole('heading', { name: 'O que os agentes podem fazer no System' }).waitFor();
  assert.equal(await box.getByRole('switch').getAttribute('aria-checked'), 'true');
  // The first tab was closed in the middle: the one that came back does it alone.
  await page.close();
  const alone = await context.newPage(); await alone.goto(`${url}/conexoes?fonte=system`);
  await alone.locator('#ligar').getByRole('button', { name: 'Liberar ferramentas' }).click();
  await alone.locator('#ligar').getByRole('heading', { name: 'System ligado' }).waitFor();
  assert.equal(new URL(alone.url()).search, '');
  assert.equal((await saved()).system.equipe, true);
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
  assert.match(await page.locator('.sistemas').innerText(), /Connected systems[\s\S]*In People you can paste each person's token, or see how to give the dashboard an address\.[\s\S]*1 of 3 signed in/);
  await page.getByRole('switch', { name: 'The team uses Almoxa' }).click();
  await page.locator('.sis-parar').getByText('1 person loses access:').waitFor();
  assert.doesNotMatch(await page.locator('.sistemas').innerText(), /[ãçõ]|equipe|acesso|você/i);
});

test('a login that came back to the Map goes on there; a system already in the team keeps the mark, and Cancel changes nothing', OPTIONS, async (t) => {
  const { url, page, saved } = await open(t, { systems: FIVE }), before = await saved();
  await page.goto(`${url}/mapa?fonte=almoxa`);
  const step = page.locator('.ligar-janela');
  await step.getByText('O que os agentes podem fazer no Almoxa').waitFor();
  assert.equal(await step.getByRole('switch').count(), 0);
  await photo(page, 'map');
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
  await box.getByRole('heading', { name: 'Mural não pede login' }).waitFor();
  assert.equal(await box.getByRole('switch').isDisabled(), true);
  assert.match(await box.innerText(), /Desligado: o sistema não pede login\./);
  await photo(page, 'open-system');
  await box.getByRole('button', { name: 'Ligar só para mim' }).click();
  await box.getByText('Só você usa este sistema.').waitFor();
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
