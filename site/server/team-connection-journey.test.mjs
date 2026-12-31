// A connection the team uses, from end to end: the real dashboard, the conversation as the gateway runs it, and one tool server process per
// person, against a made-up system with a real login. The owner connects and marks; Ana, on WhatsApp, and Caio, on Telegram, ask, get the link,
// sign in and confirm; each of the three sees only their own data; Ana is removed and Caio goes on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { teamServer } from '../../ops/agent/openclaw-names.mjs';
import { arquivoIntegracoes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { SYSTEM_MCP, createFakeSystem } from '../../ops/connections/fixtures/fake-system.mjs';
import { createTeamConversation } from '../../ops/connections/team-conversation.mjs';
import { criarServidor } from './server.mjs';

const ANA = '+5551900000001', CHAT = { ana: `agent:ana:whatsapp:direct:${ANA}`, caio: 'agent:caio:telegram:direct:77' };

test('the owner connects and marks; two people sign in from their chats; each sees only their own data; one is removed and the other goes on', { timeout: 60_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'team-journey-')), system = createFakeSystem(), overHttp = await system.listen(t);
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(root, 'config')); await mkdir(join(root, 'estado')); await writeFile(join(root, '.env'), '');
  await writeFile(join(root, 'config/cliente.json'), JSON.stringify({ modulos: { whatsapp: true, telegramMultipessoa: true } }));
  await writeFile(arquivoPessoas(root), JSON.stringify({ rui: { dono: true, telegram: { id: 9 } }, ana: { numero: ANA }, caio: { telegram: { id: 77 } } }));
  await writeFile(arquivoIntegracoes(root), '{}');
  const out = { ana: join(root, 'estado/whatsapp.jsonl'), caio: join(root, 'estado/telegram.jsonl') };
  const env = { PAINEL_DOMINIO: 'painel.test', OPENCLAW_STATE_DIR: join(root, 'estado'), BRAIN_WHATSAPP_SAIDA: out.ana, BRAIN_TELEGRAM_SAIDA: out.caio };

  // The dashboard, with the owner in it.
  const s = criarServidor({ raiz: root, senha: 'x', env, buscarFontes: system.fetch, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, regenerarConfig: async () => {}, buscar: async () => ({ json: async () => ({}) }),
    telegram: { estado: async () => ({ bot: 'team_test_bot' }), esquecer() {} }, canalWhatsapp: { numberOf: async () => '+5551900000009', encerrarSessao() {} } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const signedIn = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const headers = { cookie: signedIn.headers.get('set-cookie').split(';')[0] }, { csrf } = await (await fetch(`${url}/api/pessoas`, { headers })).json();
  const post = async (path, body) => { const r = await fetch(url + path, { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) }), d = await r.json(); assert.equal(r.status, 200, `${path}: ${d.erro}`); return d; };
  const states = async () => Object.fromEntries((await (await fetch(`${url}/api/pessoas`, { headers })).json()).pessoas.map((p) => [p.id, p.sistemas.map((x) => x.estado).join()]));
  const visit = (address, more) => fetch(url + new URL(address).pathname + new URL(address).search, { redirect: 'manual', ...more });

  // One tool server per person, as the gateway config starts them.
  const start = (script, person = '') => {
    const child = spawn(process.execPath, ['--import', new URL('../../ops/connections/fixtures/system-fetch.mjs', import.meta.url).href, fileURLToPath(new URL(`../../ops/connections/${script}`, import.meta.url))],
      { env: { ...process.env, BRAIN_RAIZ: root, CONEXAO: 'hours', BRAIN_PESSOA: person, FAKE_SYSTEM_URL: overHttp }, stdio: ['pipe', 'pipe', 'ignore'] });
    t.after(() => child.kill());
    const waiting = new Map(); let id = 0;
    createInterface({ input: child.stdout }).on('line', (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(m.result); });
    return () => new Promise((ok, no) => {
      waiting.set(++id, (r) => ok(r.isError ? 'refused' : r.content[0].text)); child.once('exit', () => no(new Error(`${script} ended`)));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'list_hours', arguments: {} } })}\n`);
    });
  };

  // The owner pastes the address with the mark, signs in and releases the tools.
  const begun = await post('/api/fontes/entrar', { id: 'hours', nome: 'Hours', url: SYSTEM_MCP, equipe: true });
  await visit(system.approve(begun.url, 'rui@co'), { headers });
  await post('/api/fontes/confirmar', { id: 'hours', equipe: true });
  assert.deepEqual(await states(), { rui: 'entrou', ana: 'nao-entrou', caio: 'nao-entrou' });
  const hours = { rui: start('mcp-connection.mjs'), ana: start('team-mcp.mjs', 'ana'), caio: start('team-mcp.mjs', 'caio') };

  // Each one asks in their own chat: nothing is done, and the link arrives there.
  const conversation = createTeamConversation({ root, env, fetch: system.fetch });
  const links = {};
  for (const who of ['ana', 'caio']) {
    assert.equal(await hours[who](), 'refused');
    assert.match(await conversation.missingLogin({ entry: who, sessionKey: CHAT[who], session: 's1', toolName: `${teamServer(who, 'hours')}__list_hours` }), /Um link só dela está indo/);
    const messages = (await readFile(out[who], 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(messages.map((m) => m.chat), [who === 'ana' ? ANA : 77]);
    links[who] = /https:\/\/painel\.test\/team-login\/[\w-]{43}/.exec(messages[0].texto)[0];
  }
  assert.deepEqual(system.calls, []);

  // Without a session on the dashboard: the page, the button, the system's page, and the message to send back.
  const typed = {};
  for (const who of ['ana', 'caio']) {
    assert.equal((await visit(links[who])).status, 200);
    const pressed = await visit(links[who], { method: 'POST' }), going = await pressed.text(), browserOf = { headers: { cookie: pressed.headers.get('set-cookie').split(';')[0] } };
    const back = await visit(system.approve(/http-equiv="refresh" content="0;url=([^"]+)"/.exec(going)[1].replaceAll('&amp;', '&'), `${who}@co`), browserOf);
    typed[who] = /Confirmar Hours: [\w-]{9}/.exec(await back.text())[0];
    assert.equal(await hours[who](), 'refused', 'nothing works before the confirmation');
  }
  assert.deepEqual(await states(), { rui: 'entrou', ana: 'confirmar', caio: 'confirmar' });
  for (const who of ['ana', 'caio']) assert.equal(await conversation.confirm({ entry: who, sessionKey: CHAT[who], text: typed[who] }), 'Pronto, a sua conta do Hours está ligada. Pode pedir de novo.');

  const everyone = async () => Object.fromEntries(await Promise.all(Object.entries(hours).map(async ([who, ask]) => [who, await ask()])));
  assert.deepEqual(await states(), { rui: 'entrou', ana: 'entrou', caio: 'entrou' });
  assert.deepEqual(await everyone(), { rui: 'list_hours of rui@co', ana: 'list_hours of ana@co', caio: 'list_hours of caio@co' });

  // Ana leaves the company: her server, still running, gets nothing more. Nobody else notices.
  assert.deepEqual(await post('/api/pessoas/remove', { pessoa: 'ana' }), { removed: 'ana', routines: 0, commit: 'ok' });
  assert.deepEqual(system.revoked, ['ana@co']);
  const before = system.calls.length;
  assert.deepEqual(await everyone(), { rui: 'list_hours of rui@co', ana: 'refused', caio: 'list_hours of caio@co' });
  assert.deepEqual(system.calls.slice(before).map((c) => c.account).sort(), ['caio@co', 'rui@co']);
  assert.deepEqual(await states(), { rui: 'entrou', caio: 'entrou' });
});
