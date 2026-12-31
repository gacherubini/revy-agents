// "Team systems" on a person's sheet, on the real server, against a made-up system with a real login: who is in, send the link again, paste a
// token, disconnect, and what is left of someone who was removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { criarServidor } from './server.mjs';
import { SYSTEM, SYSTEM_MCP, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { confirmationText, createTeamLogin } from '../../ops/connections/team-login.mjs';
import { memoryTurns, useTurns } from '../../ops/observability/turns.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { arquivoConexao, arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';

const ANA = '+5551900000001', MINUTE = 60_000, T0 = Date.parse('2026-12-31T12:00:00Z');
const CHAT = { ana: { channel: 'whatsapp', agent: 'revy', to: ANA }, caio: { channel: 'telegram', agent: 'revy', to: 77 } };
const integration = (nome, more) => ({ login: 'oauth', nome, url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true, definitions: SYSTEM_TOOLS, ...more });
const TWO = { hours: integration('Hours'), stock: integration('Stock') };

async function start(t, { domain = 'painel.test', systems = TWO, ownerToken = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'people-systems-')), system = createFakeSystem(), clock = { now: T0 }, now = () => clock.now, gateway = { runs: 0, refuses: false };
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config/perfis'), { recursive: true }); await mkdir(join(root, 'estado/conexoes'), { recursive: true }); await writeFile(join(root, '.env'), '');
  await writeFile(join(root, 'config/cliente.json'), JSON.stringify({ modulos: { whatsapp: true, telegramMultipessoa: true } }));
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true, telegram: { id: 9 } }, ana: { numero: ANA }, caio: { telegram: { id: 77 } }, davi: {} }));
  await writeFile(join(root, 'config/perfis/ana.json'), JSON.stringify({ nome: 'Ana Lima' }));
  await writeFile(arquivoIntegracoes(root), JSON.stringify(systems));
  for (const id of Object.keys(systems)) await writeFile(arquivoConexao(root, id), JSON.stringify({ url: SYSTEM_MCP, ...(ownerToken.includes(id) ? { bearer: system.tokenFor('rui@co') } : { access: system.tokenFor('rui@co'), clientId: 'c', revogacao: `${SYSTEM}/revoke` }) }));
  const out = { whatsapp: join(root, 'estado/whatsapp.jsonl'), telegram: join(root, 'estado/telegram.jsonl') };
  const s = criarServidor({ raiz: root, senha: 'x', agora: now, env: { PAINEL_DOMINIO: domain, OPENCLAW_STATE_DIR: join(root, 'estado'), BRAIN_WHATSAPP_SAIDA: out.whatsapp, BRAIN_TELEGRAM_SAIDA: out.telegram }, buscarFontes: system.fetch, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, buscar: async () => ({ json: async () => ({}) }),
    regenerarConfig: async () => { gateway.runs++; if (gateway.refuses) throw new Error('refused'); } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const signedIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const headers = { cookie: signedIn.headers.get('set-cookie').split(';')[0] }, { csrf } = await (await fetch(`${url}/api/pessoas`, { headers })).json();
  const said = []; // everything the dashboard answered
  const get = async (path) => { const text = await (await fetch(url + path, { headers })).text(); said.push(text); return JSON.parse(text); };
  const post = async (path, body, more = { 'x-painel-csrf': csrf }) => {
    const r = await fetch(url + path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', ...more }, body: JSON.stringify(body) }), text = await r.text();
    said.push(text);
    return { status: r.status, ...JSON.parse(text) };
  };
  const person = async (id) => (await get('/api/pessoas')).pessoas.find((p) => p.id === id);
  const state = async (id) => Object.fromEntries((await person(id)).sistemas.map((x) => [x.id, x.estado]));
  const sent = async (channel) => (existsSync(out[channel]) ? (await readFile(out[channel], 'utf8')).trim().split('\n').map((l) => JSON.parse(l)) : []);
  const linkIn = ({ texto }) => /https:\/\/painel\.test\/team-login\/([\w-]{43})/.exec(texto)[1];
  // The gateway is another process: its own access and login over the same files.
  const access = createTeamAccess({ root, fetch: system.fetch, now }), login = createTeamLogin({ root, access, fetch: system.fetch, now, domain: 'painel.test' });
  const enter = (who, connection = 'hours') => access.save({ person: who, connection, grant: { url: SYSTEM_MCP, access: system.tokenFor(`${who}@co`), expira: clock.now + 60 * MINUTE, clientId: 'c', revogacao: `${SYSTEM}/revoke` } });
  const invite = async (who, connection = 'hours') => (await login.invite({ person: who, connection, chat: CHAT[who] })).url.split('/').at(-1);
  // Opens the link and signs in on the system's page: the message to confirm with.
  const authorize = async (link, account, name = 'Hours') => {
    const back = new URL(system.approve((await login.start(link)).redirect, account)).searchParams;
    return confirmationText(name, (await login.finish({ state: back.get('state'), code: back.get('code') })).code);
  };
  return { root, url, headers, system, clock, gateway, get, post, person, state, sent, linkIn, access, login, enter, invite, authorize, said };
}

test('each person comes with the state of each team system: only states and dates', async (t) => {
  const { person, enter, invite, authorize, clock, access, said } = await start(t, { systems: { ...TWO, mine: integration('Mine', { equipe: undefined, definitions: undefined }) }, ownerToken: ['stock'] });
  enter('ana');
  const link = await invite('caio');
  assert.deepEqual((await person('ana')).sistemas, [
    { id: 'hours', nome: 'Hours', estado: 'entrou', desde: T0, expira: null, viaToken: false, soToken: false },
    { id: 'stock', nome: 'Stock', estado: 'nao-entrou', desde: null, expira: null, viaToken: false, soToken: true },
  ]);
  clock.now += MINUTE;
  assert.deepEqual((await person('caio')).sistemas[0], { id: 'hours', nome: 'Hours', estado: 'nao-entrou', desde: T0, expira: T0 + 10 * MINUTE, viaToken: false, soToken: false });
  await authorize(link, 'caio@co');
  const confirming = (await person('caio')).sistemas[0];
  assert.deepEqual([confirming.estado, confirming.desde, confirming.expira], ['confirmar', T0 + MINUTE, T0 + 11 * MINUTE]);
  // The login ran out and the system gave nothing to renew it with: since when is the end of the login.
  clock.now = T0 + 90 * MINUTE;
  const over = (await person('ana')).sistemas[0];
  assert.deepEqual([over.estado, over.desde, over.expira], ['precisa-entrar', T0 + 60 * MINUTE, null]);
  assert.equal((await person('caio')).sistemas[0].estado, 'nao-entrou');
  // The owner's is the login made when the system was connected.
  assert.deepEqual((await person('rui')).sistemas.map((x) => [x.id, x.estado, x.desde, x.viaToken]), [['hours', 'entrou', null, false], ['stock', 'entrou', null, true]]);
  assert.ok(access.list().length === 1 && !/access-|refresh-/.test(said.join('\n')));
});

test('"send the link again" kills the old one and sends another to the private chat, on the channel the person used last', async (t) => {
  const { root, post, person, sent, linkIn, login, invite, authorize, said, system } = await start(t);
  const turns = memoryTurns(), spoke = (pessoa, canal, quando, agente = 'revy') => turns.registrar({ quando, pessoa, agente, canal, motor: 'openclaw', sessao: `${canal}-${quando}`, resultado: 'ok' });
  useTurns(root, turns);
  t.after(() => useTurns(root, null));
  const old = await invite('ana'), r = await post('/api/pessoas/sistemas/link', { pessoa: 'ana', id: 'hours' });
  assert.deepEqual(r, { status: 200, canal: 'whatsapp', expira: T0 + 10 * MINUTE });
  const [message, ...more] = await sent('whatsapp');
  assert.deepEqual([message.chat, more.length, login.peek(old)], [ANA, 0, null]);
  assert.equal(login.peek(linkIn(message)).person, 'ana');
  // Ana also gets Telegram, and spoke there last. The dashboard and a routine are not a chat.
  const people = JSON.parse(await readFile(arquivoPessoas(root), 'utf8'));
  await writeFile(arquivoPessoas(root), JSON.stringify({ ...people, ana: { ...people.ana, telegram: { id: 55 } } }));
  for (const [canal, quando] of [['whatsapp', T0 - 9000], ['telegram', T0 - 5000], ['rotina', T0 - 1000], ['painel', T0]]) await spoke('ana', canal, quando);
  await spoke('caio', 'whatsapp', T0);
  assert.equal((await post('/api/pessoas/sistemas/link', { pessoa: 'ana', id: 'hours' })).canal, 'telegram');
  assert.deepEqual((await sent('telegram')).map((m) => [m.pessoa, m.chat]), [['ana', 55]]);
  assert.equal(login.peek(linkIn(message)), null);
  // Caio's last chat no longer reaches him: another one does. A login waiting for the confirmation also falls.
  await authorize(await invite('caio'), 'caio@co');
  assert.equal((await post('/api/pessoas/sistemas/link', { pessoa: 'caio', id: 'hours' })).canal, 'telegram');
  assert.deepEqual(system.revoked, ['caio@co']);
  assert.deepEqual([(await person('ana')).recebeLink, (await person('davi')).recebeLink], [true, false]);
  for (const m of [...(await sent('whatsapp')), ...(await sent('telegram'))]) assert.ok(!said.join().includes(linkIn(m)));
});

test('no link without a channel, without an address, for a system with no automatic login, or when the channel fails', async (t) => {
  const { root, post, sent, login, person } = await start(t, { ownerToken: ['stock'] });
  const link = (pessoa, id = 'hours') => post('/api/pessoas/sistemas/link', { pessoa, id });
  assert.deepEqual(await link('davi'), { status: 409, erro: 'O link não tem para onde ir. Ligue o WhatsApp ou o Telegram desta pessoa em Permissões.' });
  assert.deepEqual(await link('ana', 'stock'), { status: 409, erro: 'Este sistema não tem login automático. Cole o token da pessoa.' });
  await mkdir(join(root, 'estado/whatsapp.jsonl'));
  assert.deepEqual(await link('ana'), { status: 502, erro: 'O link não saiu: o WhatsApp não respondeu. Tente mandar de novo.' });
  assert.deepEqual([login.pending(), (await person('ana')).sistemas[0].estado], [[], 'nao-entrou']);
  const offline = await start(t, { domain: '' });
  assert.deepEqual(await offline.post('/api/pessoas/sistemas/link', { pessoa: 'ana', id: 'hours' }), { status: 409, erro: 'O painel não tem endereço na internet, então o link não sai.' });
  assert.deepEqual([await offline.sent('whatsapp'), offline.login.pending(), await sent('telegram')], [[], [], []]);
});

test('a pasted token is tried on the system before it is kept, and never comes back', async (t) => {
  const { root, post, person, state, login, invite, system, said, clock } = await start(t, { domain: '', ownerToken: ['stock'] });
  const paste = (pessoa, id, token) => post('/api/pessoas/sistemas/token', { pessoa, id, token }), mine = system.tokenFor('ana@co');
  const waiting = await invite('ana');
  for (const wrong of ['', 'short', 'with a space', 'x'.repeat(5000), 7]) assert.equal((await paste('ana', 'hours', wrong)).status, 400);
  assert.deepEqual(await paste('ana', 'hours', 'made-up-token-1'), { status: 400, erro: 'O Hours recusou este token. Confira se ele foi copiado inteiro e se é da conta desta pessoa.' });
  system.down = true;
  assert.deepEqual(await paste('ana', 'hours', mine), { status: 502, erro: 'O Hours não respondeu, e o token não foi salvo. Tente de novo em alguns minutos.' });
  system.down = false;
  assert.ok(login.peek(waiting) && !existsSync(join(root, 'estado/conexoes/team')));
  clock.now += MINUTE;
  assert.deepEqual(await paste('ana', 'hours', mine), { status: 200, ok: true });
  assert.deepEqual((await person('ana')).sistemas[0], { id: 'hours', nome: 'Hours', estado: 'entrou', desde: T0 + MINUTE, expira: null, viaToken: true, soToken: false });
  assert.equal(login.peek(waiting), null);
  assert.equal((await paste('ana', 'stock', mine)).status, 200);
  assert.deepEqual([await state('ana'), await state('caio')], [{ hours: 'entrou', stock: 'entrou' }, { hours: 'nao-entrou', stock: 'nao-entrou' }]);
  assert.ok(!said.join().includes(mine) && !said.join().includes('made-up-token'));
});

test('a token tried while the connection is taken away from the team is not kept', async (t) => {
  const { root, post, system } = await start(t);
  const mine = system.tokenFor('ana@co');
  let unmarked;
  // The team loses the connection while the system still answers whether the token is good.
  system.beforeTools = async () => { unmarked ??= await post('/api/fontes/equipe', { id: 'hours', equipe: false }); };
  assert.equal((await post('/api/pessoas/sistemas/token', { pessoa: 'ana', id: 'hours', token: mine })).status, 404);
  assert.equal(unmarked.status, 200);
  assert.ok(!existsSync(join(root, 'estado/conexoes/team/ana')));
});

test('disconnecting deletes the access here at once and says when the system did not confirm', async (t) => {
  const { post, person, state, enter, invite, authorize, login, access, system, said } = await start(t);
  const off = (pessoa, id) => post('/api/pessoas/sistemas/desconectar', { pessoa, id });
  for (const [who, id] of [['ana', 'hours'], ['ana', 'stock'], ['caio', 'hours']]) enter(who, id);
  assert.deepEqual(await off('ana', 'hours'), { status: 200, unconfirmed: [] });
  assert.deepEqual([await state('ana'), system.revoked], [{ hours: 'nao-entrou', stock: 'entrou' }, ['ana@co']]);
  assert.throws(() => access.credentials({ person: 'ana', connection: 'hours' }), { code: 'NEEDS_LOGIN' });
  assert.deepEqual([(await person('caio')).sistemas[0].estado, (await person('rui')).sistemas[0].estado], ['entrou', 'entrou']);
  // A login waiting for the confirmation goes too: what the page shows no longer connects anyone.
  const text = await authorize(await invite('ana'), 'ana@co');
  await off('ana', 'hours');
  assert.deepEqual([await login.confirm({ person: 'ana', chat: CHAT.ana, text }), access.list({ person: 'ana', connection: 'hours' })], [{ refused: true }, []]);
  system.down = true;
  assert.deepEqual(await off('ana', 'stock'), { status: 200, unconfirmed: ['Stock'] });
  assert.equal((await state('ana')).stock, 'nao-entrou');
  assert.doesNotMatch(said.join(), /access-|refresh-/);
});

test('only the owner, from this page, for someone on the team and a system the team uses', async (t) => {
  const { root, url, post, enter, access } = await start(t, { systems: { ...TWO, mine: integration('Mine', { equipe: undefined, definitions: undefined }) } });
  enter('ana');
  await writeFile(join(root, '.env'), '');
  for (const route of ['link', 'token', 'desconectar']) {
    const ask = (body, more) => post(`/api/pessoas/sistemas/${route}`, { token: 'made-up-token-1', ...body }, more);
    assert.equal((await fetch(`${url}/api/pessoas/sistemas/${route}`, { method: 'POST', redirect: 'manual' })).status, 401);
    assert.equal((await ask({ pessoa: 'ana', id: 'hours' }, {})).status, 403);
    for (const id of ['mine', 'none', '__proto__', '../ana', 7, undefined]) assert.equal((await ask({ pessoa: 'ana', id })).status, 404);
    for (const pessoa of ['bia', '../ana', undefined]) assert.equal((await ask({ pessoa, id: 'hours' })).status, 404);
    assert.deepEqual(await ask({ pessoa: 'rui', id: 'hours' }), { status: 409, erro: 'O dono usa o próprio login, em Conexões.' });
  }
  // An owner with their own password, who loses the role with the session open.
  const people = JSON.parse(await readFile(arquivoPessoas(root), 'utf8')), own = (caio) => writeFile(arquivoPessoas(root), JSON.stringify({ ...people, caio: { ...people.caio, dono: caio } }));
  await own(true); definirSenha(root, 'caio', 'made-up-password-1');
  const signedIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'caio', senha: 'made-up-password-1' }) });
  const headers = { cookie: signedIn.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json' }, { csrf } = await (await fetch(`${url}/api/pessoas`, { headers })).json();
  const ask = async (route) => (await fetch(`${url}/api/pessoas/sistemas/${route}`, { method: 'POST', headers: { ...headers, 'x-painel-csrf': csrf }, body: JSON.stringify({ pessoa: 'ana', id: 'none' }) })).status;
  assert.equal(await ask('desconectar'), 404);
  await own(undefined);
  for (const route of ['link', 'token', 'desconectar']) assert.ok([401, 403].includes(await ask(route)));
  assert.equal(access.list().length, 1);
});

