// "Team systems" on a person's sheet, on the real server against a made-up system with a real login: the state of each person, send the link
// again, paste a token, disconnect and remove. And the Mapa, which says who loses the access when the connection goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { SYSTEM, SYSTEM_MCP, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { createTeamLogin } from '../../ops/connections/team-login.mjs';
import { arquivoConexao, arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), OPTIONS = { skip: !CHROME, timeout: 60000 };
let browser;
test.after(async () => { await browser?.close(); });

const integration = (nome, more) => ({ login: 'oauth', nome, url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true, definitions: SYSTEM_TOOLS, ...more });
// Almoxa has a login of its own; Folha was connected with a token, so it has no link; Contas is only the owner's.
const THREE = { almoxa: integration('Almoxa'), folha: integration('Folha'), contas: integration('Contas', { equipe: undefined, definitions: undefined }) };
const PEOPLE = { rui: { dono: true, telegram: { id: 9 } }, ana: { numero: '+5551900000001' }, bia: { numero: '+5551900000002' }, caio: { telegram: { id: 77 } }, davi: {}, eva: { numero: '+5551900000003' } };
const DAY = 86_400_000;

async function open(t, { person = 'ana', systems = THREE, width = 1280, height = 800, domain = 'painel.test', english = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sheet-systems-')), system = createFakeSystem(), out = join(root, 'estado/whatsapp.jsonl');
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config/perfis'), { recursive: true }); await mkdir(join(root, 'estado/conexoes'), { recursive: true }); await writeFile(join(root, '.env'), '');
  await writeFile(join(root, 'config/cliente.json'), JSON.stringify({ modulos: { whatsapp: true, telegramMultipessoa: true } }));
  await writeFile(join(root, 'config/perfis/ana.json'), JSON.stringify({ nome: 'Ana Lima' }));
  await writeFile(arquivoPessoas(root), JSON.stringify(PEOPLE)); await writeFile(arquivoIntegracoes(root), JSON.stringify(systems));
  for (const id of Object.keys(systems)) await writeFile(arquivoConexao(root, id), JSON.stringify({ url: SYSTEM_MCP, ...(id === 'folha' ? { bearer: system.tokenFor('rui@co') } : { access: system.tokenFor('rui@co'), clientId: 'c', revogacao: `${SYSTEM}/revoke` }) }));
  const access = createTeamAccess({ root, fetch: system.fetch }), login = createTeamLogin({ root, access, fetch: system.fetch, domain: 'painel.test' });
  // One person in each state: Ana is in, Bia got the link, Caio's login ran out, Davi has nothing nor a channel, Eva has to confirm.
  if (systems.almoxa) {
    const at = (ms) => createTeamAccess({ root, fetch: system.fetch, now: () => ms }), grant = (who) => ({ url: SYSTEM_MCP, access: system.tokenFor(`${who}@co`), clientId: 'c', revogacao: `${SYSTEM}/revoke` });
    at(Date.now() - 3 * DAY).save({ person: 'ana', connection: 'almoxa', grant: grant('ana') });
    at(Date.now() - 9 * DAY).save({ person: 'caio', connection: 'almoxa', grant: { ...grant('caio'), expira: Date.now() - 2 * DAY } });
    const invite = async (who) => (await login.invite({ person: who, connection: 'almoxa', chat: { channel: 'whatsapp', agent: 'revy', to: PEOPLE[who].numero } })).url.split('/').at(-1);
    await invite('bia');
    const back = new URL(system.approve((await login.start(await invite('eva'))).redirect, 'eva@co')).searchParams;
    await login.finish({ state: back.get('state'), code: back.get('code') });
  }
  const s = criarServidor({ raiz: root, senha: 'x', env: { PAINEL_DOMINIO: domain, OPENCLAW_STATE_DIR: join(root, 'estado'), BRAIN_WHATSAPP_SAIDA: out, BRAIN_TELEGRAM_SAIDA: join(root, 'estado/telegram.jsonl') }, buscarFontes: system.fetch, buscarApps: async () => { throw new Error('no network in the test'); },
    sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscar: async () => ({ json: async () => ({}) }) });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${s.address().port}`;
  const signIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const [name, value] = signIn.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  t.after(async () => { await context.close(); s.closeAllConnections(); await new Promise((ok) => s.close(ok)); });
  await context.addCookies([{ name, value, url }, ...(english ? [{ name: 'painel_idioma', value: 'en', url }] : [])]);
  const page = await context.newPage(); page.problems = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  const go = async (who) => { await page.goto(`${url}/pessoas?pessoa=${who}&aba=acesso`); await page.locator('#permissoes').waitFor(); };
  await go(person);
  return { root, url, page, system, access, login, go, sent: async () => (existsSync(out) ? (await readFile(out, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)) : []) };
}
const photo = async (page, name) => { if (process.env.FOTOS) { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(process.env.FOTOS, `${name}.png`) }); } };
const block = (page) => page.locator('#team-systems'), row = (page, name) => page.locator('.sys-row', { hasText: name });
const states = async (page) => (await page.locator('.sys-state').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
const buttons = async (page, name) => (await row(page, name).locator('.sys-buttons button').allInnerTexts()).map((x) => x.trim());
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const focused = (page, name) => page.waitForFunction((n) => document.activeElement?.closest('.sys-row')?.innerText.includes(n), name);

test('one person in each state, at the top of Access; those systems leave the list of grants, and the owner only sees the state', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page, go } = await open(t, { width, height });
    const expected = {
      ana: [[/^Entrou em \d{1,2} [a-zç]{3}( \d{4})?$/, /^Não entrou$/], ['Desconectar'], ['Colar token']],
      bia: [[/^Não entrou Link mandado às \d\d:\d\d, vale até \d\d:\d\d$/, /^Não entrou$/], ['Mandar link de novo'], ['Colar token']],
      caio: [[/^Precisa entrar de novo O login venceu em \d{1,2} [a-zç]{3}( \d{4})?$/, /^Não entrou$/], ['Desconectar', 'Mandar link de novo'], ['Colar token']],
      davi: [[/^Não entrou$/, /^Não entrou$/], ['Mandar link'], ['Colar token']],
      eva: [[/^Falta confirmar Autorizou às \d\d:\d\d$/, /^Não entrou$/], ['Mandar link de novo'], ['Colar token']],
      rui: [[/^Entrou$/, /^Entrou com token$/], [], []],
    };
    for (const [who, [texts, almoxa, folha]] of Object.entries(expected)) {
      await go(who);
      assert.deepEqual(await page.locator('.sys-name b').allTextContents(), ['Almoxa', 'Folha'], who);
      const seen = await states(page);
      texts.forEach((re, i) => assert.match(seen[i], re, `${who} ${i}`));
      assert.deepEqual([await buttons(page, 'Almoxa'), await buttons(page, 'Folha')], [almoxa, folha], who);
      assert.ok(await fits(page), `${who} at ${width}: no sideways scroll`);
      await photo(page, `sheet-${who}-${width}`);
    }
    await go('ana');
    assert.deepEqual(await page.locator('#apps .app-nome').allTextContents(), ['Contas']);
    assert.equal(await block(page).getByRole('link', { name: 'Abrir Conexões' }).getAttribute('href'), '/conexoes');
    const box = async (s) => page.locator(s).boundingBox(), [top, permissions] = [await box('#team-systems'), await box('#permissoes')];
    assert.ok(top.y + top.height <= permissions.y && top.width >= permissions.width, 'above the two cards, at full width');
    assert.ok(await page.evaluate(() => document.fonts.check('15px Manrope')));
    for (const b of await page.locator('.sys-buttons button').all()) assert.ok((await b.boundingBox()).height >= 44);
    assert.deepEqual(page.problems, []);
  }
});

test('with no system the team uses there is no block', OPTIONS, async (t) => {
  const { page, go } = await open(t, { systems: { contas: THREE.contas } });
  for (const who of ['ana', 'rui']) { await go(who); assert.equal(await block(page).isVisible(), false); }
  assert.deepEqual(page.problems, []);
});

test('send the link again: it goes to the chat, the notice says the channel and the old link dies; without a channel the button says why', OPTIONS, async (t) => {
  const { page, go, sent, login } = await open(t, { person: 'bia' }), [before] = login.pending({ person: 'bia' });
  await page.getByRole('button', { name: 'Mandar link de novo para Bia entrar no Almoxa' }).click();
  await page.locator('.toast', { hasText: 'Link mandado para Bia pelo WhatsApp.' }).waitFor();
  assert.deepEqual([(await sent()).length, login.pending({ person: 'bia' }).length, login.pending({ person: 'bia' })[0].since > before.since], [1, 1, true]);
  assert.doesNotMatch(await page.content(), /team-login\/[\w-]{20}/);
  await focused(page, 'Almoxa');
  await go('davi');
  const off = page.getByRole('button', { name: 'Mandar link para Davi entrar no Almoxa' });
  assert.equal(await off.isDisabled(), true);
  assert.equal(await page.locator(`#${await off.getAttribute('aria-describedby')}`).innerText(), 'O link não tem para onde ir: Davi ainda não fala com a Revy pelo WhatsApp nem pelo Telegram. Ligue um dos dois em Permissões.');
  await photo(page, 'no-channel');
  assert.deepEqual(page.problems, []);
});

