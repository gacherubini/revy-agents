// The draft PR of a card that tests on GitHub. Real git with a local origin; `gh` is fake.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { criarCiclo } from "./cycle.mjs";
import { executar } from "./proc.mjs";

const CONVERSA = "7d4c1f0e-8a52-4b7e-9d3a-1c2b3a4d5e6f", URL_DA_PR = "https://github.com/acme/app/pull/1";
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const save = (dir, files) => { for (const [n, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, n)), { recursive: true }); writeFileSync(join(dir, n), c); } };
const author = (dir) => { for (const [k, v] of [["user.email", "g@x.invalid"], ["user.name", "g"], ["commit.gpgsign", "false"]]) git(dir, "config", k, v); };

async function world(t, view = { state: "OPEN", isDraft: true }) {
  const tmp = mkdtempSync(join(tmpdir(), "draft-")), raiz = join(tmp, "brain"), reposDir = join(tmp, "repos"), origin = join(tmp, "origin.git"), work = join(tmp, "work");
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const p of [raiz, reposDir, origin, work]) mkdirSync(p);
  git(raiz, "init", "-qb", "main"); author(raiz);
  save(raiz, { ".gitignore": "estado/\n", "config/identidade-git.json": JSON.stringify({ padrao: { nome: "dona", email: "dona@x.invalid" } }), "config/cliente.json": "{}" });
  git(raiz, "add", "-A"); git(raiz, "commit", "-qm", "base");
  git(origin, "init", "-q", "--bare", "-b", "main");
  git(work, "init", "-qb", "main"); author(work);
  save(work, { "a.js": "1\n", ".github/workflows/ci.yml": "on: pull_request\n", ".github/workflows/README.md": "x" });
  git(work, "add", "-A"); git(work, "commit", "-qm", "base"); git(work, "remote", "add", "origin", origin); git(work, "push", "-q", "origin", "main");
  git(tmp, "clone", "-q", origin, join(reposDir, "acme--app"));
  const gh = [], state = { view, fail: null };
  const cycle = criarCiclo({ raiz, reposDir, pausaTrava: 0, tentativasTrava: 1, verificarDestino: async () => ({ ok: true, slug: "acme/app" }), executar: async (cmd, args, o) => {
    if (cmd !== "gh") return executar(cmd, args, o);
    gh.push(args);
    if (args[1] === state.fail) return { status: 1, stdout: "", stderr: "HTTP 500" };
    return { status: 0, stderr: "", stdout: args[1] === "view" ? JSON.stringify(state.view) : args[1] === "list" ? "" : `${URL_DA_PR}\n` };
  } });
  const p = await cycle.preparar({ conversa: CONVERSA, repo: { nome: "acme--app", slug: "acme/app" }, titulo: "start", card: 1 });
  const deliver = (extra) => cycle.entregarCard({ conversa: CONVERSA, titulo: "Add b", corpo: "body", ...extra });
  // The card branch takes task-<card> on its first push.
  return { cycle, cwd: p.cwd, branch: "task-1", origin, gh, state, deliver, of: (verb) => gh.filter((a) => a[1] === verb) };
}

test("draft: opens the PR as a draft; the next push goes to the same one and leaves its text alone", async (t) => {
  const w = await world(t);
  save(w.cwd, { "b.js": "1\n" });
  assert.deepEqual(await w.deliver({ draft: true }), { pr: URL_DA_PR });
  assert.ok(w.of("create")[0].includes("--draft"));
  save(w.cwd, { "b.js": "2\n" });
  assert.deepEqual(await w.deliver({ draft: true }), { pr: URL_DA_PR });
  assert.deepEqual([w.of("create").length, w.of("edit").length], [1, 0]);
  assert.equal(git(w.origin, "show", `${w.branch}:b.js`), "2");
  // Ready to deliver: the same PR gets the final text.
  assert.deepEqual(await w.deliver({ corpo: "final" }), { pr: URL_DA_PR });
  assert.equal(w.of("create").length, 1);
  assert.ok(w.of("edit")[0].includes("final"));
});

test("without draft, a card's PR opens ready, as before", async (t) => {
  const w = await world(t);
  save(w.cwd, { "b.js": "1\n" });
  await w.deliver();
  assert.equal(w.of("create")[0].includes("--draft"), false);
});

test("markReady and closeDraft act only on the PR this card opened", async (t) => {
  const w = await world(t);
  assert.ok((await w.cycle.markReady({ conversa: CONVERSA })).erro);
  assert.ok((await w.cycle.closeDraft({ conversa: CONVERSA })).erro);
  assert.equal(w.gh.length, 0);
  save(w.cwd, { "b.js": "1\n" });
  await w.deliver({ draft: true });
  assert.deepEqual(await w.cycle.markReady({ conversa: CONVERSA }), { ok: true });
  assert.deepEqual(w.of("ready"), [["pr", "ready", URL_DA_PR, "--repo", "acme/app"]]);
  assert.deepEqual(await w.cycle.closeDraft({ conversa: CONVERSA }), { ok: true });
  assert.deepEqual(w.of("close"), [["pr", "close", URL_DA_PR, "--repo", "acme/app"]]);
  assert.equal(git(w.origin, "branch", "--list", w.branch).includes(w.branch), true, "the branch stays");
});

test("closeDraft leaves a ready, merged or unread PR alone", async (t) => {
  const w = await world(t);
  save(w.cwd, { "b.js": "1\n" });
  await w.deliver({ draft: true });
  for (const view of [{ state: "OPEN", isDraft: false }, { state: "MERGED", isDraft: true }, { state: "CLOSED", isDraft: true }]) {
    w.state.view = view;
    assert.ok((await w.cycle.closeDraft({ conversa: CONVERSA })).erro);
  }
  w.state.fail = "view";
  assert.ok((await w.cycle.closeDraft({ conversa: CONVERSA })).erro);
  assert.equal(w.of("close").length, 0);
  w.state.fail = "ready";
  assert.match((await w.cycle.markReady({ conversa: CONVERSA })).erro, /HTTP 500/);
});

test("workflowFiles reads the default branch on origin, not what the card changed", async (t) => {
  const w = await world(t);
  save(w.cwd, { ".github/workflows/mine.yml": "on: pull_request\n", ".github/workflows/ci.yml": "on: push\n" });
  await w.deliver({ draft: true });
  assert.deepEqual(await w.cycle.workflowFiles({ conversa: CONVERSA }), [{ path: ".github/workflows/ci.yml", text: "on: pull_request\n" }]);
  assert.deepEqual(await w.cycle.workflowFiles({ conversa: "7d4c1f0e-8a52-4b7e-9d3a-000000000000" }), []);
});