test('who leaves the company leaves every system, and comes back with none', async (t) => {
  const { root, post, person, state, enter, invite, authorize, login, access, system, gateway } = await start(t);
  for (const [who, id] of [['ana', 'hours'], ['ana', 'stock'], ['caio', 'hours']]) enter(who, id);
  // The gateway refuses: nothing goes, as with the password.
  gateway.refuses = true;
  const waiting = await invite('ana');
  assert.equal((await post('/api/pessoas/remove', { pessoa: 'ana' })).status, 500);
  assert.deepEqual([await state('ana'), system.revoked, login.peek(waiting)?.person], [{ hours: 'entrou', stock: 'entrou' }, [], 'ana']);
  gateway.refuses = false;
  const text = await authorize(waiting, 'ana@co');
  assert.deepEqual(await post('/api/pessoas/remove', { pessoa: 'ana' }), { status: 200, removed: 'ana', routines: 0, commit: 'ok' });
  assert.deepEqual([system.revoked, access.list().map((g) => g.person), login.pending()], [['ana@co', 'ana@co', 'ana@co'], ['caio'], []]);
  assert.equal((await post('/api/pessoas/adicionar', { nome: 'Ana', celular: ANA.slice(3) })).status, 200);
  assert.deepEqual([await state('ana'), await login.confirm({ person: 'ana', chat: CHAT.ana, text })], [{ hours: 'nao-entrou', stock: 'nao-entrou' }, { refused: true }]);
  // The system is off: the person goes all the same, and the answer says where to check.
  system.down = true;
  assert.deepEqual((await post('/api/pessoas/remove', { pessoa: 'caio' })).unconfirmed, ['Hours']);
  assert.deepEqual([await person('caio'), access.list(), existsSync(join(root, 'estado/conexoes/team/caio'))], [undefined, [], false]);
});