test('without an address on the internet: the token field, refused and accepted, and empty after a reload', OPTIONS, async (t) => {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const { page, system, access } = await open(t, { person: 'davi', domain: '', width, height }), token = system.tokenFor('davi@co');
    assert.equal(await page.locator('#team-systems-reason').innerText(), 'O painel não tem endereço na internet, então o link não sai. Cole aqui o token de cada sistema, ou veja como dar um endereço ao painel.');
    assert.deepEqual(await buttons(page, 'Almoxa'), ['Mandar link', 'Colar token']);
    assert.equal(await row(page, 'Almoxa').getByText('Mandar link').isDisabled(), true);
    const paste = page.getByRole('button', { name: 'Colar token de Davi no Almoxa' }), field = page.getByLabel('Token de Davi no Almoxa', { exact: true });
    await paste.click(); await field.press('Escape');
    assert.equal(await field.count(), 0);
    await focused(page, 'Almoxa');
    await paste.click();
    assert.equal(await field.evaluate((f) => f === document.activeElement && f.type === 'password'), true);
    await photo(page, `token-${width}`);
    await field.press('Enter');
    await row(page, 'Almoxa').getByRole('alert').getByText('Cole o token antes de salvar.').waitFor();
    await field.fill('made-up-token-1'); await field.press('Enter');
    await row(page, 'Almoxa').getByRole('alert').getByText('O Almoxa recusou este token.').waitFor();
    assert.deepEqual([await field.inputValue(), await field.getAttribute('aria-invalid'), access.list({ person: 'davi' })], ['made-up-token-1', 'true', []]);
    assert.ok(await fits(page));
    await field.fill(token); await page.getByRole('button', { name: 'Salvar token' }).click();
    await page.locator('.toast', { hasText: 'Davi já pode usar o Almoxa.' }).waitFor();
    assert.match((await states(page))[0], /^Entrou com token em /);
    await page.reload(); await page.locator('.sys-row').first().waitFor();
    assert.deepEqual([await page.locator('.sys-token').count(), (await page.content()).includes(token)], [0, false]);
    await page.getByRole('button', { name: 'Colar token de Davi no Folha' }).click();
    assert.equal(await page.getByLabel('Token de Davi no Folha', { exact: true }).inputValue(), '');
    assert.deepEqual(page.problems, []);
  }
});

