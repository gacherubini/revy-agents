// "Check now" of Settings › Updates. The version is a commit: a git checkout reads its own when the server starts, because a pull
// without a restart leaves the old code running; the image, which has no .git, brings it in REVY_COMMIT (Dockerfile). GitHub is asked only by `check`, on the owner's click: the README promises no telemetry.
// It downloads the published commits, without files (about 1 MB), and looks for ours here: the request never says which version
// this is, and a fork's commit is not mistaken for an old one.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ambienteGit } from '../../ops/claude-code/safe-git.mjs';
import { lerCliente } from '../../ops/common/client.mjs';
import { lerInstalacao, raizDoMotor } from '../../ops/common/roots.mjs';
import { lerJson } from '../../ops/common/util.mjs';

const REPO = 'https://github.com/gacherubini/revy-agents.git';
// What git needs to go out, and nothing of the person: without HOME there is no config, login or cookie to send along.
const FOR_NETWORK = ['PATH', 'SYSTEMROOT', 'TMPDIR', 'TEMP', 'TMP', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR'];
const networkEnv = (env) => ({
  ...Object.fromEntries(FOR_NETWORK.filter((k) => env[k] !== undefined).map((k) => [k, env[k]])),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_USER_AGENT: 'git/2', LC_ALL: 'C',
});

const git = (args, options) => new Promise((ok) => execFile('git', args, { maxBuffer: 32 * 1024 * 1024, windowsHide: true, ...options }, (e, stdout, stderr) => ok({ ok: !e, stdout, stderr })));

// What this computer's git trusts for HTTPS, and nothing else of its config. Git for Windows writes both in the system config when
// installed (schannel is how a company's certificate is accepted), and networkEnv leaves that config out.
async function tlsOptions(options) {
  const { stdout } = await git(['config', '-z', '--type=path', '--get-regexp', '^http\\.(sslbackend|sslcainfo|sslcapath|schannelusesslcainfo)$'], options);
  return stdout.split('\0').filter(Boolean).flatMap((pair) => ['-c', pair.replace('\n', '=')]);
}

// "<commit> <date>", from REVY_COMMIT or from git; null if it is anything else.
function parseBuild(text) {
  const [, commit, date] = /^([0-9a-f]{40}) (\S+)$/.exec(String(text ?? '').trim()) ?? [];
  return commit && !Number.isNaN(Date.parse(date)) ? { commit, date } : null;
}

export function createVersionCheck({ root, engine = raizDoMotor(), env = process.env, platform = process.platform, repo = REPO, timeoutMs = 15_000 }) {
  const isCheckout = () => existsSync(join(engine, '.git'));
  async function onDisk() {
    if (!isCheckout()) return parseBuild(env.REVY_COMMIT);
    return parseBuild((await git(['log', '-1', '--format=%H %cI'], { cwd: engine, env: ambienteGit({}, env), timeout: 5000 })).stdout);
  }
  const started = onDisk();
  // What is running: the commit the server started with, or the one on disk if the automatic deploy brought it and saw that the
  // dashboard needed no restart (ops/operations/deploy.mjs notes it).
  async function build() {
    const [mine, disk] = await Promise.all([started, onDisk()]);
    if (!disk || disk.commit === mine?.commit) return mine;
    const deploy = lerJson(join(engine, '.git', 'brain-deploy.json'));
    return deploy?.motor === disk.commit && !deploy.caidos?.includes('painel') ? disk : mine;
  }
  // How this installation updates: the command, and the branch or tag it follows.
  function installation() {
    // The public gets only what the owner released: the `estavel` tag (.github/workflows/release.yml).
    if (env.BRAIN_SUPERVISOR === 'desktop') return { kind: 'app', command: null, follows: 'estavel' };
    // `registry`: the image is built elsewhere (REVY_IMAGEM), and update.sh only downloads it. image.yml builds it from main.
    if (!isCheckout()) {
      const local = ['', 'revy:local'].includes(env.REVY_IMAGEM ?? '');
      return { kind: local ? 'docker' : 'registry', command: 'ops/docker/update.sh', follows: local ? 'estavel' : 'main' };
    }
    if (lerInstalacao({ motor: engine })) return { kind: 'local', command: 'node ops/operations/install.mjs --atualizar', follows: 'estavel' };
    const { canalMotor, prefixoUnits } = lerCliente(root);
    if (platform === 'linux') return { kind: 'server', command: `systemctl --user start ${prefixoUnits}deploy.service`, follows: canalMotor };
    return { kind: 'checkout', command: 'git pull', follows: canalMotor };
  }
  // The published commits, newest first, or why they did not come.
  async function published(follows) {
    const folder = await mkdtemp(join(tmpdir(), 'revy-version-'));
    try {
      const options = { cwd: folder, env: networkEnv(env), timeout: timeoutMs };
      const tls = await tlsOptions({ ...options, env });
      const clone = await git([...tls, 'clone', '-q', '--bare', '--filter=tree:0', '--single-branch', '--no-tags', '--branch', follows, repo, 'repo'], options);
      if (/Remote branch .* not found/.test(clone.stderr)) return { state: 'unknown', reason: 'no-release' };
      if (!clone.ok) return { state: 'unavailable', reason: /returned error: \d|could not read Username/.test(clone.stderr) ? 'refused' : 'offline' };
      const log = await git(['--git-dir=repo', 'log', '--format=%H %cI', 'HEAD'], options);
      const commits = log.stdout.trim().split('\n').map(parseBuild);
      return log.ok && commits[0] ? { commits } : { state: 'unavailable', reason: 'offline' };
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }).catch(() => {});
    }
  }
  // state: current, behind, unavailable (GitHub did not answer) or unknown (it answered, or there was no use asking, and it can't tell).
  async function ask() {
    const mine = await build(), { kind, command, follows } = installation(), base = { build: mine, kind, command };
    if (!mine) return { ...base, state: 'unknown', reason: 'no-build' };
    const { commits, ...failed } = await published(follows);
    if (!commits) return { ...base, ...failed };
    if (commits[0].commit === mine.commit) return { ...base, state: 'current' };
    if (commits.some((c) => c?.commit === mine.commit)) {
      // The new code is already here: --atualizar would find nothing to do and restart nothing.
      const pulled = kind === 'local' && (await onDisk())?.commit === commits[0].commit;
      return { ...base, state: 'behind', latest: commits[0].date, ...(pulled && { command: 'node ops/operations/service.mjs reiniciar gateway painel' }) };
    }
    return { ...base, state: 'unknown', reason: 'not-published' };
  }
  let asking = null; // checks at the same time share one download
  return { build, check: () => asking ??= ask().finally(() => { asking = null; }) };
}
