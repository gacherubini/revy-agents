import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { SYSTEM_MCP, SYSTEM_RELEASED, createFakeSystem } from './fixtures/fake-system.mjs';
import { createTeamAccess } from './team-access.mjs';
import { confirmationText, createTeamLogin } from './team-login.mjs';

const MINUTE = 60_000, DOMAIN = 'painel.test';
const PEOPLE = { rui: { dono: true }, ana: { numero: '+5551900000001' }, caio: { telegram: { id: 77 } } };
const ANA = { channel: 'whatsapp', agent: 'revy', to: '+5551900000001' }, CAIO = { channel: 'telegram', agent: 'revy', to: 77 };

function setup(t, { domain = DOMAIN, fake } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'team-login-')), system = createFakeSystem(fake), clock = { now: Date.parse('2026-12-30T12:00:00Z') };
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  mkdirSync(join(root, 'config'));
  const write = (name, value) => writeFileSync(join(root, 'config', name), JSON.stringify(value));
  write('pessoas.json', PEOPLE);
  write('integracoes.json', Object.fromEntries(['hours', 'other'].map((c) => [c, { login: 'oauth', nome: c === 'hours' ? 'Hours' : 'Other', url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true }])));
  const now = () => clock.now, access = createTeamAccess({ root, fetch: system.fetch, now });
  // Another process, or the same one after a restart: nothing is kept in memory.
  const open = () => createTeamLogin({ root, access, fetch: system.fetch, now, domain });
  const login = open();
  const invite = async (person = 'ana', chat = person === 'ana' ? ANA : CAIO, more) => (await login.invite({ person, connection: 'hours', chat, ...more })).url?.split('/').at(-1);
  // From the link to the system's page and back, signing in there as `account`.
  const authorize = async (link, account) => {
    const back = new URL(system.approve((await login.start(link)).redirect, account)).searchParams;
    return login.finish({ state: back.get('state'), code: back.get('code') });
  };
  const textOf = ({ system: name, code }) => confirmationText(name, code);
  return { root, system, clock, access, open, login, invite, authorize, textOf, write };
}

test('opening the link does not spend it; the button does, once, even in two processes together', async (t) => {
  const { login, open, invite } = setup(t), link = await invite();
  for (let i = 0; i < 5; i++) assert.deepEqual(open().peek(link), { person: 'ana', system: 'Hours', host: 'system.test', expires: Date.parse('2026-12-30T12:10:00Z') });
  const both = await Promise.all([login.start(link), open().start(link)]);
  assert.deepEqual(both.map(Boolean).sort(), [false, true]);
  assert.equal(new URL(both.find(Boolean).redirect).searchParams.get('redirect_uri'), 'https://painel.test/team-login/return');
  assert.equal(login.peek(link), null);
  assert.equal(await open().start(link), null);
});

test('used, expired, replaced and altered links are all the same nothing; a restart keeps the live one', async (t) => {
  const { login, open, invite, clock } = setup(t);
  const replaced = await invite(), link = await invite('ana', ANA, { renew: true });
  for (const wrong of [replaced, `${link}x`, link.slice(1), '', undefined]) { assert.equal(login.peek(wrong), null); assert.equal(await login.start(wrong), null); }
  clock.now += 10 * MINUTE - 1;
  assert.ok(open().peek(link));
  clock.now += 1;
  assert.equal(open().peek(link), null);
  assert.equal(await open().start(link), null);
});

test('one live link per person and connection: asking again sends nothing', async (t) => {
  const { login, invite, clock } = setup(t), link = await invite();
  assert.deepEqual(await login.invite({ person: 'ana', connection: 'hours', chat: ANA }), { alive: true });
  assert.ok(await invite('caio'));
  assert.ok(login.peek(link));
  assert.deepEqual(login.pending({ person: 'ana' }), [{ person: 'ana', connection: 'hours', state: 'sent', since: clock.now, expires: clock.now + 10 * MINUTE }]);
  clock.now += 10 * MINUTE;
  assert.deepEqual(login.pending(), []);
  assert.ok(await invite());
});

test('asking again in the middle of a login does not cancel it', async (t) => {
  const { login, system, invite, textOf } = setup(t);
  // On the system's page, or gone from it: another link goes, and whoever is there can still finish.
  const there = new URL(system.approve((await login.start(await invite())).redirect, 'ana@co')).searchParams, second = await invite();
  assert.ok(second);
  const back = await login.finish({ state: there.get('state'), code: there.get('code') });
  assert.equal(back.result, 'confirm');
  // Authorized, only the message is missing: nothing else goes out.
  assert.deepEqual(await login.invite({ person: 'ana', connection: 'hours', chat: ANA }), { alive: true, confirming: true });
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: textOf(back) }), { done: true, system: 'Hours' });
  // Connected: the link that went beside it is over.
  assert.deepEqual([login.peek(second), login.pending(), system.revoked], [null, [], []]);
});

