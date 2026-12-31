// The team's tool server as a process, against a made-up system with a real login.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { SYSTEM_MCP, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem } from './fixtures/fake-system.mjs';
import { dicaDaTool } from '../approval/hints.mjs';
import { teamServer } from '../agent/openclaw-names.mjs';
import { gravarConexao, iniciarLogin, trocarCodigo } from './mcp-login.mjs';
import { createTeamAccess } from './team-access.mjs';

async function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'team-mcp-')), system = createFakeSystem(), url = await system.listen(t), secrets = [];
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config', 'pessoas.json'), JSON.stringify({ gustavo: { dono: true }, ana: {}, bia: {} }));
  writeFileSync(join(root, 'config', 'integracoes.json'), JSON.stringify({ hours: { login: 'oauth', nome: 'Hours', url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true, definitions: SYSTEM_TOOLS } }));
  const signIn = async (account) => {
    const { url: page, pendente } = await iniciarLogin({ raiz: root, nome: 'hours', url: SYSTEM_MCP, redirect: 'https://painel.test/r', buscar: system.fetch });
    const grant = await trocarCodigo({ pendente, code: new URL(system.approve(page, account)).searchParams.get('code'), buscar: system.fetch });
    secrets.push(grant.access, grant.refresh);
    return grant;
  };
  const start = (script, env) => {
    const child = spawn(process.execPath, ['--import', pathToFileURL(join(import.meta.dirname, 'fixtures/system-fetch.mjs')).href, join(import.meta.dirname, script)], { env: { ...process.env, BRAIN_RAIZ: root, CONEXAO: 'hours', BRAIN_PESSOA: '', FAKE_SYSTEM_URL: url, ...env } });
    t.after(() => child.kill());
    let said = '', id = 0;
    const waiting = new Map();
    child.stderr.on('data', (d) => { said += d; });
    createInterface({ input: child.stdout }).on('line', (line) => { said += line; const m = JSON.parse(line); waiting.get(m.id)?.(m.result); });
    const ask = (method, params) => new Promise((ok) => { waiting.set(++id, ok); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
    return { child, ask, said: () => said, call: (name, args = {}) => ask('tools/call', { name, arguments: args }) };
  };
  return { root, system, signIn, start, secrets, access: createTeamAccess({ root, fetch: system.fetch }) };
}
const text = (r) => r.content[0].text;

test('the owner and two team members each get only their own data', async (t) => {
  const { root, signIn, start, access, system, secrets } = await setup(t);
  gravarConexao(root, 'hours', { ...await signIn('owner@co'), nome: 'Hours' });
  for (const person of ['ana', 'bia']) access.save({ person, connection: 'hours', grant: await signIn(`${person}@co`) });
  const all = [start('mcp-connection.mjs'), start('team-mcp.mjs', { BRAIN_PESSOA: 'ana' }), start('team-mcp.mjs', { BRAIN_PESSOA: 'bia' })];
  assert.deepEqual((await Promise.all(all.map((s) => s.call('list_hours')))).map(text), ['list_hours of owner@co', 'list_hours of ana@co', 'list_hours of bia@co']);
  assert.equal(system.registrations.length, 1);
  for (const s of all) for (const secret of secrets) assert.ok(!s.said().includes(secret));
});

test('without a login the person sees the tools, no call reaches the system, and signing in or out applies on the next call', async (t) => {
  const { root, signIn, start, access, system, secrets } = await setup(t);
  gravarConexao(root, 'hours', { ...await signIn('owner@co'), nome: 'Hours' });
  const s = start('team-mcp.mjs', { BRAIN_PESSOA: 'ana' });
  assert.deepEqual((await s.ask('tools/list')).tools.map((x) => [x.name, x.annotations.readOnlyHint]), [['list_hours', true], ['acao_add_hours', false]]);
  assert.equal(dicaDaTool(root)(`${teamServer('ana', 'hours')}__acao_add_hours`).destrutiva, true);
  for (const tool of ['list_hours', 'acao_add_hours']) {
    const r = await s.call(tool);
    assert.equal(r.isError, true);
    assert.match(text(r), /Hours.*própria conta/);
  }
  assert.deepEqual(system.calls, []);
  access.save({ person: 'ana', connection: 'hours', grant: await signIn('ana@co') });
  assert.equal(text(await s.call('acao_add_hours')), 'add_hours of ana@co');
  // Another account of the same person: nothing of the first one is left open.
  access.save({ person: 'ana', connection: 'hours', grant: await signIn('ana.new@co') });
  assert.equal(text(await s.call('list_hours')), 'list_hours of ana.new@co');
  await access.cut({ person: 'ana' });
  const calls = system.calls.length;
  assert.equal((await s.call('list_hours')).isError, true);
  assert.equal(system.calls.length, calls);
  assert.equal(s.child.exitCode, null);
  for (const secret of secrets) assert.ok(!s.said().includes(secret));
});

test('refuses to start without a person, or for someone who is not on the team', async (t) => {
  const { signIn, root, start, system } = await setup(t);
  gravarConexao(root, 'hours', { ...await signIn('owner@co'), nome: 'Hours' });
  for (const env of [{}, { BRAIN_PESSOA: 'gustavo' }, { BRAIN_PESSOA: 'ze' }, { BRAIN_PESSOA: 'ana', CONEXAO: 'other' }]) {
    const s = start('team-mcp.mjs', env);
    assert.equal(await new Promise((ok) => s.child.on('exit', ok)), 1, JSON.stringify(env));
  }
  assert.deepEqual(system.calls, []);
});
