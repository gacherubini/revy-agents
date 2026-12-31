import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarCiclo, argumentosDoPush, argumentosDoPushNaPadrao } from './cycle.mjs';
import { executar } from './proc.mjs';

// A card task's branch gets its short English name right before its first push to GitHub.
const IDENTIDADES = JSON.stringify({ padrao: { nome: 'gustavocardoso', email: 'gustavo@exemplo.invalid' } });
const CONVERSA = '7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f';
const NOME = 'long-chats-no-limit';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
function repo(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 'g@x.invalid'); git(dir, 'config', 'user.name', 'g'); git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'a.txt'), 'um'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
}
function montar(t, cliente = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'ciclo-task-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const raiz = join(tmp, 'brain'), reposDir = join(tmp, 'repos'), dir = join(reposDir, 'app'), origem = join(tmp, 'origin.git');
  repo(raiz); writeFileSync(join(raiz, '.gitignore'), 'estado/\n.claude/worktrees/\n');
  mkdirSync(join(raiz, 'config')); writeFileSync(join(raiz, 'config', 'identidade-git.json'), IDENTIDADES); writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify(cliente));
  git(raiz, 'add', '-A'); git(raiz, 'commit', '-q', '-m', 'config');
  mkdirSync(origem); git(origem, 'init', '-q', '--bare', '-b', 'main');
  repo(dir); git(dir, 'remote', 'add', 'origin', origem); git(dir, 'push', '-q', 'origin', 'main');
  return { tmp, raiz, reposDir, dir, origem };
}
// Real git against a local bare origin; gh is fake. `falhar(args)` makes a git call fail.
async function entregar(t, { nomeBranch, card = 53, cliente, antes, falhar = () => false, protegidas = '' } = {}) {
  const c = montar(t, cliente);
  const chamadas = [];
  const exe = async (cmd, args, o) => {
    chamadas.push([cmd, ...args]);
    if (cmd === 'gh') {
      if (args[0] === 'api') return { status: 0, stdout: protegidas, stderr: '' };
      if (args[1] === 'list') return { status: 0, stdout: '', stderr: '' };
      if (args[1] === 'view') return { status: 0, stdout: '{"state":"OPEN"}', stderr: '' };
      return { status: 0, stdout: 'https://github.com/acme/app/pull/1\n', stderr: '' };
    }
    if (falhar(args)) return { status: 1, stdout: '', stderr: 'falhou de propósito' };
    return executar(cmd, args, o);
  };
  const cl = criarCiclo({ raiz: c.raiz, reposDir: c.reposDir, executar: exe, verificarDestino: async () => ({ ok: true, slug: 'acme/app' }), conferirPR: async () => ({ ok: true }) });
  const p = await cl.preparar({ conversa: CONVERSA, repo: { nome: 'app', slug: 'acme/app' }, titulo: 'card', card, nomeBranch });
  const arquivo = join(c.raiz, 'estado', 'claude-code', `${CONVERSA}.json`);
  if (antes) {
    const e = JSON.parse(readFileSync(arquivo, 'utf8'));
    antes({ ...c, p, e });
    writeFileSync(arquivo, JSON.stringify(e));
  }
  writeFileSync(join(p.cwd, 'm.txt'), '1');
  const r = await cl.entregarCard({ conversa: CONVERSA, titulo: 'Add m', corpo: 'corpo' });
  const push = chamadas.find((a) => a[0] === 'git' && a.includes('push') && !a.includes('lfs'));
  const renomeou = chamadas.some((a) => a[0] === 'git' && a.includes('branch') && a.includes('-m'));
  return { ...c, r, p, push, chamadas, renomeou, cl, arquivo, estado: cl.estadoDe(CONVERSA) };
}
const refspec = (nome, remota = nome) => `refs/heads/${nome}:refs/heads/${remota}`;

test('task branch: the Grill name replaces the branch before the first push', async (t) => {
  const x = await entregar(t, { nomeBranch: NOME });
  assert.ok(x.r.pr, JSON.stringify(x.r));
  assert.equal(x.push.at(-1), refspec(NOME));
  assert.equal(x.estado.branch, NOME);
  assert.equal(git(x.p.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), NOME, 'the worktree is on the renamed branch');
  assert.equal(git(x.origem, 'rev-parse', NOME), git(x.p.cwd, 'rev-parse', 'HEAD'));
  const criar = x.chamadas.find((a) => a[0] === 'gh' && a.includes('create'));
  assert.equal(criar[criar.indexOf('--head') + 1], NOME);
});

