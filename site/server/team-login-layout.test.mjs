// The team's login pages in Chrome, on the phone and on the desktop, the way a person goes through them: without a cookie, on the public address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { criarServidor } from './server.mjs';
import { findChrome } from '../../ops/files/files.mjs';
import { SYSTEM, SYSTEM_MCP, SYSTEM_RELEASED, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { createTeamLogin } from '../../ops/connections/team-login.mjs';
import { arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';

const CHROME = findChrome(), SITE = 'https://painel.test', ANA = { channel: 'whatsapp', agent: 'revy', to: '+5551900000001' };

test('from the link to the message, on the phone and on the desktop', { skip: !CHROME, timeout: 90_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'team-screen-')), system = createFakeSystem();
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config/perfis'), { recursive: true }); await mkdir(join(root, 'estado')); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true }, ana: { numero: ANA.to } }));
  await writeFile(join(root, 'config/perfis/ana.json'), JSON.stringify({ nome: 'Bianca Moura' }));
  await writeFile(arquivoIntegracoes(root), JSON.stringify({ hours: { login: 'oauth', nome: 'Almoxa', url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true } }));
  const s = criarServidor({ raiz: root, senha: 'x', env: { PAINEL_DOMINIO: 'painel.test' }, buscarFontes: system.fetch, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, buscar: async () => ({ json: async () => ({}) }),
    canalWhatsapp: { numberOf: async () => '+5551900000009', encerrarSessao() {} } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  const login = createTeamLogin({ root, access: createTeamAccess({ root, fetch: system.fetch }), fetch: system.fetch, domain: 'painel.test' });
  const browser = await chromium.launch({ executablePath: CHROME, headless: true }); t.after(() => browser.close());
  const shots = process.env.TEAM_LOGIN_SHOTS;

  for (const [name, width, height] of [['phone', 390, 844], ['desktop', 1280, 800], ['small', 320, 568]]) {
    const context = await browser.newContext({ viewport: { width, height }, permissions: ['clipboard-read', 'clipboard-write'], ...(name !== 'desktop' && { hasTouch: true, isMobile: true }) }), page = await context.newPage(), problems = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); }); page.on('pageerror', (e) => problems.push(e.message));
    await page.clock.install();
    await context.route(`${SITE}/**`, async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace(SITE, `http://127.0.0.1:${s.address().port}`), maxRedirects: 0 }) }));
    await context.route(`${SYSTEM}/**`, (route) => route.fulfill({ contentType: 'text/html', body: `<a href="${system.approve(route.request().url(), 'ana@co').replaceAll('&', '&amp;')}">authorize</a>` }));
    const fits = async (where) => {
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.fonts.check('16px Manrope'), document.fonts.check('700 30px Sora')]), [true, true, true], `${name} ${where}`);
      if (shots) await page.screenshot({ path: join(shots, `${name}-${where}.png`) });
    };

    const { url } = await login.invite({ person: 'ana', connection: 'hours', chat: ANA, renew: true });
    await page.goto(url);
    await page.getByRole('heading', { name: 'Entre no Almoxa com a sua conta' }).waitFor();
    await fits('link');
    await page.getByRole('button', { name: 'English' }).click();
    await page.getByRole('heading', { name: 'Sign in to Almoxa with your account' }).waitFor();
    assert.equal(await page.getByRole('heading').count(), 1);
    await page.getByRole('button', { name: 'Sign in to Almoxa' }).click();
    await page.getByRole('link', { name: 'authorize' }).click();
    // The choice of language came along.
    await page.getByRole('heading', { name: 'Confirm in the chat to finish' }).waitFor();
    await page.getByRole('button', { name: 'Português' }).click();
    const button = page.getByRole('link', { name: 'Voltar para o WhatsApp' }), text = await page.locator('main:visible code').textContent();
    assert.equal(await button.getAttribute('href'), `https://wa.me/5551900000009?text=${encodeURIComponent(text)}`);
    await page.getByRole('button', { name: 'Copiar', exact: true }).click();
    await page.getByRole('button', { name: 'Copiado' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
    await page.clock.runFor(2500);
    await fits('back');
    await page.clock.runFor(10 * 60_000);
    await page.getByRole('heading', { name: 'O prazo para confirmar acabou' }).waitFor();
    assert.equal(await button.isVisible(), false);
    await fits('late');
    await page.goto(url).catch(() => {});
    await page.getByRole('heading', { name: 'Este link não vale mais' }).waitFor();
    await fits('invalid');
    // Chrome writes every 4xx page in the console by itself.
    assert.deepEqual(problems.filter((p) => !/status of 410/.test(p)), [], name);
    await context.close();
  }
});