test('the way back only counts in the browser that pressed the button', async (t) => {
  const { login, access, system, invite } = setup(t);
  // The one with the link presses it and sends the system's address to someone else, who signs in there.
  const there = new URL(system.approve((await login.start(await invite(), 'mine')).redirect, 'boss@co')).searchParams, back = { state: there.get('state'), code: there.get('code') };
  assert.deepEqual(await login.finish({ ...back, browser: 'theirs' }), { result: 'other-browser', system: 'Hours' });
  assert.equal(await login.finish({ ...back, browser: 'mine' }), null);
  assert.deepEqual([access.list(), login.pending()], [[], []]);
});

test('no link without an address on the internet, outside the person\'s own chat, or for who does not use the connection', async (t) => {
  const { login, access, root, system, write } = setup(t), ask = (o) => login.invite({ person: 'ana', connection: 'hours', chat: ANA, ...o });
  assert.deepEqual(await createTeamLogin({ root, access, fetch: system.fetch }).invite({ person: 'ana', connection: 'hours', chat: ANA }), { refused: 'no-address' });
  for (const chat of [null, undefined, { ...ANA, to: '12036300000@g.us' }, { ...ANA, to: '+5551900000002' }, { ...CAIO, to: -1001 }, CAIO, { channel: 'email', to: 'x' }]) assert.deepEqual(await ask({ chat }), { refused: 'no-private-chat' }, JSON.stringify(chat));
  for (const who of [{ person: 'rui' }, { person: 'zeca' }, { person: 'constructor' }, { connection: 'nothing' }]) await assert.rejects(ask(who), /team/);
  const link = (await ask()).url.split('/').at(-1);
  write('integracoes.json', { hours: { login: 'oauth', url: SYSTEM_MCP, tools: SYSTEM_RELEASED } });
  assert.equal(login.peek(link), null);
  assert.equal(await login.start(link), null);
});

test('after authorizing the access is good for nothing until the person confirms in their own chat', async (t) => {
  const { login, access, invite, authorize, textOf, clock } = setup(t), back = await authorize(await invite(), 'ana@co');
  assert.deepEqual([back.result, back.system, back.person, back.chat, back.expires], ['confirm', 'Hours', 'ana', { channel: 'whatsapp', agent: 'revy' }, clock.now + 10 * MINUTE]);
  assert.match(back.code, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  assert.throws(() => access.credentials({ person: 'ana', connection: 'hours' }), { code: 'NEEDS_LOGIN' });
  assert.deepEqual(login.pending().map((p) => p.state), ['confirming']);
  for (const text of ['how many hours do I have?', 'Confirmar', 'Confirmar pedido: 2345-6789', undefined]) assert.equal(await login.confirm({ person: 'ana', chat: ANA, text }), null, text);
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: ` ${textOf(back).toLowerCase()}. ` }), { done: true, system: 'Hours' });
  assert.deepEqual(access.list(), [{ person: 'ana', connection: 'hours', state: 'in', since: clock.now, viaToken: false }]);
  assert.deepEqual(login.pending(), []);
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: textOf(back) }), { refused: true });
});

test('two people, each with their own link, end up each in their own account', async (t) => {
  const { login, access, system, invite, authorize, textOf } = setup(t);
  const ana = await authorize(await invite('ana'), 'ana@co'), caio = await authorize(await invite('caio'), 'caio@co');
  assert.equal((await login.confirm({ person: 'caio', chat: CAIO, text: confirmationText('Hours', caio.code, 'en') })).done, true);
  assert.equal((await login.confirm({ person: 'ana', chat: ANA, text: textOf(ana) })).done, true);
  await access.cut({ person: 'ana' });
  assert.deepEqual(system.revoked, ['ana@co']);
  assert.equal(system.registrations.length, 1);
});

for (const [name, account, sender] of [
  ['someone opens another person\'s link and signs in with their own account', 'caio@co', { person: 'caio', chat: CAIO }],
  ['someone sends their own link for another person to sign in', 'boss@co', { person: 'caio', chat: CAIO }],
  ['the right person, but in a group', 'ana@co', { person: 'ana', chat: { ...ANA, to: '12036300000@g.us' } }],
]) test(`refused, nobody is connected and the access is revoked: ${name}`, async (t) => {
  const { login, access, system, invite, authorize, textOf } = setup(t), back = await authorize(await invite(), account);
  assert.deepEqual(await login.confirm({ ...sender, text: textOf(back) }), { refused: true });
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: textOf(back) }), { refused: true });
  assert.deepEqual([access.list(), login.pending(), system.revoked], [[], [], [account]]);
});

test('not authorized, or the system fails: nothing stays', async (t) => {
  const { login, access, system, invite } = setup(t);
  const state = async () => new URL((await login.start(await invite())).redirect).searchParams.get('state');
  assert.deepEqual(await login.finish({ state: await state(), error: 'access_denied' }), { result: 'denied', system: 'Hours' });
  assert.deepEqual(await login.finish({ state: await state(), error: 'server_error' }), { result: 'failed', system: 'Hours' });
  assert.deepEqual(await login.finish({ state: await state() }), { result: 'failed', system: 'Hours' });
  const wrong = await state();
  assert.deepEqual(await login.finish({ state: wrong, code: 'made-up' }), { result: 'failed', system: 'Hours' });
  for (const again of [wrong, 'made-up', '', undefined]) assert.equal(await login.finish({ state: again, code: 'x' }), null);
  const link = await invite();
  system.down = true;
  assert.deepEqual(await login.start(link), { failed: true, system: 'Hours' });
  assert.deepEqual([access.list(), login.pending()], [[], []]);
});

