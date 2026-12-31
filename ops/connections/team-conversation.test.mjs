// The personal link and the confirmation seen from the conversation, against a made-up system with a real login. The gateway wiring is in
// ops/agent/plugin/team-login.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SYSTEM_MCP, SYSTEM_RELEASED, createFakeSystem } from './fixtures/fake-system.mjs';
import { pastaDasDelegacoes, sessaoDaDelegacao } from '../agent/delegation.mjs';
import { teamServer } from '../agent/openclaw-names.mjs';
import { fraseDaTool, precisaDeSim } from '../approval/approval.mjs';
import { createTeamAccess } from './team-access.mjs';
import { createTeamConversation } from './team-conversation.mjs';
import { confirmationText, createTeamLogin } from './team-login.mjs';

const ANA = '+5551900000001', WHATS = `agent:ana:whatsapp:direct:${ANA}`, TELEGRAM = 'agent:caio:telegram:direct:77';

function setup(t, { domain = 'painel.test', send, waitMs } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'team-conversation-')), system = createFakeSystem(), clock = { now: Date.parse('2026-12-31T12:00:00Z') };
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  for (const folder of ['config', 'estado', 'profile']) mkdirSync(join(root, folder));
  const write = (name, value) => writeFileSync(join(root, 'config', name), JSON.stringify(value));
  write('cliente.json', { modulos: { whatsapp: true, telegramMultipessoa: true, telegramAgentes: true } });
  write('pessoas.json', { rui: { dono: true, numero: '+5551900000009', telegram: { id: 9 } }, ana: { numero: ANA, agentes: ['desk'] }, caio: { telegram: { id: 77 }, agentes: ['desk'] } });
  write('agentes.json', { agentes: { desk: { nome: 'Desk', personagem: 'ideias', contas: ['hours'], whatsapp: true, telegram: { id: 5, usuario: 'desk_bot' } } } });
  write('integracoes.json', { hours: { login: 'oauth', nome: 'Hours', url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true } });
  writeFileSync(join(root, '.env'), `TELEGRAM_BOT_TOKEN_DESK=5:${'a'.repeat(35)}\n`);
  const out = { whatsapp: join(root, 'estado', 'whatsapp.jsonl'), telegram: join(root, 'estado', 'telegram.jsonl') }, logs = [];
  const now = () => clock.now, access = createTeamAccess({ root, fetch: system.fetch, now });
  const login = createTeamLogin({ root, access, fetch: system.fetch, now, domain: 'painel.test' });
  const conversation = createTeamConversation({ root, fetch: system.fetch, now, send, waitMs, log: (m) => logs.push(m), env: { PAINEL_DOMINIO: domain, OPENCLAW_STATE_DIR: join(root, 'profile'), BRAIN_WHATSAPP_SAIDA: out.whatsapp, BRAIN_TELEGRAM_SAIDA: out.telegram } });
  const sent = (channel) => (existsSync(out[channel]) ? readFileSync(out[channel], 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const ask = (entry, sessionKey, more) => conversation.missingLogin({ entry, sessionKey, session: 's1', toolName: `${teamServer(entry.split('--')[0], 'hours')}__list_hours`, ...more });
  const linkIn = ({ texto }) => /https:\/\/painel\.test\/team-login\/([\w-]{43})/.exec(texto)[1];
  // Opens the link and signs in on the system's page as `account`. The message the page shows.
  const signIn = async (link, account) => {
    const back = new URL(system.approve((await login.start(link)).redirect, account)).searchParams;
    return confirmationText('Hours', (await login.finish({ state: back.get('state'), code: back.get('code') })).code);
  };
  return { root, system, clock, access, login, conversation, sent, ask, linkIn, signIn, write, logs, out };
}

test('whoever has not signed in gets the link in the private chat, and the model only hears that it went', async (t) => {
  const { ask, sent, linkIn, login, clock } = setup(t), told = await ask('ana', WHATS);
  const [message, ...others] = sent('whatsapp');
  assert.deepEqual([message.chat, message.conta, others.length, sent('telegram').length], [ANA, undefined, 0, 0]);
  assert.match(message.texto, /Hours/);
  assert.equal(login.peek(linkIn(message)).person, 'ana');
  assert.match(told, /Hours.*própria conta.*link/s);
  for (const secret of [linkIn(message), 'https://', 'team-login']) assert.ok(!told.includes(secret));
  // A live link: asking again sends nothing. Expired: another one.
  for (let i = 0; i < 2; i++) assert.match(await ask('ana', WHATS), /link/);
  assert.equal(sent('whatsapp').length, 1);
  clock.now += 10 * 60_000;
  await ask('ana', WHATS);
  assert.equal(sent('whatsapp').length, 2);
});

test('the link goes out through the same bot or number of the conversation', async (t) => {
  const { ask, sent, login } = setup(t);
  await ask('caio', TELEGRAM);
  await login.cancel({ person: 'caio' });
  await ask('caio--desk', 'agent:caio--desk:telegram:direct:77');
  await ask('ana--desk', `agent:ana--desk:whatsapp:direct:${ANA}`);
  assert.deepEqual(sent('telegram').map((m) => [m.pessoa, m.chat, m.entrada]), [['caio', 77, undefined], ['caio', 77, 'caio--desk']]);
  assert.deepEqual(sent('whatsapp').map((m) => [m.chat, m.conta]), [[ANA, 'agente-desk']]);
});

test('asked in a group: the private chat. Passed on by another agent: the conversation it came from. Without a conversation: no link', async (t) => {
  const { root, ask, sent, login } = setup(t);
  await ask('ana', 'agent:ana:whatsapp:group:12036300000@g.us');
  await ask('caio', 'agent:caio:telegram:group:-1001');
  assert.deepEqual([sent('whatsapp').map((m) => m.chat), sent('telegram').map((m) => m.chat)], [[ANA], [77]]);
  await login.cancel({ person: 'ana' });
  const session = sessaoDaDelegacao(WHATS, 'desk'), sessions = join(pastaDasDelegacoes(root, 'ana', 'desk'), 'sessoes');
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, `${session}.chave`), WHATS);
  await ask('ana--desk', `agent:ana--desk:explicit:${session}`, { session });
  assert.deepEqual(sent('whatsapp').map((m) => [m.chat, m.conta]), [[ANA, undefined], [ANA, undefined]]);
  await login.cancel({ person: 'ana' });
  for (const key of [null, undefined, 'agent:ana:explicit:s1', 'agent:ana:cron:daily', 'agent:ana:subagent:x', WHATS.replace('agent:ana', 'agent:caio')]) assert.match(await ask('ana', key), /Nada foi feito/, String(key));
  assert.equal(sent('whatsapp').length, 2);
  assert.deepEqual(login.pending({ person: 'ana' }), []);
});