test('disconnect asks first, and says when the system did not confirm; what was changed on the sheet stays', OPTIONS, async (t) => {
  const { page, access, system } = await open(t), off = page.getByRole('button', { name: 'Desconectar Ana do Almoxa' }), ask = page.locator('#disconnect-window');
  await page.locator('#chave-agir').click();
  await off.click();
  assert.match(await ask.innerText(), /Desconectar Ana do Almoxa\?[\s\S]*Ana deixa de usar o Almoxa agora\.[\s\S]*O Revy também pede ao Almoxa para cortar o acesso\./);
  assert.equal(await ask.getByRole('button', { name: 'Cancelar' }).evaluate((b) => b === document.activeElement), true);
  await photo(page, 'disconnect');
  await page.keyboard.press('Escape');
  assert.equal(access.list({ person: 'ana' }).length, 1);
  system.down = true;
  await off.click(); await ask.getByRole('button', { name: 'Desconectar' }).click();
  const note = row(page, 'Almoxa').getByRole('status');
  await note.getByText('O acesso foi apagado aqui, mas o Almoxa não confirmou o corte. Confira lá se ele saiu.').waitFor();
  assert.deepEqual([access.list({ person: 'ana' }), (await states(page))[0]], [[], 'Não entrou']);
  assert.equal(await page.locator('#barra').isVisible(), true, 'the draft of the sheet is still there');
  await photo(page, 'not-confirmed');
  await note.getByRole('button', { name: 'Já conferi' }).click();
  assert.equal(await note.count(), 0);
  await focused(page, 'Almoxa');
  assert.deepEqual(page.problems, []);
});