test('task branch: after the rename, the next stage and the stale cleanup follow the new branch, deleting no branch', async (t) => {
  const x = await entregar(t, { nomeBranch: NOME });
  const prepara = () => x.cl.preparar({ conversa: CONVERSA, repo: { nome: 'app', slug: 'acme/app' }, titulo: 'card', card: 53, nomeBranch: NOME, etapa: 'dev' });
  const deNovo = await prepara();
  assert.equal(deNovo.cwd, x.p.cwd, 'same worktree');
  assert.equal(git(deNovo.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), NOME);
  const e = JSON.parse(readFileSync(x.arquivo, 'utf8')); e.ultima = 0; writeFileSync(x.arquivo, JSON.stringify(e));
  assert.deepEqual(await x.cl.limparParadas(), [x.p.cwd]);
  assert.equal(git(x.dir, 'branch', '--list', NOME), NOME, 'the cleanup keeps the branch');
  assert.ok(!x.chamadas.some((a) => a.includes('branch') && (a.includes('-D') || a.includes('-d') || a.includes('--delete'))), 'no branch deleted');
  const volta = await prepara();
  assert.equal(git(volta.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), NOME, 'resuming recreates the worktree on the new branch');
  assert.equal(x.cl.estadoDe(CONVERSA).branch, NOME);
});

test('task branch: without a name, task-<card number>', async (t) => {
  const x = await entregar(t, { card: 53 });
  assert.equal(x.push.at(-1), refspec('task-53'));
  assert.equal(x.estado.branch, 'task-53');
});

test('task branch: a name taken locally, in remote refs or on origin gets -2, -3', async (t) => {
  const x = await entregar(t, { nomeBranch: NOME, antes: ({ dir, origem }) => { git(dir, 'branch', NOME); git(origem, 'branch', `${NOME}-2`, 'main'); } });
  assert.equal(x.push.at(-1), refspec(`${NOME}-3`));
  const y = await entregar(t, { nomeBranch: NOME, antes: ({ dir }) => git(dir, 'update-ref', `refs/remotes/upstream/${NOME}`, 'HEAD') });
  assert.equal(y.push.at(-1), refspec(`${NOME}-2`), 'known remote ref');
});

test('task branch: protected names get a suffix (fixed list, default branch, GitHub protected)', async (t) => {
  assert.equal((await entregar(t, { nomeBranch: 'main' })).push.at(-1), refspec('main-2'));
  assert.equal((await entregar(t, { nomeBranch: 'trunk' })).push.at(-1), refspec('trunk-2'));
  assert.equal((await entregar(t, { nomeBranch: NOME, protegidas: `${NOME}\n` })).push.at(-1), refspec(`${NOME}-2`));
});

test('task branch: already on GitHub (pr, prAberta, branchRemota, branch on origin) keeps its name', async (t) => {
  const casos = {
    pr: ({ e }) => { e.pr = { numero: 9, head: e.branch, url: 'https://github.com/acme/app/pull/9' }; },
    prAberta: ({ e }) => { e.prAberta = 'https://github.com/acme/app/pull/9'; },
    branchRemota: ({ e }) => { e.branchRemota = 'feat/x'; },
    'branch on origin': ({ origem, p }) => git(origem, 'branch', p.branch, 'main'),
  };
  for (const [rotulo, antes] of Object.entries(casos)) {
    const x = await entregar(t, { nomeBranch: NOME, antes });
    assert.equal(x.renomeou, false, rotulo);
    assert.equal(x.push.at(-1), refspec(x.p.branch, rotulo === 'branchRemota' ? 'feat/x' : x.p.branch), rotulo);
    assert.equal(x.estado.branch, x.p.branch, rotulo);
  }
});

test('task branch: rename failing pushes the old name, without force or deleting a branch', async (t) => {
  const x = await entregar(t, { nomeBranch: NOME, falhar: (args) => args.includes('branch') && args.includes('-m') });
  assert.ok(x.r.pr, JSON.stringify(x.r));
  assert.equal(x.push.at(-1), refspec(x.p.branch));
  assert.equal(x.estado.branch, x.p.branch);
  assert.ok(!x.chamadas.some((a) => a.some((v) => /^(-f|--force|\+)/.test(v))), 'no force');
  assert.ok(!x.chamadas.some((a) => a.includes('branch') && (a.includes('-D') || a.includes('-d') || a.includes('--delete'))), 'no branch deleted');
});

test('task branch: prefixoBranch other than claude goes in front; claude does not', async (t) => {
  assert.equal((await entregar(t, { nomeBranch: NOME, cliente: { prefixoBranch: 'gustavocardoso' } })).push.at(-1), refspec(`gustavocardoso/${NOME}`));
  assert.equal((await entregar(t, { nomeBranch: NOME, cliente: { prefixoBranch: 'claude' } })).push.at(-1), refspec(NOME));
});

test('task branch: argumentosDoPush accepts a slash-less local name and still refuses bad ones', () => {
  assert.deepEqual(argumentosDoPush({ local: NOME, remota: NOME, padrao: 'main' }), ['push', '--no-verify', '-u', 'origin', refspec(NOME)]);
  assert.deepEqual(argumentosDoPushNaPadrao({ local: NOME, padrao: 'main' }).at(-1), refspec(NOME, 'main'));
  for (const ruim of ['a..b', 'a b', 'a:b', '-x', '-f', 'main', 'trunk', 'A-b', 'a--b', '', 'a-'])
    assert.throws(() => argumentosDoPush({ local: ruim, remota: NOME, padrao: 'main' }), /inválida/, ruim);
  assert.throws(() => argumentosDoPush({ local: NOME, remota: 'main', padrao: 'main' }), /protegida/);
});
