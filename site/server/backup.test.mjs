// The Backup tab on the server, over HTTP: who may use it, what each refusal says, what gets written, and that no key goes anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupGuides } from './backup.mjs';
import { criarServidor } from './server.mjs';
import { subir as withoutPassword } from './fixtures/without-password.mjs';
import { emMemoria } from '../../ops/approval/autonomy-database.mjs';
import { lerVariaveis } from '../../ops/common/env-file.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { raizDoMotor } from '../../ops/common/roots.mjs';
import { backupNow, restaurarBackup } from '../../ops/operations/backup.mjs';
import { lerSenhas, definirSenha } from '../../ops/people/password.mjs';

const PASSWORD = 'senha-da-ana-123', KEY = Buffer.alloc(32, 7).toString('base64');
const CLOUD = { to: 'cloud', endpoint: 'https://s3.example', bucket: 'copies', region: '', accessKey: 'MARK-ACCESS', secretKey: 'MARK-SECRET', senha: PASSWORD };
const S3 = { BACKUP_S3_ENDPOINT: 'https://s3.example', BACKUP_S3_BUCKET: 'copies', BACKUP_S3_CHAVE: 'MARK-ACCESS', BACKUP_S3_SEGREDO: 'MARK-SECRET' };

// The bucket in memory. `answer`, when set, takes the place of every answer.
function fakeS3() {
  const s3 = { objects: new Map(), asked: [], answer: null };
  s3.buscar = async (url, op) => {
    const u = new URL(url), [, bucket, key] = decodeURIComponent(u.pathname).split('/');
    s3.asked.push(`${op.method} ${u.origin}/${bucket}`);
    if (s3.answer) return s3.answer(op);
    if (op.method === 'PUT') { s3.objects.set(key, Buffer.from(await new Response(op.body).arrayBuffer())); return new Response(''); }
    if (op.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(s3.objects.get(key).length) } });
    if (op.method === 'DELETE') { s3.objects.delete(key); return new Response(null, { status: 204 }); }
    return new Response([...s3.objects.keys()].map((k) => `<Key>${k}</Key>`).join(''));
  };
  return s3;
}

const filesWith = (text, ...folders) => folders.flatMap((f) => readdirSync(f, { recursive: true, withFileTypes: true }).filter((i) => i.isFile()).map((i) => join(i.parentPath, i.name))).filter((f) => readFileSync(f).includes(text));

