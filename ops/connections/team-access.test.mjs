import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { SYSTEM_MCP, SYSTEM_RELEASED, createFakeSystem } from './fixtures/fake-system.mjs';
import { clienteMcp, criarLeituras } from './mcp-connection.mjs';
import { iniciarLogin, trocarCodigo } from './mcp-login.mjs';
import { createTeamAccess } from './team-access.mjs';

const RETURN = 'https://painel.test/team-login/return';
const here = (file) => pathToFileURL(join(import.meta.dirname, file)).href;

function workspace(t, connections = ['hours']) {
  const root = mkdtempSync(join(tmpdir(), 'team-access-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config', 'integracoes.json'), JSON.stringify(Object.fromEntries(connections.map((c) => [c, { login: 'oauth', nome: 'Hours', url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true }]))));
  return root;
}
async function signIn(system, account) {
  const { url, pendente } = await iniciarLogin({ url: SYSTEM_MCP, redirect: RETURN, buscar: system.fetch });
  return trocarCodigo({ pendente, code: new URL(system.approve(url, account)).searchParams.get('code'), buscar: system.fetch });
}
const call = async (access, person, tool = 'list_hours', connection = 'hours') =>
  (await criarLeituras({ tools: SYSTEM_RELEASED, rpc: clienteMcp({ url: SYSTEM_MCP, ...access.credentials({ person, connection }) }) }).executar(tool, {})).content[0].text;
const NEEDS_LOGIN = { code: 'NEEDS_LOGIN' };

test('each person uses only their own access, and without one nothing reaches the system', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  access.save({ person: 'ana', connection: 'hours', grant: await signIn(system, 'ana@co') });
  access.save({ person: 'ana-b', connection: 'hours', grant: await signIn(system, 'anab@co') });
  assert.equal(await call(access, 'ana'), 'list_hours of ana@co');
  assert.equal(await call(access, 'ana-b', 'acao_add_hours'), 'add_hours of anab@co');
  const before = system.calls.length;
  await assert.rejects(call(access, 'caio'), NEEDS_LOGIN);
  await assert.rejects(call(access, undefined), /person/);
  await assert.rejects(call(access, '../ana'), /person/);
  assert.equal(system.calls.length, before);
});

test('the list says who is in and since when, never the access', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch, now: () => 5000 });
  access.save({ person: 'ana', connection: 'hours', grant: await signIn(system, 'ana@co') });
  access.save({ person: 'bia', connection: 'hours', grant: { url: SYSTEM_MCP, bearer: system.tokenFor('bia@co') } });
  assert.deepEqual(access.list(), [{ person: 'ana', connection: 'hours', state: 'in', since: 5000, viaToken: false }, { person: 'bia', connection: 'hours', state: 'in', since: 5000, viaToken: true }]);
  assert.equal(await call(access, 'bia'), 'list_hours of bia@co');
  assert.deepEqual(access.list({ person: 'caio' }), []);
  if (process.platform === 'win32') return;
  const files = readdirSync(join(root, 'estado'), { recursive: true, withFileTypes: true });
  for (const f of files) if (f.isFile()) assert.equal(statSync(join(f.parentPath, f.name)).mode & 0o077, 0, f.name);
});

test('two processes with an expired access make one renewal', async (t) => {
  const root = workspace(t), system = createFakeSystem(), url = await system.listen(t);
  createTeamAccess({ root }).save({ person: 'ana', connection: 'hours', grant: { ...await signIn(system, 'ana@co'), expira: 1 } });
  system.beforeRenewal = () => new Promise((ok) => setTimeout(ok, 300));
  const script = `
    const { createTeamAccess } = await import(${JSON.stringify(here('team-access.mjs'))});
    const { clienteMcp } = await import(${JSON.stringify(here('mcp-connection.mjs'))});
    const rpc = clienteMcp({ url: ${JSON.stringify(SYSTEM_MCP)}, ...createTeamAccess({ root: process.env.ROOT }).credentials({ person: 'ana', connection: 'hours' }) });
    console.log((await rpc('tools/call', { name: 'list_hours', arguments: {} })).content[0].text);`;
  const run = () => promisify(execFile)(process.execPath, ['--import', here('fixtures/system-fetch.mjs'), '--input-type=module', '-e', script], { env: { ...process.env, ROOT: root, FAKE_SYSTEM_URL: url } });
  const out = await Promise.all([run(), run()]);
  assert.deepEqual(out.map((o) => o.stdout.trim()), ['list_hours of ana@co', 'list_hours of ana@co']);
  assert.equal(system.renewals, 1);
});

test('a renewal left behind by a process that died does not hold the access forever', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch, lockMs: 50 });
  access.save({ person: 'ana', connection: 'hours', grant: { ...await signIn(system, 'ana@co'), expira: 1 } });
  system.beforeRenewal = () => new Promise(() => {}); // never answers, like a process killed in the middle
  void call(access, 'ana').catch(() => {});
  while (!system.renewals) await new Promise((ok) => setTimeout(ok, 5));
  system.beforeRenewal = async () => {};
  assert.equal(await call(access, 'ana'), 'list_hours of ana@co');
});

