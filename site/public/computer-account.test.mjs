import test from 'node:test';
import assert from 'node:assert/strict';
import { computerAccount } from './computer-account.mjs';

const NOW = Date.parse('2026-12-29T21:00:00Z'), RESET = NOW + 3_600_000;
const accounts = [{ nome: 'pessoal', limites: null }, { nome: 'casa', limites: { lidoEm: NOW, janelas: { cincoHoras: { uso: 0, renovaEm: RESET }, seteDias: { uso: 0.77, renovaEm: RESET } } } }];
const on = (claude, extra = {}) => ({ name: 'Mac', connected: true, update: null, lastSeen: new Date(NOW).toISOString(), claude, ...extra });
const CASA = { state: 'signed', email: 'ana@example.com', plan: 'max', account: 'casa', others: ['pessoal'] };
const see = (o) => computerAccount({ accounts, chosen: 'casa', now: NOW, ...o });

test('without a computer there is nothing to say', () => assert.equal(see({ computer: null }), null));

test('the account of the computer by its name here, with its usage; a warning only when the chosen one is another', () => {
  const same = see({ computer: on(CASA) });
  assert.deepEqual([same.title, same.where, same.name, same.use.semana, same.warning], ['Conta das tarefas', 'no seu computador', 'casa', 77, '']);
  assert.equal(see({ computer: on(CASA), chosen: 'pessoal' }).warning, 'A conta pessoal não está logada no seu computador. As tarefas vão usar a conta casa.');
});

test('an account the server could not read is not called wrong', () => assert.equal(see({ computer: on({ ...CASA, others: [] }), chosen: 'pessoal' }).warning, ''));

test('an account that is not one of the server shows by its email, without usage', () => {
  const r = see({ computer: on({ ...CASA, account: null, others: ['pessoal', 'casa'] }) });
  assert.deepEqual([r.name, r.use, r.warning], ['ana@example.com', null, 'A conta casa não está logada no seu computador. As tarefas vão usar a conta ana@example.com.']);
});

test('with the accounts off there is no choice to be wrong: the email, and no warning', () => {
  const r = see({ computer: on(CASA), accounts: null, chosen: null });
  assert.deepEqual([r.name, r.use, r.warning], ['ana@example.com', null, '']);
});

test('in a task that runs there it is just its account', () => {
  const r = see({ computer: on(CASA), card: true, chosen: 'pessoal' });
  assert.deepEqual([r.title, r.where, r.name, r.warning], ['Conta', 'no seu computador · Uso lido agora', 'casa', '']);
});

test('signed out, off, and an app that does not say it yet', () => {
  assert.match(see({ computer: on({ state: 'out' }) }).warning, /não está logado no seu computador/);
  assert.match(see({ computer: on(null) }).warning, /^Atualize o aplicativo/);
  assert.equal(see({ computer: on(null), asked: false }), null, 'not asked yet: it may be an app that just connected');
  assert.match(see({ computer: on({ state: 'unknown' }) }).warning, /^Ainda não consegui ver/);
  assert.equal(see({ computer: on(null, { connected: false, update: 'server' }) }), null);
  assert.match(see({ computer: on(null, { connected: false, update: 'computer' }) }).warning, /^Atualize o aplicativo/);
  assert.match(see({ computer: on(null, { connected: false }) }).warning, /^Ligue o seu computador/);
  const off = see({ computer: on(CASA, { connected: false, lastSeen: new Date(NOW - 3 * 3_600_000).toISOString() }) });
  assert.deepEqual([off.name, off.where], ['casa', 'Lido há 3 h']);
});