async function start(t, { envFile = `BACKUP_CHAVE=${KEY}\n`, env = {}, client = { local: true }, run } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'backup-tab-'));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(base, 'ws'), home = join(base, 'home'), disk = join(base, 'My Disk & co');
  for (const d of [join(raiz, 'config'), join(raiz, 'estado'), join(home, '.openclaw'), disk]) mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', raiz]);
  writeFileSync(join(home, '.openclaw', 'openclaw.json'), '{}');
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify(client));
  writeFileSync(join(raiz, '.env'), envFile);
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: { dono: true } }));
  definirSenha(raiz, 'ana', PASSWORD);
  const s3 = fakeS3(), copies = [];
  // The copy itself is the real one, in this process and with the fake bucket.
  const inHere = (o) => { const r = backupNow({ ...o, buscar: s3.buscar, plataforma: 'darwin', enviar: async () => {} }); copies.push(r); return r; };
  const s = criarServidor({ raiz, senha: 'x', autonomia: emMemoria(), env, casaClaude: home, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, backup: { buscar: s3.buscar, run: run === null ? undefined : run ?? inHere } });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); return new Promise((r) => s.close(r)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const entered = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: PASSWORD }) });
  const cookie = entered.headers.get('set-cookie').split(';')[0], answers = [];
  const ask = async (path, options = {}) => { const r = await fetch(url + path, { ...options, headers: { cookie, ...options.headers } }), text = await r.text(); answers.push(text); return { status: r.status, cache: r.headers.get('cache-control'), d: JSON.parse(text) }; };
  const read = async () => (await ask('/api/backup')).d;
  const { csrf } = await read();
  const post = (path, body, headers) => ask(`/api/backup/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': csrf, ...headers }, body: JSON.stringify(body) });
  // Until the copies that were asked for end.
  const idle = async () => { for (let i = 0; i < 300; i++) { if (!(await read()).running) return read(); await new Promise((ok) => setTimeout(ok, 50)); } assert.fail('the copy did not end'); };
  return { cookie, base, raiz, home, disk, standard: join(home, 'Revy-backups'), s3, copies, answers, ask, read, post, idle, env: () => lerVariaveis(raiz) };
}

test('turning the cloud on checks it, saves and starts a copy; the local copy stays, and no key comes back anywhere', async (t) => {
  const logs = ['log', 'warn', 'error'].map((m) => t.mock.method(console, m, () => {}));
  const s = await start(t);
  assert.deepEqual([(await s.read()).destination, (await s.read()).onlyHere], ['here', true]);
  const r = await s.post('destination', CLOUD);
  assert.equal(r.status, 200, JSON.stringify(r.d));
  assert.deepEqual([r.d.destination, r.d.cloud, r.d.running.step, r.d.onlyHere], ['cloud', { endpoint: 'https://s3.example', bucket: 'copies', region: '', sent: false }, 'copying', true]);
  assert.deepEqual(s.env(), { BACKUP_CHAVE: KEY, ...S3 });
  assert.deepEqual(s.s3.asked.slice(0, 4), ['PUT', 'HEAD', 'GET', 'DELETE'].map((m) => `${m} https://s3.example/copies`));
  const after = await s.idle();
  assert.deepEqual([after.cloud.sent, after.lastRun.cloud, after.onlyHere, after.folder], [true, 'sent', false, s.standard]);
  assert.equal(s.s3.objects.size, 1, 'only the copy, not the test file');
  const [[name, sent]] = s.s3.objects;
  assert.match(name, /^openclaw-\d{4}-\d{2}-\d{2}-\d{6}\.tgz\.gbb$/);
  assert.equal(after.lastGood.bytes, sent.length);
  const [local] = readdirSync(s.standard).filter((n) => n.endsWith('.gbb'));
  assert.deepEqual(readFileSync(join(s.standard, local)), sent);
  // What is in the bucket opens with the key the screen shows.
  writeFileSync(join(s.base, 'down.gbb'), sent);
  const { d: { key } } = await s.post('key', { senha: PASSWORD });
  assert.ok((await restaurarBackup({ arquivo: join(s.base, 'down.gbb'), pasta: join(s.base, 'opened'), chave: key })).entradas > 0);

  // A failure and leaving the cloud: the keys are only in the .env, and then not even there.
  s.s3.answer = () => new Response('<Error><Code>AccessDenied</Code><Message>MARK-SECRET</Message></Error>', { status: 403 });
  assert.equal((await s.post('run', {})).d.started, true);
  const failed = await s.idle();
  assert.deepEqual(filesWith('MARK-', s.raiz, s.standard), [join(s.raiz, '.env')]);
  assert.deepEqual([failed.lastRun.cloud, failed.lastRun.cloudReason, failed.onlyHere], ['failed', 'no-permission', true]);
  assert.equal((await s.post('destination', { ...CLOUD, bucket: 'other' })).d.code, 'no-permission');
  s.s3.answer = null;
  const asked = s.s3.asked.length;
  assert.equal((await s.post('destination', { to: 'here', senha: PASSWORD })).status, 200);
  assert.deepEqual([(await s.idle()).lastRun.cloud, s.s3.asked.length, s.s3.objects.size], ['off', asked, 1]);
  assert.deepEqual(s.env(), { BACKUP_CHAVE: KEY });
  assert.deepEqual(filesWith('MARK-', s.raiz, s.standard), []);
  assert.doesNotMatch(s.answers.join('\n') + JSON.stringify(logs.flatMap((l) => l.mock.calls.map((c) => c.arguments))), /MARK-/);
});