test('a renewal under way does not bring back an access that was cut', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  access.save({ person: 'ana', connection: 'hours', grant: { ...await signIn(system, 'ana@co'), expira: 1 } });
  let cut;
  system.beforeRenewal = async () => { system.beforeRenewal = async () => {}; cut = await access.cut({ person: 'ana' }); };
  await assert.rejects(call(access, 'ana'), NEEDS_LOGIN);
  assert.equal(cut.removed, 1);
  assert.deepEqual(access.list(), []);
  assert.deepEqual(system.calls, []);
});

test('a renewal that ends after the person signed in again keeps the new access', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  access.save({ person: 'ana', connection: 'hours', grant: { ...await signIn(system, 'old@co'), expira: 1 } });
  const fresh = await signIn(system, 'new@co');
  system.beforeRenewal = async () => { access.save({ person: 'ana', connection: 'hours', grant: fresh }); };
  await assert.rejects(call(access, 'ana'), NEEDS_LOGIN);
  assert.equal(await call(access, 'ana'), 'list_hours of new@co');
});

test('refused renewal: the person has to sign in again; a system that is down changes nothing', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  access.save({ person: 'ana', connection: 'hours', grant: { ...await signIn(system, 'ana@co'), expira: 1 } });
  system.down = true;
  await assert.rejects(call(access, 'ana'), (e) => e.code !== 'NEEDS_LOGIN');
  assert.equal(access.list()[0].state, 'in');
  Object.assign(system, { down: false, refuseRenewal: true });
  await assert.rejects(call(access, 'ana'), NEEDS_LOGIN);
  assert.equal(access.list()[0].state, 'expired');
  await assert.rejects(call(access, 'ana'), NEEDS_LOGIN);
  assert.equal(system.renewals, 1);
});

test('the system stops taking the access: renews once, and a pasted token has to be given again', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  access.save({ person: 'ana', connection: 'hours', grant: { ...await signIn(system, 'ana@co'), access: 'no-longer-good' } });
  assert.equal(await call(access, 'ana'), 'list_hours of ana@co');
  assert.equal(system.renewals, 1);
  access.save({ person: 'bia', connection: 'hours', grant: { url: SYSTEM_MCP, bearer: 'no-longer-good' } });
  await assert.rejects(call(access, 'bia'), NEEDS_LOGIN);
  assert.equal(access.list({ person: 'bia' })[0].state, 'expired');
});

test('what was opened with one login does not serve the next one', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  access.save({ person: 'ana', connection: 'hours', grant: await signIn(system, 'old@co') });
  const open = access.credentials({ person: 'ana', connection: 'hours' });
  access.save({ person: 'ana', connection: 'hours', grant: await signIn(system, 'new@co') });
  await assert.rejects(open.cabecalho(), NEEDS_LOGIN);
  assert.equal(await call(access, 'ana'), 'list_hours of new@co');
});

test('cut deletes at once, revokes in the system and says what it did not confirm', async (t) => {
  const root = workspace(t, ['hours', 'other']), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch });
  for (const [person, connection] of [['ana', 'hours'], ['ana', 'other'], ['bia', 'hours']]) access.save({ person, connection, grant: await signIn(system, `${person}@co`) });
  const open = access.credentials({ person: 'ana', connection: 'hours' });
  assert.deepEqual(await access.cut({ person: 'ana' }), { removed: 2, unconfirmed: [] });
  assert.deepEqual(system.revoked, ['ana@co', 'ana@co']);
  await assert.rejects(open.cabecalho(), NEEDS_LOGIN);
  assert.equal(await call(access, 'bia'), 'list_hours of bia@co');
  system.down = true;
  assert.deepEqual(await access.cut({ connection: 'hours' }), { removed: 1, unconfirmed: [{ person: 'bia', connection: 'hours' }] });
  assert.deepEqual(access.list(), []);
  assert.deepEqual(await access.cut({ person: 'ana' }), { removed: 0, unconfirmed: [] });
  // A caller that lost the name never cuts everyone.
  for (const wrong of [undefined, {}, { person: undefined }, { person: undefined, connection: 'hours' }]) await assert.rejects(access.cut(wrong), /person/);
});

test('an access only goes to the address it was given for, and only while the team uses the connection', async (t) => {
  const root = workspace(t), system = createFakeSystem(), access = createTeamAccess({ root, fetch: system.fetch }), file = join(root, 'config', 'integracoes.json');
  access.save({ person: 'ana', connection: 'hours', grant: await signIn(system, 'ana@co') });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  for (const change of [{ url: 'https://elsewhere.test/mcp' }, { equipe: false }, { ativa: false }]) {
    writeFileSync(file, JSON.stringify({ hours: { ...saved.hours, ...change } }));
    assert.throws(() => access.credentials({ person: 'ana', connection: 'hours' }), NEEDS_LOGIN, JSON.stringify(change));
  }
  writeFileSync(file, JSON.stringify(saved));
  assert.equal(await call(access, 'ana'), 'list_hours of ana@co');
});