test('removing the person says which accesses go, and what the system did not confirm stays on screen', OPTIONS, async (t) => {
  const { page, access, system, go } = await open(t, { person: 'davi' });
  await page.locator('#remove-open').click();
  assert.equal(await page.locator('#remove-systems').isVisible(), false);
  await page.locator('#remove-cancel').click();
  await go('ana'); system.down = true;
  await page.locator('#remove-open').click();
  assert.equal(await page.locator('#remove-systems').innerText(), 'O Revy apaga os acessos de Ana Lima (Almoxa) e pede a cada sistema para cortar também.');
  await photo(page, 'remove');
  await page.locator('#remove-window').getByRole('button', { name: 'Remover' }).click();
  await page.locator('#erro').getByText('nem todo sistema confirmou o corte: Almoxa.').waitFor();
  assert.deepEqual(access.list({ person: 'ana' }), []);
  assert.deepEqual(page.problems, []);
});

test('removing the connection from the Mapa says who loses the access, and takes everyone out', OPTIONS, async (t) => {
  const { page, url, access, system } = await open(t);
  access.save({ person: 'davi', connection: 'almoxa', grant: { url: SYSTEM_MCP, access: system.tokenFor('davi@co'), clientId: 'c', revogacao: `${SYSTEM}/revoke` } });
  await page.goto(`${url}/mapa`);
  await page.locator('#nos-do-mapa button[data-k="fonte:almoxa"]').evaluate((b) => b.click());
  const sheet = page.locator('#ficha');
  await sheet.getByRole('button', { name: 'Desconectar Almoxa' }).click();
  assert.match(await sheet.locator('.remover-in').innerText(), /2 pessoas perdem o acesso: Ana Lima e Davi\./);
  await photo(page, 'map-remove');
  await sheet.getByRole('button', { name: 'Desconectar', exact: true }).click();
  await page.locator('.toast', { hasText: 'Removida.' }).waitFor();
  assert.deepEqual([access.list({ connection: 'almoxa' }), system.revoked.includes('davi@co')], [[], true]);
  assert.deepEqual(page.problems, []);
});

test('English: the same block, without Portuguese left', OPTIONS, async (t) => {
  const { page, go } = await open(t, { person: 'caio', english: true });
  assert.match(await block(page).innerText(), /Team systems[\s\S]*Has to sign in again[\s\S]*The sign-in ran out on [\s\S]*Send the link again[\s\S]*Paste token/);
  await page.getByRole('button', { name: 'Paste token of Caio for Folha' }).click();
  for (const who of ['caio', 'eva', 'davi', 'ana']) { if (who !== 'caio') await go(who); assert.doesNotMatch(await block(page).innerText(), /[ãçõ]|entrou|acesso|mandar|sistema/i); }
  await page.getByRole('button', { name: 'Disconnect Ana from Almoxa' }).click();
  assert.doesNotMatch(await page.locator('#disconnect-window').innerText(), /[ãçõ]|entrar|acesso/i);
  assert.deepEqual(page.problems, []);
});

test('connect by address from a person\'s sheet without an address on the internet: the window says no link will go', OPTIONS, async (t) => {
  const { page } = await open(t, { domain: '' });
  await page.route('**/api/fontes/buscar', (r) => r.fulfill({ json: { achado: false } }));
  await page.evaluate(() => document.querySelector('#ligar-app').procurar('almoxarifado'));
  await page.locator('#ligar-app').getByRole('button', { name: 'Ligar pelo endereço' }).click();
  await page.locator('#ligar-app').getByRole('switch').click();
  await page.locator('#ligar-app').getByText('O painel não tem endereço na internet, então o link de entrada não sai.').waitFor();
  await page.locator('#ligar-app').getByRole('button', { name: 'Ver o que fazer' }).click();
  await page.getByRole('dialog', { name: 'Como funciona o login da equipe' }).getByText('Dar um endereço ao painel.').waitFor();
  assert.deepEqual(page.problems, []);
});
