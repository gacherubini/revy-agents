// "Check now" of Settings › Updates: a made-up GitHub (a local repository, or a server that refuses), never the real one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVersionCheck } from './version-check.mjs';

const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const stamp = (cwd) => run(cwd, 'log', '-1', '--format=%H %cI');
async function folder(t) {
  const f = await mkdtemp(join(tmpdir(), 'version-')); t.after(() => rm(f, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return f;
}
// `github`: three commits on main, `estavel` on the second. `engine`: an engine folder without .git, as in the image.
async function scene(t, { env = {}, client = {} } = {}) {
  const base = await folder(t), github = join(base, 'github'), engine = join(base, 'engine'), root = join(base, 'workspace');
  for (const d of [github, engine, join(root, 'config')]) await mkdir(d, { recursive: true });
  await writeFile(join(root, 'config', 'cliente.json'), JSON.stringify(client));
  run(github, 'init', '-q', '-b', 'main');
  const stamps = [];
  for (const n of [1, 2, 3]) { run(github, 'commit', '-q', '--allow-empty', '-m', `c${n}`); stamps.push(stamp(github)); if (n === 2) run(github, 'tag', 'estavel'); }
  const start = (more = {}) => createVersionCheck({ root, engine, repo: github, env: { ...process.env, ...env, ...more.env }, ...more.options });
  return { base, github, engine, root, stamps, start, check: (more) => start(more).check() };
}
const docker = (stamp) => ({ env: { BRAIN_SUPERVISOR: 'docker', REVY_COMMIT: stamp } });
// A GitHub that counts the requests and answers with `status`; `null` never answers.
async function fakeGithub(t, status) {
  const asked = [];
  const s = createServer((q, r) => { asked.push({ url: q.url, headers: q.headers }); if (status) { r.statusCode = status; r.end(); } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); t.after(() => { s.closeAllConnections(); return new Promise((ok) => s.close(ok)); });
  return { asked, repo: `http://127.0.0.1:${s.address().port}/owner/repo` };
}

test('image on the public version: up to date, even with main ahead', async (t) => {
  const { stamps, check } = await scene(t);
  const r = await check(docker(stamps[1]));
  assert.equal(r.state, 'current'); assert.equal(r.build.commit, stamps[1].slice(0, 40));
});

test('image behind: says the date of the new one and the Docker command', async (t) => {
  const { stamps, check } = await scene(t);
  const r = await check(docker(stamps[0]));
  assert.deepEqual([r.state, r.kind, r.command, r.latest], ['behind', 'docker', 'ops/docker/update.sh', stamps[1].slice(41)]);
});

test('the app and a locally built image follow estavel; the ready-made image follows main', async (t) => {
  const { stamps, check } = await scene(t);
  const app = (stamp) => check({ env: { BRAIN_SUPERVISOR: 'desktop', REVY_COMMIT: stamp } });
  assert.equal((await app(stamps[1])).state, 'current');
  assert.deepEqual([(await app(stamps[0])).state, (await app(stamps[0])).latest], ['behind', stamps[1].slice(41)]);
  for (const image of ['', 'revy:local']) assert.equal((await check({ env: { ...docker(stamps[1]).env, REVY_IMAGEM: image } })).state, 'current', image);
  const registry = (stamp) => check({ env: { ...docker(stamp).env, REVY_IMAGEM: 'registry.example/revy:latest' } });
  assert.equal((await registry(stamps[2])).state, 'current');
  assert.equal((await registry(stamps[1])).state, 'behind');
});

test('no internet, GitHub refusing or silent: could not check, each with its reason', async (t) => {
  const { stamps, check } = await scene(t);
  const off = await check({ ...docker(stamps[0]), options: { repo: 'http://127.0.0.1:9/owner/repo' } });
  assert.deepEqual([off.state, off.reason], ['unavailable', 'offline']);
  for (const status of [429, 403, 503]) {
    const { repo } = await fakeGithub(t, status), r = await check({ ...docker(stamps[0]), options: { repo } });
    assert.deepEqual([r.state, r.reason], ['unavailable', 'refused'], String(status));
  }
  const mute = await fakeGithub(t, null), start = Date.now();
  const r = await check({ ...docker(stamps[0]), options: { repo: mute.repo, timeoutMs: 400 } });
  assert.deepEqual([r.state, r.reason], ['unavailable', 'offline']); assert.ok(Date.now() - start < 5000);
});

test('image without the commit, or with a broken one: can\'t tell, and GitHub is not asked', async (t) => {
  const { check } = await scene(t), { asked, repo } = await fakeGithub(t, 500);
  for (const stamp of ['', 'abc123', `${'z'.repeat(40)} 2026-12-01T00:00:00Z`, `${'a'.repeat(40)} yesterday`]) {
    const r = await check({ ...docker(stamp), options: { repo } });
    assert.deepEqual([r.state, r.reason, r.build, r.command], ['unknown', 'no-build', null, 'ops/docker/update.sh'], stamp);
  }
  const app = await check({ env: { BRAIN_SUPERVISOR: 'desktop', REVY_COMMIT: '' }, options: { repo } });
  assert.deepEqual([app.state, app.kind, app.command], ['unknown', 'app', null]);
  assert.deepEqual(asked, []);
});

test('a commit GitHub does not have is "can\'t tell", not behind', async (t) => {
  const { base, github, check } = await scene(t), fork = join(base, 'fork');
  run(base, 'clone', '-q', github, fork); run(fork, 'commit', '-q', '--allow-empty', '-m', 'mine');
  const r = await check(docker(stamp(fork)));
  assert.deepEqual([r.state, r.reason], ['unknown', 'not-published']);
});

test('the request says nothing about the installation or the person, and leaves nothing on disk', async (t) => {
  const { stamps, base, check } = await scene(t), { asked, repo } = await fakeGithub(t, 429);
  const temp = join(base, 'tmp'), before = process.env.TMPDIR; await mkdir(temp);
  process.env.TMPDIR = temp; t.after(() => { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before; });
  await writeFile(join(base, '.gitconfig'), `[http]\n\textraHeader = "X-Person: someone"\n[user]\n\temail = someone@example.com\n`);
  await check({ env: { ...docker(stamps[0]).env, HOME: base, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR', GIT_HTTP_USER_AGENT: 'someone' }, options: { repo } });
  assert.ok(asked.length);
  for (const { url, headers } of asked) {
    assert.equal(url, '/owner/repo/info/refs?service=git-upload-pack');
    assert.deepEqual(Object.keys(headers).filter((h) => !['host', 'user-agent', 'accept', 'accept-encoding', 'pragma', 'git-protocol', 'connection'].includes(h)), []);
    assert.equal(headers['user-agent'], 'git/2');
    assert.ok(!JSON.stringify([url, headers]).includes(stamps[0].slice(0, 7)));
  }
  assert.deepEqual(await readdir(temp), []);
});

test('a git checkout reads its own commit; the command and what it follows change with the installation', async (t) => {
  const { base, github, check } = await scene(t, { client: { canalMotor: 'main', prefixoUnits: 'acme-' } }), engine = join(base, 'checkout');
  run(base, 'clone', '-q', github, engine);
  const at = (platform, commit) => { run(engine, 'checkout', '-q', '--detach', commit); return check({ env: { BRAIN_SUPERVISOR: '', REVY_COMMIT: '' }, options: { engine, platform } }); };
  assert.equal((await at('linux', 'main')).state, 'current');
  const server = await at('linux', 'main~2');
  assert.deepEqual([server.state, server.command], ['behind', 'systemctl --user start acme-deploy.service']);
  assert.equal((await at('darwin', 'main~2')).command, 'git pull');
  // Installed on someone's computer: follows the `estavel` tag, whatever main has.
  await mkdir(join(engine, 'estado')); await writeFile(join(engine, 'estado', 'instalacao.json'), JSON.stringify({ workspace: base }));
  assert.equal((await at('linux', 'estavel')).state, 'current');
  const local = await at('linux', 'estavel~1');
  assert.deepEqual([local.state, local.command], ['behind', 'node ops/operations/install.mjs --atualizar']);
  run(github, 'tag', '-d', 'estavel');
  const none = await at('linux', 'main');
  assert.deepEqual([none.state, none.reason], ['unknown', 'no-release']);
});

test('a pull without a restart does not turn the old code into the newest', async (t) => {
  const { base, github, stamps, start } = await scene(t, { client: { canalMotor: 'main', prefixoUnits: 'acme-' } }), engine = join(base, 'checkout');
  run(base, 'clone', '-q', github, engine); run(engine, 'checkout', '-q', '--detach', 'main~2');
  const env = { BRAIN_SUPERVISOR: '', REVY_COMMIT: '' };
  const mac = start({ env, options: { engine, platform: 'darwin' } }), linux = start({ env, options: { engine, platform: 'linux' } });
  for (const v of [mac, linux]) assert.equal((await v.build()).commit, stamps[0].slice(0, 40));
  run(engine, 'checkout', '-q', '--detach', 'main');
  const r = await mac.check();
  assert.deepEqual([r.state, r.kind, r.command, r.build.commit], ['behind', 'checkout', 'git pull', stamps[0].slice(0, 40)]);
  // The automatic deploy brought it and found nothing to restart (only docs or screens, read from disk): it is the new one.
  const note = (state) => writeFile(join(engine, '.git', 'brain-deploy.json'), JSON.stringify(state)), motor = stamps[2].slice(0, 40);
  assert.equal((await linux.check()).state, 'behind');
  await note({ motor }); assert.equal((await linux.check()).state, 'current');
  await note({ motor, caidos: ['painel'] }); assert.equal((await linux.check()).state, 'behind');
  // Installed on a computer: the update finds the code already there and restarts nothing, so the command is the restart.
  run(github, 'tag', '-f', 'estavel', 'main'); await rm(join(engine, '.git', 'brain-deploy.json'));
  await mkdir(join(engine, 'estado')); await writeFile(join(engine, 'estado', 'instalacao.json'), JSON.stringify({ workspace: base }));
  const local = await linux.check();
  assert.deepEqual([local.state, local.command], ['behind', 'node ops/operations/service.mjs reiniciar gateway painel']);
});

test('checks at the same time share one download; the next one asks again', async (t) => {
  const { stamps, start } = await scene(t), { asked, repo } = await fakeGithub(t, 429);
  const v = start({ ...docker(stamps[0]), options: { repo } });
  const [a, b] = await Promise.all([v.check(), v.check(), v.check()]);
  assert.deepEqual([a.reason, b.reason], ['refused', 'refused']); assert.equal(asked.length, 1);
  await v.check(); assert.equal(asked.length, 2);
});

test('image from a registry: has its own kind, and update.sh is not said to record the version', async (t) => {
  const { stamps, check } = await scene(t);
  const at = (stamp, image) => check({ env: { ...docker(stamp).env, REVY_IMAGEM: image } });
  assert.deepEqual([(await at('', 'registry.example/revy:latest')).kind, (await at('', 'registry.example/revy:latest')).command], ['registry', 'ops/docker/update.sh']);
  assert.equal((await at(stamps[0], 'registry.example/revy:latest')).state, 'behind');
  for (const image of ['', 'revy:local']) assert.equal((await at('', image)).kind, 'docker');
});

test('of the git config, only what trusts the server goes along', async (t) => {
  const { base, stamps, check } = await scene(t), { asked, repo } = await fakeGithub(t, 429), system = join(base, 'system.gitconfig');
  await writeFile(system, '[http]\n\tsslBackend = no-such-backend\n\textraHeader = "X-Person: someone"\n');
  const r = await check({ env: { ...docker(stamps[0]).env, GIT_CONFIG_SYSTEM: system, GIT_CONFIG_NOSYSTEM: '0' }, options: { repo } });
  // The backend that does not exist makes git stop before asking: proof that it was read from the system config.
  assert.deepEqual([r.state, asked.length], ['unavailable', 0]);
  await writeFile(system, '[http]\n\tsslCAInfo = ~/company.pem\n\textraHeader = "X-Person: someone"\n');
  await check({ env: { ...docker(stamps[0]).env, HOME: base, GIT_CONFIG_SYSTEM: system, GIT_CONFIG_NOSYSTEM: '0' }, options: { repo } });
  assert.equal(asked.length, 1); assert.equal(asked[0].headers['x-person'], undefined);
});