test('an access left behind by a removal that failed halfway is not for the next person with the same name', async (t) => {
  const { root, post, state, enter, access } = await start(t);
  enter('eva'); enter('bia'); enter('ana');
  assert.equal((await post('/api/pessoas/adicionar', { nome: 'Eva', celular: '51900000003' })).status, 200);
  assert.deepEqual(await state('eva'), { hours: 'nao-entrou', stock: 'nao-entrou' });
  const run = (person) => promisify(execFile)(process.execPath, [fileURLToPath(new URL('../../ops/people/person.mjs', import.meta.url)), 'adicionar', person, '--raiz', root], { env: { PATH: process.env.PATH } });
  await run('bia');
  assert.deepEqual(await state('bia'), { hours: 'nao-entrou', stock: 'nao-entrou' });
  // Someone already registered is refused, and keeps what they have.
  await assert.rejects(run('ana'));
  assert.equal((await post('/api/pessoas/adicionar', { nome: 'Ana', celular: '51900000004' })).status, 409);
  assert.deepEqual(access.list().map((g) => g.person), ['ana']);
});

test('removing someone from the command line also takes them out of the systems', async (t) => {
  const { root, enter, invite, login, access, system } = await start(t);
  const address = await system.listen(t);
  const run = (person) => promisify(execFile)(process.execPath, ['--import', new URL('../../ops/connections/fixtures/system-fetch.mjs', import.meta.url).href, fileURLToPath(new URL('../../ops/people/person.mjs', import.meta.url)), 'remover', person, '--raiz', root], { env: { PATH: process.env.PATH, FAKE_SYSTEM_URL: address } });
  enter('ana'); enter('caio'); await invite('ana', 'stock');
  assert.doesNotMatch((await run('ana')).stdout, /não confirmou/);
  assert.deepEqual([system.revoked, access.list().map((g) => g.person), login.pending()], [['ana@co'], ['caio'], []]);
  system.down = true;
  assert.match((await run('caio')).stdout, /Hours não confirmou o corte/);
  assert.deepEqual(access.list(), []);
});