test('each refusal of the cloud says something else, in both languages, and leaves what was configured', async (t) => {
  const s = await start(t, { envFile: `BACKUP_CHAVE=${KEY}\nBACKUP_S3_ENDPOINT=https://old.example\nBACKUP_S3_BUCKET=old\nBACKUP_S3_CHAVE=a\nBACKUP_S3_SEGREDO=b\n` });
  const file = readFileSync(join(s.raiz, '.env'), 'utf8'), seen = { pt: [], en: [] };
  const xml = (status, code) => () => new Response(`<Error><Code>${code}</Code></Error>`, { status });
  for (const [answer, code, status] of [[xml(403, 'SignatureDoesNotMatch'), 'bad-keys', 403], [xml(404, 'NoSuchBucket'), 'bucket-not-found', 404], [xml(403, 'AccessDenied'), 'no-permission', 403],
    [xml(400, 'AuthorizationHeaderMalformed'), 'wrong-region', 400], [() => { throw new TypeError('fetch failed'); }, 'unreachable', undefined], [xml(503, 'SlowDown'), 'other', 503]]) {
    s.s3.answer = answer;
    for (const language of ['pt', 'en']) {
      const r = await s.ask('/api/backup/destination', { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': (await s.read()).csrf, cookie: `${s.cookie}; painel_idioma=${language}` }, body: JSON.stringify(CLOUD) });
      assert.deepEqual([r.status, r.d.code, r.d.status], [400, code, status]);
      seen[language].push(r.d.erro);
    }
  }
  assert.equal(new Set([...seen.pt, ...seen.en]).size, 12);
  assert.match(seen.pt[1], /^Não existe um bucket com esse nome/); assert.match(seen.en[1], /^There is no bucket with that name/);
  assert.match(seen.pt[5], /erro 503/); assert.match(seen.en[5], /error 503/);
  assert.equal(readFileSync(join(s.raiz, '.env'), 'utf8'), file);
  assert.deepEqual([(await s.read()).cloud.bucket, s.copies.length], ['old', 0]);
});

test('an empty field or an address without https is refused before asking the service; the bucket at the end of the address is dropped', async (t) => {
  const s = await start(t);
  for (const [change, code] of [[{ endpoint: ' ' }, 'endpoint-missing'], [{ endpoint: undefined }, 'endpoint-missing'], [{ endpoint: 'http://s3.example' }, 'endpoint-https'], [{ endpoint: 's3.example' }, 'endpoint-https'],
    [{ endpoint: 'https://a:b@s3.example' }, 'endpoint-https'], [{ endpoint: 'https://s3.example/?x=1' }, 'endpoint-https'], [{ bucket: '' }, 'bucket-missing'], [{ accessKey: '' }, 'access-key-missing'], [{ secretKey: ['x'] }, 'secret-key-missing'],
    [{ accessKey: 'chavé' }, 'bad-keys'], [{ region: 'us east' }, 'wrong-region'], [{ to: 'elsewhere' }, 'other']]) {
    const r = await s.post('destination', { ...CLOUD, ...change });
    assert.deepEqual([r.status, r.d.code], [400, code], JSON.stringify(change));
    assert.ok(r.d.erro.length > 10);
  }
  assert.deepEqual([s.s3.asked, s.env()], [[], { BACKUP_CHAVE: KEY }]);
  const r = await s.post('destination', { ...CLOUD, endpoint: ' https://s3.example/copies/ ', region: 'us-east-1' });
  assert.deepEqual(r.d.cloud, { endpoint: 'https://s3.example', bucket: 'copies', region: 'us-east-1', sent: false });
  await s.idle();
  assert.deepEqual([...new Set(s.s3.asked.map((a) => a.split(' ')[1]))], ['https://s3.example/copies']);
});

test('a folder has to exist, take writing and be outside Revy; each refusal says why, and a good one gets a copy', async (t) => {
  const s = await start(t), file = join(s.base, 'file.txt'), shortcut = join(s.base, 'shortcut'), locked = join(s.base, 'locked'), quoted = join(s.base, "it's $HOME");
  writeFileSync(file, 'x'); symlinkSync(join(s.raiz, 'estado'), shortcut, 'junction'); mkdirSync(locked); mkdirSync(quoted);
  const cases = [['', 'folder-missing'], ['backups/here', 'folder-incomplete'], ['~/backups', 'folder-incomplete'], [join(s.base, 'nowhere'), 'folder-not-found'], [file, 'folder-is-file'], [s.raiz, 'folder-inside-revy'],
    [join(s.raiz, 'estado'), 'folder-inside-revy'], [shortcut, 'folder-inside-revy'], [join(s.home, '.openclaw'), 'folder-inside-revy'], [raizDoMotor(), 'folder-inside-revy'], [s.disk + '\nX=1', 'folder-bad-character']];
  if (process.platform !== 'win32') {
    cases.push([quoted, 'folder-bad-character']);
    if (process.getuid() !== 0) { chmodSync(locked, 0o500); cases.push([locked, 'folder-not-writable']); }
  }
  for (const [path, code] of cases) assert.deepEqual([(await s.post('destination', { to: 'folder', path, senha: PASSWORD })).d.code, code], [code, code], path);
  assert.deepEqual(s.env(), { BACKUP_CHAVE: KEY });
  const r = await s.post('destination', { to: 'folder', path: ` ${s.disk} `, senha: PASSWORD });
  assert.deepEqual([r.status, r.d.destination, r.d.folder, r.d.onlyHere], [200, 'folder', s.disk, false]);
  assert.equal((await s.idle()).lastRun.ok, true);
  assert.equal(readdirSync(s.disk).filter((n) => n.endsWith('.tgz.gbb')).length, 1);
  assert.equal(readdirSync(s.disk).length, 1, 'the write test leaves nothing');

  // Unplugged and plugged back in.
  const { lastGood } = await s.read(), away = join(s.base, 'away');
  renameSync(s.disk, away);
  await s.post('run', {});
  const gone = await s.idle();
  assert.deepEqual([gone.lastRun.ok, gone.lastRun.reason, gone.lastGood, existsSync(s.disk)], [false, 'folder-not-found', lastGood, false]);
  assert.ok((await s.ask('/api/avisos')).d.avisos.some((a) => a.titulo === 'O backup de hoje falhou.'));
  renameSync(away, s.disk);
  await s.post('run', {});
  assert.equal((await s.idle()).lastRun.ok, true);
});

test('the password comes first: without it, wrong or after too many tries nothing changes, nothing shows and the service is not asked', async (t) => {
  const s = await start(t);
  for (const senha of [undefined, 'wrong', [PASSWORD]]) for (const [path, body] of [['destination', CLOUD], ['destination', { to: 'here' }], ['key', {}]]) {
    const r = await s.post(path, { ...body, senha });
    assert.equal(r.status, 403); assert.deepEqual(Object.keys(r.d), ['erro']);
    if (path === 'key') await s.post('key', { senha: PASSWORD }); // the right one starts the count again
  }
  assert.deepEqual([s.s3.asked, s.env(), s.copies.length], [[], { BACKUP_CHAVE: KEY }, 0]);
  const key = await s.post('key', { senha: PASSWORD });
  assert.deepEqual([key.d, key.cache], [{ key: KEY }, 'no-store']);
  for (let i = 0; i < 12; i++) await s.post('key', { senha: 'wrong' });
  for (const [path, body] of [['key', {}], ['destination', CLOUD]]) assert.equal((await s.post(path, { ...body, senha: PASSWORD })).status, 429);
  assert.deepEqual(s.s3.asked, []);
});

test('without a password, the one typed here becomes the person\'s, and an installation without a key gets one', async (t) => {
  const p = await withoutPassword(t), ana = await p.entrar();
  const read = async () => JSON.parse((await p.pedir('/api/backup', { cabecalhos: { cookie: ana.cookie } })).texto);
  assert.equal((await read()).noPassword, true);
  assert.equal((await ana.post('/api/backup/key', { senha: 'short' })).status, 400);
  assert.deepEqual([lerSenhas(p.raiz), lerVariaveis(p.raiz)], [{}, {}]);
  const { status, d } = await ana.post('/api/backup/key', { senha: PASSWORD });
  assert.equal(status, 200);
  assert.equal(Buffer.from(d.key, 'base64').length, 32);
  assert.deepEqual([lerVariaveis(p.raiz), (await read()).noPassword], [{ BACKUP_CHAVE: d.key }, false]);
  assert.equal((await ana.post('/api/backup/key', { senha: PASSWORD })).d.key, d.key);
});

test('only the owner, from our own page', async (t) => {
  const s = await start(t);
  for (const path of ['destination', 'run', 'key']) {
    assert.equal((await s.post(path, CLOUD, { 'x-painel-csrf': 'another' })).status, 403, path);
    assert.equal((await s.post(path, CLOUD, { origin: 'https://bad.example' })).status, 403, path);
    assert.equal((await s.ask(`/api/backup/${path}`)).status, 405, path);
  }
  writeFileSync(arquivoPessoas(s.raiz), JSON.stringify({ gustavo: { dono: true }, ana: {} }));
  assert.equal((await s.ask('/api/backup')).status, 401);
  for (const path of ['destination', 'run', 'key']) assert.equal((await s.post(path, CLOUD)).status, 401, path);
  assert.deepEqual([s.s3.asked, s.copies.length, s.env()], [[], 0, { BACKUP_CHAVE: KEY }]);
});

test('one copy at a time: a second click finds it running, and a new destination gets its own when that one ends', async (t) => {
  const ends = [], s = await start(t, { run: () => new Promise((ok) => ends.push(ok)) });
  assert.deepEqual((await s.post('run', {})).d, { started: true });
  const again = (await s.post('run', {})).d;
  assert.deepEqual([again.started, again.running.step, (await s.read()).running], [false, 'copying', again.running]);
  assert.equal(ends.length, 1);
  assert.equal((await s.post('destination', { to: 'folder', path: s.disk, senha: PASSWORD })).status, 200);
  assert.equal(ends.length, 2);
  // Both died without a word: the screen says it failed, and the next one starts.
  for (const end of ends) end();
  const after = await s.idle();
  assert.deepEqual([after.lastRun.ok, after.lastRun.reason], [false, 'other']);
  assert.equal((await s.post('run', {})).d.started, true);
  ends[2]();
});

test('the button runs the real command, in another process and with what the .env says now', { skip: process.platform === 'win32' }, async (t) => {
  const s = await start(t, { run: null, envFile: '' });
  const spy = join(s.base, 'spy.cjs'), seen = join(s.base, 'seen.json');
  writeFileSync(spy, `require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(Object.keys(process.env).filter((n) => n.startsWith('BACKUP_'))));`);
  const env = { PATH: process.env.PATH, HOME: s.home, NODE_OPTIONS: `--require "${spy}"`, BACKUP_DESTINO: '/old', BACKUP_S3_ENDPOINT: 'https://old.example' };
  const { startBackup, readBackup } = await import('../../ops/operations/backup-control.mjs');
  assert.deepEqual(startBackup({ raiz: s.raiz, casa: s.home, ambiente: env }), { started: true });
  const now = await s.idle();
  assert.deepEqual([now.lastRun.ok, now.lastRun.cloud, now.folder], [true, 'off', s.standard]);
  assert.equal(readdirSync(s.standard).filter((n) => n.endsWith('.tgz.gbb')).length, 1);
  assert.equal(readBackup({ raiz: s.raiz, casa: s.home, ambiente: env }).destination, 'here');
  assert.deepEqual(JSON.parse(readFileSync(seen, 'utf8')), ['BACKUP_CHAVE'], 'what left the .env never reaches the other process');
});

test('in the container: no folder to choose, and a second copy of the day doesn\'t cover the first', async (t) => {
  const backups = mkdtempSync(join(tmpdir(), 'backups-')); t.after(() => rmSync(backups, { recursive: true, force: true }));
  const s = await start(t, { envFile: `BACKUP_DESTINO=${backups}\nBACKUP_CHAVE=${KEY}\n`, env: { BRAIN_SUPERVISOR: 'docker' }, client: {} });
  assert.deepEqual([(await s.read()).docker, (await s.read()).destination], [true, 'here']);
  assert.equal((await s.post('destination', { to: 'folder', path: s.disk, senha: PASSWORD })).d.code, 'other');
  for (let i = 0; i < 2; i++) { await s.post('run', {}); assert.equal((await s.idle()).lastRun.ok, true); }
  const [extra, first] = readdirSync(backups).sort();
  assert.match(extra, /^extra-/); assert.match(first, /\.tgz\.gbb$/);
  assert.deepEqual(readdirSync(join(backups, extra)), [first]);
});

test('an installation from before: shows the newest file of the folder and says nothing about the cloud; a server without any setting gets the standard folder', async (t) => {
  const old = await start(t, { envFile: `BACKUP_CHAVE=${KEY}\nBACKUP_S3_ENDPOINT=https://s3.example\nBACKUP_S3_BUCKET=copies\nBACKUP_S3_CHAVE=a\nBACKUP_S3_SEGREDO=b\n` });
  mkdirSync(old.standard);
  for (const n of ['openclaw-2026-10-08.tgz.gbb', 'openclaw-2026-10-09.tgz.gbb']) writeFileSync(join(old.standard, n), n);
  const seen = await old.read();
  assert.deepEqual([seen.cloud.sent, seen.onlyHere, seen.lastRun, seen.lastGood], [null, false, null, { at: Math.round(statSync(join(old.standard, 'openclaw-2026-10-09.tgz.gbb')).mtimeMs), bytes: 27 }]);

  // Its daily backup doesn't run until there is a folder, so no option is in use.
  const server = await start(t, { envFile: '', client: {} }), before = await server.read();
  assert.deepEqual([before.destination, before.onlyHere, before.folder], [null, false, server.standard]);
  assert.equal((await server.post('run', {})).d.started, true);
  assert.equal((await server.idle()).lastRun.ok, true);
  assert.deepEqual([server.env().BACKUP_DESTINO, (await server.read()).destination], [server.standard, 'here']);
});

test('the tab\'s links lead to a guide that exists, and to a title in it, in both languages', () => {
  for (const language of ['pt', 'en']) for (const address of Object.values(backupGuides(language))) {
    const [, file, title] = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/main\/(docs\/[\w/.-]+\.md)(?:#(\S+))?$/.exec(address);
    const titles = [...readFileSync(join(raizDoMotor(), file), 'utf8').matchAll(/^#+ (.+)$/gm)].map(([, t]) => t.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replaceAll(' ', '-'));
    if (title) assert.ok(titles.includes(title), address);
  }
});

test('the guide\'s commands can be pasted into zsh, which takes a typed # as part of the command', () => {
  for (const file of ['docs/backup.md', 'docs/en/backup.md']) {
    const blocks = [...readFileSync(join(raizDoMotor(), file), 'utf8').matchAll(/^( *)```sh\n([\s\S]*?)^\1```$/gm)];
    assert.ok(blocks.length >= 2, file);
    for (const [, , commands] of blocks) assert.doesNotMatch(commands, /(^|\s)#/m, file);
  }
});

test('the guide\'s commands stop at the question for the key: a line pasted after it would be taken as the key', () => {
  for (const file of ['docs/backup.md', 'docs/en/backup.md']) {
    const blocks = [...readFileSync(join(raizDoMotor(), file), 'utf8').matchAll(/^( *)```(?:sh|powershell)\n([\s\S]*?)^\1```$/gm)].map(([, , commands]) => commands.trim().split('\n'));
    const asks = (line) => /^\s*read\s|Read-Host/.test(line);
    assert.equal(blocks.flat().filter(asks).length, 2, `${file}: one for Mac and Linux, one for Windows`);
    for (const lines of blocks) assert.ok(!lines.slice(0, -1).some(asks), `${file}: ${lines.join(' | ')}`);
  }
});