test('without an address on the internet, or without the channel: no link, and the person is told to talk to the owner', async (t) => {
  const { ask, sent, login } = setup(t, { domain: '' });
  assert.match(await ask('ana', WHATS), /dono/);
  assert.deepEqual([sent('whatsapp'), login.pending()], [[], []]);
  const other = setup(t);
  assert.match(await other.ask('ana', 'agent:ana:telegram:direct:5'), /dono/);
  other.write('cliente.json', { modulos: {} }); // the bot only talks to the owner: the link must not go to them
  assert.doesNotMatch(await other.ask('caio', TELEGRAM), /está indo/);
  assert.deepEqual([other.sent('telegram'), other.login.pending()], [[], []]);
});

test('a system connected with a pasted token has no page to sign in to: no link, and the person is told to talk to the owner', async (t) => {
  const { root, ask, sent, login } = setup(t);
  mkdirSync(join(root, 'estado/conexoes'), { recursive: true });
  writeFileSync(join(root, 'estado/conexoes/hours.json'), JSON.stringify({ url: SYSTEM_MCP, bearer: 'made-up-token-1' }));
  assert.match(await ask('ana', WHATS), /dono/);
  assert.deepEqual([sent('whatsapp'), login.pending()], [[], []]);
});

test('asking again after authorizing sends nothing and says that only the message is missing', async (t) => {
  const { ask, sent, signIn, linkIn } = setup(t);
  await ask('ana', WHATS);
  await signIn(linkIn(sent('whatsapp')[0]), 'ana@co');
  assert.match(await ask('ana', WHATS), /falta só confirmar/);
  assert.equal(sent('whatsapp').length, 1);
});