test('removing the connection takes everyone out of it, and only of it', async (t) => {
  const { root, post, person, enter, invite, login, access, system, gateway } = await start(t);
  for (const [who, id] of [['ana', 'hours'], ['caio', 'hours'], ['ana', 'stock']]) enter(who, id);
  const waiting = await invite('ana');
  assert.deepEqual(await post('/api/fontes/remover', { id: 'hours' }), { status: 200, id: 'hours', revogado: true, removed: 2, unconfirmed: [] });
  assert.deepEqual([system.revoked.sort(), access.list().map((g) => [g.person, g.connection]), login.peek(waiting), gateway.runs], [['ana@co', 'caio@co', 'rui@co'], [['ana', 'stock']], null, 1]);
  assert.deepEqual((await person('ana')).sistemas.map((x) => [x.id, x.estado]), [['stock', 'entrou']]);
  assert.ok(!existsSync(arquivoConexao(root, 'hours')));
  // Neither the system nor the gateway answers: it still goes.
  Object.assign(system, { down: true }); gateway.refuses = true;
  assert.deepEqual(await post('/api/fontes/remover', { id: 'stock' }), { status: 200, id: 'stock', revogado: false, removed: 1, unconfirmed: ['Ana Lima'] });
  assert.deepEqual([access.list(), (await person('ana')).sistemas], [[], []]);
});