test('each step has its own 10 minutes, and what nobody confirmed is deleted and revoked', async (t) => {
  const { login, access, root, system, clock, invite, authorize, textOf } = setup(t), link = await invite();
  clock.now += 9 * MINUTE;
  const back = new URL(system.approve((await login.start(link)).redirect, 'ana@co')).searchParams;
  clock.now += 9 * MINUTE;
  const done = await login.finish({ state: back.get('state'), code: back.get('code') });
  clock.now += 10 * MINUTE;
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: textOf(done) }), { refused: true });
  await login.sweep();
  assert.deepEqual([system.revoked, access.list(), readFileSync(join(root, 'estado/conexoes/team-logins.json'), 'utf8')], [['ana@co'], [], '[]']);
  const late = new URL(system.approve((await login.start(await invite())).redirect, 'ana@co')).searchParams;
  clock.now += 10 * MINUTE;
  assert.equal(await login.finish({ state: late.get('state'), code: late.get('code') }), null);
  await authorize(await invite(), 'ana@co');
  assert.ok(await invite('ana', ANA, { renew: true })); // the owner sends another without it being confirmed: the one waiting is revoked
  assert.deepEqual(system.revoked, ['ana@co', 'ana@co']);
});

test('cancel ends the link, the login on the way and the confirmation, and a login under way does not come back', async (t) => {
  const { login, access, system, invite, authorize, textOf, write } = setup(t), link = await invite();
  assert.deepEqual(await login.cancel({ person: 'ana' }), { removed: 1, unconfirmed: [] });
  assert.equal(login.peek(link), null);
  const waiting = await authorize(await invite(), 'ana@co');
  await invite('caio');
  assert.deepEqual(await login.cancel({ person: 'ana', connection: 'hours' }), { removed: 1, unconfirmed: [] });
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: textOf(waiting) }), { refused: true });
  assert.deepEqual([system.revoked, login.pending().map((p) => p.person)], [['ana@co'], ['caio']]);
  for (const target of [undefined, {}, { person: undefined }]) await assert.rejects(login.cancel(target), /which/);
  // Cut while the code is being exchanged.
  const back = new URL(system.approve((await login.start(await invite())).redirect, 'late@co')).searchParams;
  system.beforeExchange = async () => { await login.cancel({ person: 'ana' }); };
  assert.equal(await login.finish({ state: back.get('state'), code: back.get('code') }), null);
  assert.deepEqual([system.revoked, access.list()], [['ana@co', 'late@co'], []]);
  // The person left the team without anyone calling cancel.
  system.beforeExchange = async () => {};
  const left = await authorize(await invite(), 'gone@co');
  write('pessoas.json', { rui: { dono: true } });
  assert.deepEqual(await login.confirm({ person: 'ana', chat: ANA, text: textOf(left) }), { refused: true });
  assert.deepEqual([system.revoked.at(-1), access.list()], ['gone@co', []]);
});

test('the file is only for the service and has neither link, state nor code', async (t) => {
  const { root, system, login, invite } = setup(t), file = join(root, 'estado/conexoes/team-logins.json'), link = await invite();
  assert.ok(!readFileSync(file, 'utf8').includes(link));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  const back = new URL(system.approve((await login.start(link)).redirect, 'ana@co')).searchParams;
  assert.ok(!readFileSync(file, 'utf8').includes(back.get('state')));
  const { code } = await login.finish({ state: back.get('state'), code: back.get('code') });
  for (const secret of [code, code.replace('-', '')]) assert.ok(!readFileSync(file, 'utf8').includes(secret));
});

test('of several processes pressing the button together, one goes on', async (t) => {
  const { root, system, invite } = setup(t), url = await system.listen(t), link = await invite('ana', ANA);
  const here = (file) => pathToFileURL(join(import.meta.dirname, file)).href;
  const script = `
    const { createTeamLogin } = await import(${JSON.stringify(here('team-login.mjs'))});
    const login = createTeamLogin({ root: process.env.ROOT, access: {}, domain: ${JSON.stringify(DOMAIN)}, now: () => ${Date.parse('2026-12-30T12:01:00Z')} });
    console.log(Boolean((await login.start(process.env.LINK))?.redirect));`;
  const run = () => promisify(execFile)(process.execPath, ['--import', here('fixtures/system-fetch.mjs'), '--input-type=module', '-e', script], { env: { ...process.env, ROOT: root, LINK: link, FAKE_SYSTEM_URL: url } });
  assert.deepEqual((await Promise.all([run(), run(), run()])).map((r) => r.stdout.trim()).sort(), ['false', 'false', 'true']);
});
