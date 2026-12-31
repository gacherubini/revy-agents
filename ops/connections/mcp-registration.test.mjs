import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SYSTEM_MCP, createFakeSystem } from './fixtures/fake-system.mjs';
import { deleteRegistrations, registrationFile, gravarConexao, iniciarLogin, lerConexao, trocarCodigo } from './mcp-login.mjs';
import { cabecalhoDaConexao } from './mcp-connection.mjs';

const OWNER = 'https://painel.test/api/fontes/retorno', TEAM = 'https://painel.test/team-login/return', LOCAL = 'http://127.0.0.1:8787/api/fontes/retorno';
function setup(t, options) {
  const raiz = mkdtempSync(join(tmpdir(), 'registration-')), system = createFakeSystem(options);
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const signIn = async (redirect, account, redirects = [OWNER, TEAM]) => {
    const { url, pendente } = await iniciarLogin({ raiz, nome: 'hours', url: SYSTEM_MCP, redirect, redirects, buscar: system.fetch });
    return trocarCodigo({ raiz, nome: 'hours', pendente, code: new URL(system.approve(url, account)).searchParams.get('code'), buscar: system.fetch });
  };
  return { raiz, system, signIn };
}

test('one registration per connection, named Revy, for the owner and the team', async (t) => {
  const { raiz, system, signIn } = setup(t);
  for (const [redirect, account] of [[OWNER, 'owner@co'], [TEAM, 'ana@co'], [TEAM, 'bia@co'], [OWNER, 'owner@co']]) assert.ok((await signIn(redirect, account)).access);
  assert.deepEqual(system.registrations.map((r) => [r.client_name, r.redirect_uris]), [['Revy', [OWNER, TEAM]]]);
  if (process.platform !== 'win32') assert.equal(statSync(registrationFile(raiz, 'hours')).mode & 0o777, 0o600);
  deleteRegistrations(raiz, 'hours');
  await signIn(OWNER, 'owner@co');
  assert.equal(system.registrations.length, 2);
});

test('a new address registers once more, and going back to the old one does not', async (t) => {
  const { system, signIn } = setup(t);
  await signIn(OWNER, 'owner@co');
  const moved = ['https://novo.test/api/fontes/retorno', 'https://novo.test/team-login/return'];
  await signIn(moved[1], 'ana@co', moved);
  await signIn(moved[0], 'owner@co', moved);
  await signIn(OWNER, 'owner@co');
  assert.equal(system.registrations.length, 2);
});

test('a system that does not take every address together gets one registration for each', async (t) => {
  const { system, signIn } = setup(t, { redirectLimit: 1 });
  for (const redirect of [LOCAL, TEAM, LOCAL, TEAM]) assert.ok((await signIn(redirect, 'x@co')).access);
  assert.deepEqual(system.registrations.map((r) => r.redirect_uris), [[LOCAL], [TEAM]]);
});

test('registers again when the system no longer knows the saved registration', async (t) => {
  const { raiz, system, signIn } = setup(t);
  await signIn(OWNER, 'owner@co');
  system.forgetClients();
  assert.ok((await signIn(TEAM, 'ana@co')).access);
  assert.equal(system.registrations.length, 2);
  // Forgotten between the start and the return: this login fails, the next one starts clean.
  const { url, pendente } = await iniciarLogin({ raiz, nome: 'hours', url: SYSTEM_MCP, redirect: TEAM, redirects: [OWNER, TEAM], buscar: system.fetch });
  const code = new URL(system.approve(url, 'ana@co')).searchParams.get('code');
  system.forgetClients();
  await assert.rejects(trocarCodigo({ raiz, nome: 'hours', pendente, code, buscar: system.fetch }), /não aceitou/);
  assert.ok((await signIn(TEAM, 'ana@co')).access);
  assert.equal(system.registrations.length, 3);
});

test('a connection saved before keeps its own registration when used and renewed', async (t) => {
  const { raiz, system } = setup(t);
  const { url, pendente } = await iniciarLogin({ url: SYSTEM_MCP, redirect: OWNER, buscar: system.fetch });
  const old = await trocarCodigo({ pendente, code: new URL(system.approve(url, 'owner@co')).searchParams.get('code'), buscar: system.fetch });
  gravarConexao(raiz, 'hours', { ...old, nome: 'Hours', expira: 1 });
  assert.match((await cabecalhoDaConexao({ raiz, nome: 'hours', buscar: system.fetch }).cabecalho()).authorization, /^Bearer access-/);
  assert.equal(lerConexao(raiz, 'hours').clientId, old.clientId);
  assert.equal(system.registrations.length, 1);
});