test('a link that did not go out leaves nothing alive', async (t) => {
  const { ask, sent, login, logs, out } = setup(t);
  mkdirSync(out.whatsapp);
  assert.match(await ask('ana', WHATS), /Não consegui/);
  assert.deepEqual([login.pending(), logs.length], [[], 1]);
  rmSync(out.whatsapp, { recursive: true });
  await ask('ana', WHATS);
  assert.equal(sent('whatsapp').length, 1);
});

test('other tools, and whoever is in, go on; an access that ended gets another link', async (t) => {
  const { ask, sent, access, signIn, linkIn, conversation, system } = setup(t);
  for (const toolName of ['brain_ana__ler', 'web_fetch', 'hours__list_hours', `${teamServer('caio', 'hours')}__list_hours`]) assert.equal(await ask('ana', WHATS, { toolName }), null, toolName);
  await ask('ana', WHATS);
  const text = await signIn(linkIn(sent('whatsapp')[0]), 'ana@co');
  assert.match(await conversation.confirm({ entry: 'ana', sessionKey: WHATS, text }), /Hours.*ligada/);
  assert.equal(await ask('ana', WHATS), null);
  assert.equal(await ask('ana--desk', 'agent:ana--desk:explicit:x'), null);
  system.refuseRenewal = true;
  const credentials = access.credentials({ person: 'ana', connection: 'hours' });
  await credentials.cabecalho();
  await assert.rejects(credentials.renovar(), { code: 'NEEDS_LOGIN' });
  assert.match(await ask('ana', WHATS), /link/);
  assert.equal(sent('whatsapp').length, 2);
});

test('the confirmation counts only in the private chat of who got the link; any other message is not ours', async (t) => {
  const { ask, sent, access, signIn, linkIn, conversation, login, system } = setup(t);
  const code = async (account) => { await ask('ana', WHATS); return signIn(linkIn(sent('whatsapp').at(-1)), account); };
  for (const text of ['how many hours?', 'sim', undefined]) assert.equal(await conversation.confirm({ entry: 'ana', sessionKey: WHATS, text }), null);
  const from = [['caio', TELEGRAM, 'caio@co'], ['rui', 'agent:rui:telegram:direct:9', 'rui@co'], ['ana', 'agent:ana:whatsapp:group:12036300000@g.us', 'ana@co'], ['ana', `agent:ana:whatsapp:group:${ANA}`, 'ana@co'], ['ana', 'agent:ana:telegram:direct:77', 'ana@co'],
    // A stranger the gateway would send to the owner's entry, and the key of another person.
    ['rui', `agent:rui:whatsapp:direct:${ANA}`, 'ana@co'], ['caio', WHATS, 'ana@co']];
  for (const [entry, sessionKey, account] of from) {
    const text = await code(account);
    assert.match(await conversation.confirm({ entry, sessionKey, text }), /nenhuma conta/i, sessionKey);
    assert.match(await conversation.confirm({ entry: 'ana', sessionKey: WHATS, text }), /nenhuma conta/i);
    assert.deepEqual([access.list(), login.pending(), system.revoked.at(-1)], [[], [], account]);
  }
  // The dashboard is not a chat: the code stays for the right one.
  const text = await code('ana@co');
  assert.equal(await conversation.confirm({ entry: 'ana', sessionKey: 'agent:ana:explicit:s1', text }), null);
  assert.match(await conversation.confirm({ entry: 'ana--desk', sessionKey: `agent:ana--desk:whatsapp:direct:${ANA}`, text }), /ligada/);
  assert.deepEqual(access.list().map((a) => [a.person, a.state]), [['ana', 'in']]);
});

test('the message and the answer come in the language of the person', async (t) => {
  const { root, write, ask, sent, signIn, linkIn, conversation } = setup(t), before = process.env.BRAIN_RAIZ;
  t.after(() => { if (before === undefined) delete process.env.BRAIN_RAIZ; else process.env.BRAIN_RAIZ = before; });
  process.env.BRAIN_RAIZ = root;
  write('cliente.json', { idioma: 'en', modulos: { whatsapp: true } });
  await ask('ana', WHATS);
  assert.match(sent('whatsapp')[0].texto, /sign in with your account/);
  const text = await signIn(linkIn(sent('whatsapp')[0]), 'ana@co');
  assert.match(await conversation.confirm({ entry: 'ana', sessionKey: WHATS, text }), /connected/);
  assert.match(await conversation.confirm({ entry: 'ana', sessionKey: WHATS, text }), /no account was connected/i);
});

