// The pages a person on the team opens to sign in to a system with their own account: no dashboard session anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarServidor } from './server.mjs';
import { criarCanalWhatsapp } from './whatsapp-channel.mjs';
import { SYSTEM_MCP, SYSTEM_RELEASED, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { createTeamLogin } from '../../ops/connections/team-login.mjs';
import { arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';

const ANA = { channel: 'whatsapp', agent: 'revy', to: '+5551900000001' }, CAIO = { channel: 'telegram', agent: 'revy', to: 77 };

async function start(t, { env, ...options } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'team-pages-')), system = createFakeSystem(), clock = { now: Date.parse('2026-12-30T12:00:00Z') };
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'estado')); await writeFile(join(root, '.env'), '');
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true }, ana: { numero: ANA.to }, caio: { telegram: { id: 77 } } }));
  await mkdir(join(root, 'config/perfis')); await writeFile(join(root, 'config/perfis/ana.json'), JSON.stringify({ nome: 'Ana <Lima>' }));
  await writeFile(arquivoIntegracoes(root), JSON.stringify({ hours: { login: 'oauth', nome: 'Hours & Co', url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true } }));
  const now = () => clock.now;
  const open = async () => {
    const s = criarServidor({ raiz: root, senha: 'x', agora: now, env: { PAINEL_DOMINIO: 'painel.test', ...env }, buscarFontes: system.fetch, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, buscar: async () => ({ json: async () => ({}) }),
      telegram: { estado: async () => ({ bot: 'team_test_bot' }), esquecer() {} }, canalWhatsapp: { numberOf: async () => '+5551900000009', encerrarSessao() {} }, ...options });
    await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
    const close = () => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); };
    t.after(close);
    return { url: `http://127.0.0.1:${s.address().port}`, close };
  };
  // The gateway, which invites, is another process.
  const access = createTeamAccess({ root, fetch: system.fetch, now }), login = createTeamLogin({ root, access, fetch: system.fetch, now, domain: 'painel.test' });
  const invite = async (person = 'ana', chat = ANA, more) => new URL((await login.invite({ person, connection: 'hours', chat, ...more })).url).pathname;
  return { root, system, clock, access, login, invite, open, ...await open() };
}
const read = async (r) => { const text = await r.text(); return { status: r.status, text, headers: r.headers }; };
const goingTo = (text) => /http-equiv="refresh" content="0;url=([^"]+)"/.exec(text)?.[1].replaceAll('&amp;', '&');
// `cookie` is what keeps a browser the same one between the button and the way back.
const press = async (url, path, cookie = '') => {
  const r = await fetch(url + path, { method: 'POST', redirect: 'manual', headers: { cookie } }).then(read);
  return { ...r, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const comeBack = (url, address, cookie = '') => fetch(url + new URL(address).pathname + new URL(address).search, { redirect: 'manual', headers: { cookie } }).then(read);

test('the link page says whose it is and opens as many times as needed; the button spends it', async (t) => {
  const { url, invite, system } = await start(t), path = await invite();
  for (const agent of ['WhatsApp/2.24', 'TelegramBot (like TwitterBot)', 'Mozilla/5.0', 'Mozilla/5.0', 'Mozilla/5.0']) {
    const page = await read(await fetch(url + path, { headers: { 'user-agent': agent } }));
    assert.equal(page.status, 200);
    for (const text of ['Entre no Hours &amp; Co com a sua conta', 'Ana &lt;Lima&gt;', '<b>system.test</b>', 'O link vale até 09:10', 'Sign in to Hours &amp; Co with your account', 'until 09:10 AM']) assert.ok(page.text.includes(text), text);
    assert.deepEqual([page.headers.get('cache-control'), page.headers.get('referrer-policy'), page.headers.get('set-cookie')], ['no-store', 'no-referrer', null]);
  }
  assert.equal((await fetch(url + path, { method: 'HEAD' })).status, 200);
  const going = await press(url, path), there = new URL(goingTo(going.text));
  assert.deepEqual([going.status, there.origin, there.searchParams.get('redirect_uri')], [200, 'https://system.test', 'https://painel.test/team-login/return']);
  assert.equal((await press(url, path)).status, 410);
  assert.equal(system.registrations.length, 1);
});

test('used, expired, replaced and altered: the same page, with no person and no system, also after a restart', async (t) => {
  const { url, close, open, invite, clock } = await start(t);
  const replaced = await invite(), used = await invite('ana', ANA, { renew: true });
  await press(url, used);
  const expired = await invite('caio', CAIO);
  clock.now += 10 * 60_000;
  const live = await invite();
  await close();
  const again = await open(), pages = [];
  for (const path of [used, expired, replaced, `${live}x`, '/team-login/a/b', '/team-login/%E0%A4%A']) for (const method of ['GET', 'POST']) pages.push(await read(await fetch(again.url + path, { method })));
  assert.deepEqual([...new Set(pages.map((p) => `${p.status}${p.text}`))].length, 1);
  assert.equal(pages[0].status, 410);
  assert.match(pages[0].text, /Este link não vale mais/);
  assert.doesNotMatch(pages[0].text, /Ana|Caio|Hours/i);
  assert.equal((await fetch(again.url + live)).status, 200);
});

test('the whole login without a session: back to the right chat, with the message written, and nothing works before it is sent', async (t) => {
  const { url, invite, system, access, login } = await start(t);
  for (const [person, chat, address, name] of [['ana', ANA, 'https://wa.me/5551900000009?text=', 'WhatsApp'], ['caio', CAIO, 'https://t.me/team_test_bot?text=', 'Telegram']]) {
    const going = await press(url, await invite(person, chat)), back = system.approve(goingTo(going.text), `${person}@co`);
    assert.equal((await fetch(url + new URL(back).pathname + new URL(back).search, { method: 'HEAD' })).status, 405);
    const page = await comeBack(url, back, going.cookie), message = /<code>(Confirmar [^<]+)<\/code>/.exec(page.text)[1].replace('&amp;', '&');
    assert.equal(page.status, 200);
    assert.match(message, /^Confirmar Hours & Co: \w{4}-\w{4}$/);
    assert.ok(page.text.includes(`href="${address}${encodeURIComponent(message)}"`), page.text);
    assert.ok(page.text.includes(`Voltar para o ${name}`) && page.text.includes(`Back to ${name}`) && page.text.includes('Vale até 09:10'));
    assert.throws(() => access.credentials({ person, connection: 'hours' }), { code: 'NEEDS_LOGIN' });
    assert.equal((await comeBack(url, back, going.cookie)).status, 410);
    assert.equal((await login.confirm({ person, chat, text: message })).done, true);
  }
  assert.deepEqual(access.list().map((a) => [a.person, a.state]), [['ana', 'in'], ['caio', 'in']]);
});

test('the way back only opens in the browser that pressed the button, and says whose chat it connects', async (t) => {
  const { url, invite, system, access, login } = await start(t), going = await press(url, await invite());
  assert.match(going.headers.get('set-cookie'), /^revy_team_login=[\w-]{43}; Path=\/team-login\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
  // Someone else got the system's address and signed in there: no message to send.
  const other = await comeBack(url, system.approve(goingTo(going.text), 'boss@co'), 'revy_team_login=another');
  assert.equal(other.status, 200);
  for (const text of ['Este login começou em outro navegador', 'This sign-in started in another browser']) assert.ok(other.text.includes(text), text);
  assert.doesNotMatch(other.text, /<code>/);
  assert.deepEqual([access.list(), login.pending()], [[], []]);
  const mine = await press(url, await invite()), page = await comeBack(url, system.approve(goingTo(mine.text), 'ana@co'), mine.cookie);
  assert.ok(page.text.includes('A conta vai ser ligada na conversa de <strong>Ana &lt;Lima&gt;</strong>. Não mande esta mensagem para mais ninguém.'), page.text);
  // The same browser keeps its secret, so two logins side by side both come back.
  assert.equal((await press(url, await invite('caio', CAIO), mine.cookie)).cookie, mine.cookie);
});

test('without knowing the number or the bot, the page still gives the message to copy', async (t) => {
  const { url, invite, system } = await start(t, { canalWhatsapp: { numberOf: async () => { throw new Error('off'); }, encerrarSessao() {} } });
  const going = await press(url, await invite()), page = await comeBack(url, system.approve(goingTo(going.text), 'ana@co'), going.cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, /<code>Confirmar Hours &amp; Co: /);
  assert.doesNotMatch(page.text, /wa\.me|Voltar para o/);
});

test('not authorized and a system that fails say what to do, and leave nothing', async (t) => {
  const { url, invite, system, access, login } = await start(t);
  const back = async (query) => {
    const going = await press(url, await invite());
    return (await comeBack(url, `https://x/team-login/return?${query}&state=${new URL(goingTo(going.text)).searchParams.get('state')}`, going.cookie)).text;
  };
  assert.match(await back('error=access_denied'), /Você não autorizou o acesso/);
  assert.match(await back('code=made-up'), /O Hours &amp; Co não concluiu o login/);
  const path = await invite();
  system.down = true;
  assert.match((await press(url, path)).text, /não concluiu o login/);
  assert.deepEqual([access.list(), login.pending()], [[], []]);
});

test('what nobody confirmed in time is deleted and revoked without anyone asking', async (t) => {
  const { url, invite, system, login, clock } = await start(t, { periodoVarredura: 20 });
  const going = await press(url, await invite());
  await comeBack(url, system.approve(goingTo(going.text), 'ana@co'), going.cookie);
  assert.equal(login.pending().length, 1);
  clock.now += 10 * 60_000;
  for (let i = 0; !system.revoked.length && i < 200; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.deepEqual(system.revoked, ['ana@co']);
});

test('nothing else opens: the rest asks for the session, and one return does not take the other\'s login', async (t) => {
  const { url, invite, system } = await start(t), path = await invite();
  const signIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const cookie = signIn.headers.get('set-cookie').split(';')[0], { csrf } = await (await fetch(`${url}/api/agente`, { headers: { cookie } })).json();
  const owner = await (await fetch(`${url}/api/fontes/entrar`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify({ id: 'mine', nome: 'Mine', url: SYSTEM_MCP }) })).json();
  const ownerBack = new URL(system.approve(owner.url, 'rui@co')).search, teamBack = new URL(system.approve(goingTo((await press(url, path)).text), 'ana@co')).search;
  assert.equal((await fetch(`${url}/team-login/return${ownerBack}`)).status, 410);
  assert.equal((await fetch(`${url}/team-login/return?code=x&state=made-up`)).status, 410);
  assert.equal((await fetch(`${url}/api/fontes/retorno${ownerBack}`, { redirect: 'manual' })).status, 401);
  assert.equal((await fetch(`${url}/api/fontes/retorno${teamBack}`, { redirect: 'manual', headers: { cookie } })).headers.get('location'), '/mapa?fonte_erro=1');
  for (const other of ['/team-login', '/team-login/../pessoas', '/team-login/..%2fpessoas', '/pessoas']) {
    const r = await fetch(url + other, { redirect: 'manual' });
    assert.ok(r.status === 410 || (r.status === 302 && r.headers.get('location') === '/entrar'), `${other} ${r.status}`);
  }
  assert.equal((await fetch(`${url}/api/pessoas`)).status, 401);
  assert.equal((await fetch(url + path, { method: 'DELETE' })).status, 405);
});

test('everything the pages load is under the same path, and opens without a session', async (t) => {
  const { url, invite } = await start(t), page = await (await fetch(url + await invite())).text(), asked = new Set();
  const follow = async (address) => {
    if (asked.has(address)) return;
    asked.add(address);
    assert.ok(address.startsWith('/team-login/static/'), address);
    const r = await fetch(url + address, { redirect: 'manual' });
    assert.equal(r.status, 200, address);
    if (/css|javascript/.test(r.headers.get('content-type'))) for (const [, other] of (await r.text()).matchAll(/url\(([^)]+)\)/g)) await follow(other);
  };
  for (const [, address] of page.matchAll(/(?:src|href)="([^"]+)"/g)) await follow(address);
  assert.ok(asked.size >= 6, [...asked].join());
  assert.equal((await fetch(`${url}/team-login/static/server.mjs`)).status, 404);
});

test('the page comes in the language of the browser, then the person\'s, then the installation\'s', async (t) => {
  const { url, invite, root } = await start(t), path = await invite();
  const lang = async (cookie = '') => /<html lang="([^"]+)"/.exec(await (await fetch(url + path, { headers: { cookie } })).text())[1];
  assert.equal(await lang(), 'pt-BR');
  await writeFile(join(root, 'config', 'cliente.json'), JSON.stringify({ idioma: 'en' }));
  assert.equal(await lang(), 'en-US');
  await writeFile(join(root, 'config/perfis/ana.json'), JSON.stringify({ idioma: 'pt' }));
  assert.equal(await lang(), 'pt-BR');
  assert.equal(await lang('painel_idioma=en'), 'en-US');
});

test('the number of each WhatsApp account: Revy\'s from the channel, an agent\'s from what was noted when it connected', async (t) => {
  const { root } = await start(t);
  const channel = (chamar) => criarCanalWhatsapp({ raiz: root, chamar, comando: async () => { throw new Error('too slow for a page'); } });
  const status = async () => ({ channels: { whatsapp: { connected: true, self: { e164: '+5551900000009' } } } }), off = async () => { throw new Error('off'); };
  await writeFile(join(root, 'estado/numeros-dos-chips.json'), JSON.stringify({ default: '+5551900000007', 'agente-sol': '+5551900000008' }));
  assert.equal(await channel(status).numberOf('default'), '+5551900000009');
  assert.equal(await channel(off).numberOf('default'), '+5551900000007');
  assert.equal(await channel(off).numberOf('agente-sol'), '+5551900000008');
  assert.equal(await channel(off).numberOf('agente-lua'), null);
});