test('the approval names the system as the owner named it, and never shows whose server it is', (t) => {
  const { root } = setup(t), before = process.env.BRAIN_RAIZ;
  t.after(() => { if (before === undefined) delete process.env.BRAIN_RAIZ; else process.env.BRAIN_RAIZ = before; });
  process.env.BRAIN_RAIZ = root;
  const card = (server) => precisaDeSim(`${server}__acao_add_hours`, { title: 'Site' });
  assert.deepEqual([card(teamServer('ana', 'hours')).onde, card(teamServer('ana', 'hours')).titulo], ['Hours', 'Você quer adicionar "Site" no Hours?']);
  assert.equal(card(teamServer('gone', 'hours')).onde, 'hours');
  assert.equal(fraseDaTool(`${teamServer('ana', 'hours')}__acao_add_hours`), 'adicionar no Hours');
});

test('a slow channel does not hold the answer', async (t) => {
  let fail;
  const { ask, login, logs } = setup(t, { send: { enviarPeloZap: (_, text) => new Promise((_ok, no) => { fail = () => no(new Error(`Command failed: message send --message ${text}`)); }) }, waitMs: 1 });
  assert.match(await ask('ana', WHATS), /está indo/);
  assert.equal(login.pending().length, 1);
  fail(); // later: the link it carried reaches nobody, and stays out of the log
  await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual([login.pending(), logs.length], [[], 1]);
  assert.doesNotMatch(logs[0], /team-login\/[\w-]/);
});

test('in Claude Code the missing login also comes before the approval, with no request', (t) => {
  const { root } = setup(t), hook = join(import.meta.dirname, '../claude-code/approval-hook.mjs'), server = teamServer('ana', 'hours');
  const r = spawnSync(process.execPath, [hook, '--raiz', root, '--estado', join(root, 'profile'), '--entrada', 'ana--desk', '--sessao', '11111111-2222-4333-8444-555555555555', '--conexoes', server], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SYSTEMROOT: process.env.SYSTEMROOT, USERPROFILE: process.env.USERPROFILE, BRAIN_DB_URL: 'postgres://x:y@127.0.0.1:1/z' },
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_use_id: 'c1', tool_name: `mcp__${server}__acao_add_hours`, tool_input: {} }), encoding: 'utf8', timeout: 40_000,
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /precisa entrar em Hours com a própria conta/);
});

test('sent again from the dashboard: through the agent they spoke to last, and a late failure of the old send does not kill the new link', async (t) => {
  const { conversation, sent, linkIn, login, write } = setup(t), again = (person, last) => conversation.resend({ person, connection: 'hours', system: 'Hours', last });
  assert.equal((await again('ana', { agente: 'desk', canal: 'whatsapp' })).how, 'sent');
  assert.equal((await again('caio', { agente: 'desk', canal: 'telegram' })).channel, 'telegram');
  // The agent is no longer theirs: Revy's own number.
  write('pessoas.json', { rui: { dono: true }, ana: { numero: ANA } });
  await again('ana', { agente: 'desk', canal: 'whatsapp' });
  const [byAgent, byRevy] = sent('whatsapp');
  assert.deepEqual([Boolean(byAgent.conta), byRevy.conta, login.peek(linkIn(byAgent)), login.peek(linkIn(byRevy)).person], [true, undefined, null, 'ana']);

  let fail;
  const texts = [], slow = setup(t, { waitMs: 5, send: { enviarPeloZap: (_to, texto) => { texts.push(texto); return texts.length === 1 ? new Promise((_, no) => { fail = no; }) : Promise.resolve(); } } });
  const send = () => slow.conversation.resend({ person: 'ana', connection: 'hours', system: 'Hours', last: null });
  await send(); await send();
  fail(new Error('timed out')); await new Promise((ok) => setImmediate(ok));
  assert.equal(slow.login.peek(linkIn({ texto: texts[1] }))?.person, 'ana');
});
