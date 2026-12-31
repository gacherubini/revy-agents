import test from "node:test";
import { verdict } from "./github-check.mjs";
import assert from "node:assert/strict";
import { criarLeitorGitHub, numeroDaPR } from "./watchdog.mjs";
import { AMBIENTE_GIT } from "../claude-code/safe-git.mjs";

// fake gh: answers by arguments; keeps calls.
function falso(respostas) {
  const chamadas = [];
  const executar = async (cmd, args, opcoes = {}) => {
    chamadas.push({ cmd, args, opcoes });
    const chave = args.join(" ");
    const achou = Object.entries(respostas).find(([k]) => chave.includes(k));
    const r = achou ? achou[1] : { status: 1, stdout: "", stderr: "sem resposta" };
    return { stderr: "", ...r };
  };
  return { executar, chamadas };
}
const ok = (stdout) => ({ status: 0, stdout });
const SLUG = "gustavocardoso/x";

test("numeroDaPR reads slug and number, and refuses URL without /pull/", () => {
  assert.deepEqual(numeroDaPR("https://github.com/gustavocardoso/x/pull/12"), { slug: "gustavocardoso/x", numero: 12 });
  assert.equal(numeroDaPR("https://github.com/gustavocardoso/x/issues/12"), null);
  assert.equal(numeroDaPR(undefined), null);
});

test("quemSouEu keeps login 1 h", async () => {
  let t = 0;
  const { executar, chamadas } = falso({ "api user": ok("gustavocardoso\n") });
  const l = criarLeitorGitHub({ executar, agora: () => t });
  assert.equal(await l.quemSouEu(), "gustavocardoso");
  t = 3_599_000;
  assert.equal(await l.quemSouEu(), "gustavocardoso");
  assert.equal(chamadas.length, 1);
  t = 3_600_001;
  await l.quemSouEu();
  assert.equal(chamadas.length, 2);
});

test("quemSouEu returns null if gh fails", async () => {
  const l = criarLeitorGitHub({ executar: falso({}).executar });
  assert.equal(await l.quemSouEu(), null);
});

test("lerPR translates gh JSON; code 1 gives null", async () => {
  const { executar } = falso({ "pr view 12": ok('{"state":"OPEN","headRefOid":"abc","headRefName":"esteira/3-x"}') });
  const l = criarLeitorGitHub({ executar });
  assert.deepEqual(await l.lerPR({ slug: SLUG, numero: 12 }), { estado: "OPEN", sha: "abc", branch: "esteira/3-x" });
  assert.equal(await criarLeitorGitHub({ executar: falso({}).executar }).lerPR({ slug: SLUG, numero: 12 }), null);
});

test("lerPR returns null with non-JSON output", async () => {
  const l = criarLeitorGitHub({ executar: falso({ "pr view": ok("oi") }).executar });
  assert.equal(await l.lerPR({ slug: SLUG, numero: 1 }), null);
});

test("runsDoCommit filters by sha and returns avaliarCI format", async () => {
  const lista = [
    { databaseId: 1, name: "teste", status: "completed", conclusion: "failure", attempt: 2, headSha: "abc", startedAt: "2026-12-25T12:00:00Z", workflowDatabaseId: 7, event: "pull_request" },
    { databaseId: 2, name: "teste", status: "completed", conclusion: "success", attempt: 1, headSha: "velho" },
    { databaseId: 3, name: "outro", status: "in_progress", conclusion: "", attempt: 1, headSha: "abc", workflowDatabaseId: 8, event: "push" },
  ];
  const { executar, chamadas } = falso({ "run list": ok(JSON.stringify(lista)), ...semForaDe("abc") });
  const runs = await criarLeitorGitHub({ executar }).runsDoCommit({ slug: SLUG, branch: "b", sha: "abc" });
  assert.deepEqual(runs, [
    { id: 1, nome: "teste", status: "completed", conclusao: "failure", tentativa: 2, inicio: "2026-12-25T12:00:00Z", fluxo: "7 pull_request" },
    { id: 3, nome: "outro", status: "in_progress", conclusao: null, tentativa: 1, inicio: null, fluxo: "8 push" },
  ]);
  assert.deepEqual(chamadas[0].args, ["run", "list", "--repo", SLUG, "--branch", "b", "--limit", "50", "--json", "databaseId,name,status,conclusion,attempt,headSha,startedAt,workflowDatabaseId,event"]);
});

test("runsDoCommit: a run cancelled by a newer one of the same workflow, already green, is left out", async () => {
  const x = (databaseId, conclusion) => ({ databaseId, name: "labeler", status: "completed", conclusion, attempt: 1, headSha: "abc", workflowDatabaseId: 7, event: "pull_request_target" });
  const { executar } = falso({ "run list": ok(JSON.stringify([x(2, "success"), x(1, "cancelled")])), ...semForaDe("abc") });
  assert.deepEqual((await criarLeitorGitHub({ executar }).runsDoCommit({ slug: SLUG, branch: "b", sha: "abc" })).map((r) => r.id), [2]);
});
test("neverStarted: red jobs with no step at all, as GitHub leaves them when the account is out of quota or payment", async () => {
  const job = (conclusion, steps) => JSON.stringify({ id: 1, name: "API", status: "completed", conclusion, attempt: 1, steps });
  const read = (r) => criarLeitorGitHub({ executar: falso(r ? { [`actions/runs/11/jobs`]: r } : {}).executar }).neverStarted({ slug: SLUG, id: 11 });
  assert.equal(await read(ok([job("failure", 0), job("failure", 0), job("skipped", 0)].join("\n"))), true);
  assert.equal(await read(ok([job("failure", 0), job("failure", 4)].join("\n"))), false, "one of them ran and failed");
  assert.equal(await read(ok("")), false, "no job: the workflow file itself was refused, and that is in the code");
  assert.equal(await read(null), null, "could not read");
});

test("temWorkflows: only what Actions has active counts; null when it could not be read", async () => {
  const com = (r) => criarLeitorGitHub({ executar: falso(r ? { [`api repos/${SLUG}/actions/workflows?per_page=100`]: ok(JSON.stringify(r)) } : {}).executar }).temWorkflows({ slug: SLUG });
  assert.equal(await com({ total_count: 1, workflows: [{ state: "active" }] }), true);
  assert.equal(await com({ total_count: 1, workflows: [{ state: "disabled_manually" }] }), false);
  assert.equal(await com({ total_count: 0, workflows: [] }), false);
  assert.equal(await com(null), null); assert.equal(await com({ message: "x" }), null);
});

const rotaDe = (ref, rota) => `api --paginate repos/${SLUG}/commits/${ref}/${rota}?per_page=100`;
const porLinha = (lista) => ok(lista.map((x) => JSON.stringify(x)).join("\n"));
const fora = (ref, checks = [], statuses = []) => ({ [rotaDe(ref, "check-runs")]: porLinha(checks), [rotaDe(ref, "status")]: porLinha(statuses) });
function semForaDe(ref) { return fora(ref); }

test("runsDoCommit: checks and statuses of outside services count too; Actions jobs are not counted twice; a failed or cut read gives null", async () => {
  const checks = [{ id: 7, name: "build", app: { slug: "github-actions" }, status: "completed", conclusion: "success" }, { id: 8, name: "circle", app: { slug: "circleci" }, status: "in_progress", conclusion: null, html_url: "u8", started_at: "t8" }];
  const statuses = [{ id: 9, context: "vercel", state: "failure", target_url: "u9", created_at: "t9" }, { id: 10, context: "outro", state: "pending" }];
  const ler = (respostas) => criarLeitorGitHub({ executar: falso({ "run list": ok("[]"), ...respostas }).executar }).runsDoCommit({ slug: SLUG, branch: "b", sha: "abc" });
  assert.deepEqual(await ler(fora("abc", checks, statuses)), [
    { id: "check-8", nome: "circle", status: "in_progress", conclusao: null, tentativa: 1, inicio: "t8", fim: null, fora: "u8" },
    { id: "status-9", nome: "vercel", status: "completed", conclusao: "failure", tentativa: 1, inicio: "t9", fora: "u9" },
    { id: "status-10", nome: "outro", status: "in_progress", conclusao: null, tentativa: 1, inicio: null, fora: "" },
  ]);
  assert.equal(await ler({}), null);
  assert.equal(await ler({ ...fora("abc"), [rotaDe("abc", "status")]: { status: 0, stdout: "", cortado: true } }), null);
});

test("runsDoCommit: a commit with more than 100 Actions jobs is still read, all pages", async () => {
  const jobs = Array.from({ length: 150 }, (_, i) => ({ id: i, app: { slug: "github-actions" }, status: "completed", conclusion: "success" }));
  const { executar, chamadas } = falso({ "run list": ok("[]"), ...fora("abc", [...jobs, { id: 500, name: "circle", app: { slug: "circleci" }, status: "completed", conclusion: "success" }]) });
  const runs = await criarLeitorGitHub({ executar }).runsDoCommit({ slug: SLUG, branch: "b", sha: "abc" });
  assert.deepEqual(runs.map((r) => r.nome), ["circle"]);
  for (const c of chamadas.slice(1)) assert.ok(c.args.includes("--paginate"));
});

test("checksDoCommit: the Actions runs of a commit on any branch, with start, end and attempt, plus the outside ones; a failed read gives null", async () => {
  const runs = [
    { id: 1, name: "tests", status: "completed", conclusion: "failure", attempt: 2, started: "2026-12-29T12:00:00Z", updated: "2026-12-29T12:12:00Z", workflow: 7, event: "push" },
    { id: 2, name: "lint", status: "in_progress", conclusion: null, attempt: 1, started: "2026-12-29T12:00:00Z", updated: "2026-12-29T12:01:00Z", workflow: 8, event: "push" },
  ];
  const checks = [{ id: 8, name: "circle", app: { slug: "circleci" }, status: "completed", conclusion: "success", html_url: "u8", started_at: "t8", completed_at: "t9" }];
  const rota = `api --paginate repos/${SLUG}/actions/runs?head_sha=abc&per_page=100`;
  const { executar, chamadas } = falso({ [rota]: porLinha(runs), ...fora("abc", checks) });
  assert.deepEqual(await criarLeitorGitHub({ executar }).checksDoCommit({ slug: SLUG, sha: "abc" }), [
    { id: 1, nome: "tests", status: "completed", conclusao: "failure", tentativa: 2, inicio: "2026-12-29T12:00:00Z", fim: "2026-12-29T12:12:00Z", fluxo: "7 push" },
    { id: 2, nome: "lint", status: "in_progress", conclusao: null, tentativa: 1, inicio: "2026-12-29T12:00:00Z", fim: null, fluxo: "8 push" },
    { id: "check-8", nome: "circle", status: "completed", conclusao: "success", tentativa: 1, inicio: "t8", fim: "t9", fora: "u8" },
  ]);
  assert.ok(!chamadas.some((c) => c.args.includes("--branch")));
  assert.equal(await criarLeitorGitHub({ executar: falso(fora("abc")).executar }).checksDoCommit({ slug: SLUG, sha: "abc" }), null);
  assert.equal(await criarLeitorGitHub({ executar: falso({ [rota]: porLinha(runs) }).executar }).checksDoCommit({ slug: SLUG, sha: "abc" }), null);
});

test("paiDoCommit: the first parent; anything else gives null", async () => {
  const pai = "b".repeat(40), ler = (r) => criarLeitorGitHub({ executar: falso(r ? { [`api repos/${SLUG}/commits/abc`]: r } : {}).executar }).paiDoCommit({ slug: SLUG, sha: "abc" });
  assert.equal(await ler(ok(`${pai}\n`)), pai);
  assert.equal(await ler(ok("null\n")), null);
  assert.equal(await ler(null), null);
});

const semWorkflow = { [`api repos/${SLUG}/actions/workflows?per_page=100`]: ok(JSON.stringify({ total_count: 0, workflows: [] })) };
const semPRs = { "pr list": ok("[]") };

test("temTestes: without an active workflow, an outside check on the default branch is a test", async () => {
  const com = (r) => criarLeitorGitHub({ executar: falso({ ...semWorkflow, ...semPRs, ...r }).executar }).temTestes({ slug: SLUG });
  assert.equal(await com(fora("HEAD", [], [{ id: 1, context: "vercel", state: "success" }])), true);
  assert.equal(await com(fora("HEAD")), false);
  assert.equal(await com({}), null);
});

test("temTestes: an outside service that only runs on PRs is found on recent PRs; old Actions jobs are not", async () => {
  const com = (prs) => criarLeitorGitHub({ executar: falso({ ...semWorkflow, ...fora("HEAD"), ...(prs && { "pr list": prs }) }).executar }).temTestes({ slug: SLUG });
  const com1 = (x) => com(ok(JSON.stringify([{ statusCheckRollup: [] }, { statusCheckRollup: [x] }])));
  assert.equal(await com1({ __typename: "StatusContext", context: "vercel" }), true);
  assert.equal(await com1({ __typename: "CheckRun", name: "circle", workflowName: "" }), true);
  assert.equal(await com1({ __typename: "CheckRun", name: "build", workflowName: "tests" }), false);
  assert.equal(await com(null), null);
});

test("temTestes: true with an active workflow, false with none, null when gh fails or answers something else", async () => {
  const com = async (r) => { const { executar, chamadas } = falso(r === null ? {} : { [`api repos/${SLUG}/actions/workflows?per_page=100`]: r, ...fora("HEAD"), ...semPRs }); return [await criarLeitorGitHub({ executar }).temTestes({ slug: SLUG }), chamadas.length]; };
  assert.deepEqual(await com(ok(JSON.stringify({ total_count: 2, workflows: [{ state: "disabled_manually" }, { state: "active" }] }))), [true, 1]);
  assert.deepEqual(await com(ok(JSON.stringify({ total_count: 1, workflows: [{ state: "disabled_manually" }] }))), [false, 4]);
  assert.deepEqual(await com(ok(JSON.stringify({ total_count: 0, workflows: [] }))), [false, 4]);
  assert.deepEqual(await com(ok("{}")), [null, 1]);
  assert.deepEqual(await com(null), [null, 1]);
});

test("runsDoCommit returns null on failure", async () => {
  const l = criarLeitorGitHub({ executar: falso({}).executar });
  assert.equal(await l.runsDoCommit({ slug: SLUG, branch: "b", sha: "abc" }), null);
});

test("rodarDeNovo calls exactly gh run rerun --failed", async () => {
  const { executar, chamadas } = falso({ "run rerun": ok("") });
  assert.deepEqual(await criarLeitorGitHub({ executar }).rodarDeNovo({ slug: SLUG, id: 42 }), { ok: true });
  assert.deepEqual(chamadas[0].args, ["run", "rerun", "42", "--failed", "--repo", SLUG]);
  const r = await criarLeitorGitHub({ executar: falso({}).executar }).rodarDeNovo({ slug: SLUG, id: 42 });
  assert.ok(r.erro);
});

test("logDaFalha returns last 8000 characters, with 60 s time", async () => {
  const texto = "a".repeat(12_000) + "b".repeat(8000);
  const { executar, chamadas } = falso({ "--log-failed": ok(texto) });
  const log = await criarLeitorGitHub({ executar }).logDaFalha({ slug: SLUG, id: 7 });
  assert.equal(log.length, 8000);
  assert.equal(log, "b".repeat(8000));
  assert.equal(chamadas[0].opcoes.tempo, 60_000);
  // executar keeps the END of output (the start of a 4 MB+ log is useless to Dev).
  assert.equal(chamadas[0].opcoes.fim, 8000);
  assert.equal(await criarLeitorGitHub({ executar: falso({}).executar }).logDaFalha({ slug: SLUG, id: 7 }), "(não consegui ler o log do run 7)");
});

test("jobLog gives what the job printed, without GitHub's columns, or null when it is not whole", async () => {
  const at = "2026-12-28T23:17:11.3032723Z", printed = `part (3)\tTests\t\uFEFF${at} \u001b[31m✖ a (1ms)\u001b[0m\npart (3)\tTests\t${at}   not\tok\n`;
  const { executar, chamadas } = falso({ "--job 5": ok(printed), "--job 6": { ...ok(printed), cortado: true } }), l = criarLeitorGitHub({ executar });
  assert.equal(await l.jobLog({ slug: SLUG, id: 5 }), "✖ a (1ms)\n  not\tok\n");
  assert.deepEqual(chamadas[0].args, ["run", "view", "--job", "5", "--repo", SLUG, "--log-failed"]);
  assert.deepEqual([await l.jobLog({ slug: SLUG, id: 6 }), await l.jobLog({ slug: SLUG, id: 7 }), await l.jobLog({ slug: SLUG, id: "run-7" })], [null, null, null]);
});

const linha = (o) => JSON.stringify(o);
const respostasComentarios = () => ({
  "issues/5/comments": ok(linha({ id: 1, user: { login: "gustavocardoso", type: "User" }, body: "oi", html_url: "u1" }) + "\n" + linha({ id: 2, user: { login: "github-actions[bot]", type: "Bot" }, body: "cobertura", html_url: "u2" }) + "\n"),
  "pulls/5/comments": ok(linha({ id: 3, user: { login: "rev", type: "User" }, body: "troque isso", html_url: "u3", path: "src/a.mjs", line: 10 }) + "\n"),
  "pulls/5/reviews": ok(linha({ id: 4, user: { login: "rev", type: "User" }, body: "", html_url: "u4" }) + "\n" + linha({ id: 5, user: { login: "rev", type: "User" }, body: "refaça", html_url: "u5" }) + "\n"),
});

test("comentarios joins three sources and drops textless review", async () => {
  const { executar, chamadas } = falso(respostasComentarios());
  const c = await criarLeitorGitHub({ executar }).comentarios({ slug: SLUG, numero: 5 });
  assert.deepEqual(c.map((x) => x.id), ["ic-1", "ic-2", "rc-3", "rv-5"]);
  assert.deepEqual(c[0], { id: "ic-1", autor: "gustavocardoso", bot: false, texto: "oi", url: "u1", local: null });
  assert.equal(c[1].bot, true);
  assert.equal(c[2].local, "src/a.mjs:10");
  for (const x of chamadas) assert.ok(x.args.includes("--paginate"));
});

test("comentarios returns null if any call fails", async () => {
  for (const quebra of ["issues/5/comments", "pulls/5/comments", "pulls/5/reviews"]) {
    const r = respostasComentarios();
    r[quebra] = { status: 1, stdout: "" };
    assert.equal(await criarLeitorGitHub({ executar: falso(r).executar }).comentarios({ slug: SLUG, numero: 5 }), null, quebra);
  }
});

test("comentarios with output cut at executar cap returns { erro }, never partial list", async () => {
  for (const quebra of ["issues/5/comments", "pulls/5/comments", "pulls/5/reviews"]) {
    const r = respostasComentarios();
    r[quebra] = { ...r[quebra], cortado: true };
    const c = await criarLeitorGitHub({ executar: falso(r).executar }).comentarios({ slug: SLUG, numero: 5 });
    assert.ok(c && !Array.isArray(c) && typeof c.erro === "string", quebra);
  }
});

test("no call carries GH_TOKEN or variable outside allowlist", async () => {
  process.env.GH_TOKEN = "segredo";
  process.env.SEGREDO_QUALQUER = "x";
  try {
    const { executar, chamadas } = falso({ "": ok("[]") });
    const l = criarLeitorGitHub({ executar });
    await l.quemSouEu(); await l.lerPR({ slug: SLUG, numero: 1 }); await l.runsDoCommit({ slug: SLUG, branch: "b", sha: "s" });
    await l.rodarDeNovo({ slug: SLUG, id: 1 }); await l.logDaFalha({ slug: SLUG, id: 1 }); await l.comentarios({ slug: SLUG, numero: 1 });
    assert.ok(chamadas.length >= 6);
    const permitidas = new Set([...AMBIENTE_GIT, "GIT_TERMINAL_PROMPT", "GIT_CONFIG_NOSYSTEM"]);
    for (const c of chamadas) {
      assert.equal(c.cmd, "gh");
      assert.equal(c.opcoes.ambiente.GIT_TERMINAL_PROMPT, "0");
      for (const k of Object.keys(c.opcoes.ambiente)) assert.ok(permitidas.has(k), k);
    }
  } finally { delete process.env.GH_TOKEN; delete process.env.SEGREDO_QUALQUER; }
});

// --- The last check of a card: its test jobs.
const CI = { path: ".github/workflows/ci.yml", name: "CI", jobs: [{ id: "part", name: "part" }] };
const LIST = `repos/${SLUG}/actions/runs?head_sha=abc&event=pull_request&per_page=100`;
const aRun = (id, extra = {}) => ({ id, path: CI.path, name: "CI", status: "completed", conclusion: "success", attempt: 1, event: "pull_request", ...extra });
const aJob = (id, name, extra = {}) => ({ id, name, status: "completed", conclusion: "success", attempt: 1, steps: 4, ...extra });
const listed = (...xs) => ok(xs.map((x) => JSON.stringify(x)).join("\n"));

test("testJobs reads only the test jobs of the newest run of each test workflow", async () => {
  const { executar, chamadas } = falso({ [LIST]: listed(aRun(5), aRun(9), aRun(10, { path: ".github/workflows/labels.yml" })),
    "actions/runs/9/jobs": listed(aJob(1, "part (1)"), aJob(2, "part (2)", { status: "in_progress", conclusion: null }), aJob(3, "lint", { conclusion: "failure" })) });
  assert.deepEqual(await criarLeitorGitHub({ executar }).testJobs({ slug: SLUG, sha: "abc", workflows: [CI] }), [
    { run: 9, path: CI.path, id: 1, name: "part (1)", status: "completed", conclusion: "success", steps: 4, attempt: 1, otherRed: ["lint"] },
    { run: 9, path: CI.path, id: 2, name: "part (2)", status: "in_progress", conclusion: null, steps: 4, attempt: 1, otherRed: ["lint"] }]);
  assert.equal(chamadas.length, 2);
  assert.ok(chamadas[1].args.includes("--paginate") && chamadas[1].args.some((a) => a.includes("filter=latest")));
});

test("testJobs: a run with no jobs speaks for itself; no run is an empty list", async () => {
  const waiting = falso({ [LIST]: listed(aRun(9, { status: "waiting", conclusion: null })), "actions/runs/9/jobs": ok("") });
  assert.deepEqual(await criarLeitorGitHub(waiting).testJobs({ slug: SLUG, sha: "abc", workflows: [CI] }), [{ run: 9, path: CI.path, id: "run-9", name: "CI", status: "waiting", conclusion: null, steps: 0, attempt: 1 }]);
  assert.deepEqual(await criarLeitorGitHub(falso({ [LIST]: ok("") })).testJobs({ slug: SLUG, sha: "abc", workflows: [CI] }), []);
});

test("testJobs: while the run goes on, a job GitHub does not list yet keeps the check waiting", async () => {
  const read = async (run, ...jobs) => criarLeitorGitHub(falso({ [LIST]: listed(aRun(9, run)), "actions/runs/9/jobs": listed(...jobs) })).testJobs({ slug: SLUG, sha: "abc", workflows: [CI] });
  const say = (jobs) => verdict({ jobs, sentAt: 0, now: 60_000, limitMs: 3_600_000 }).do;
  const running = { status: "in_progress", conclusion: null };
  assert.equal(say(await read(running, aJob(1, "part (1)"))), "wait", "part (2) needs part (1)");
  assert.equal(say(await read(running, aJob(1, "lint"))), "wait", "the tests need lint");
  assert.equal(say(await read({}, aJob(1, "part (1)"))), "green");
  assert.equal(say(await read({}, aJob(1, "lint"))), "computer", "no test ran");
  // Every test is there and passed; what waits for an approval is another job.
  assert.equal(say(await read({ status: "waiting", conclusion: null }, aJob(1, "part (1)"), aJob(2, "deploy", { status: "waiting", conclusion: null }))), "green");
  assert.equal(say(await read({ status: "waiting", conclusion: null }, aJob(1, "lint"), aJob(2, "deploy", { status: "waiting", conclusion: null }))), "computer");
});

test("testJobs: tests that never started because the run was cancelled, or another job failed, say so", async () => {
  const read = async (run, ...jobs) => criarLeitorGitHub(falso({ [LIST]: listed(aRun(9, run)), "actions/runs/9/jobs": listed(...jobs) })).testJobs({ slug: SLUG, sha: "abc", workflows: [CI] });
  const names = (jobs) => jobs.map((j) => [j.name, j.conclusion, j.gate === true]);
  assert.deepEqual(names(await read({ conclusion: "cancelled" }, aJob(1, "lint", { conclusion: "cancelled" }), aJob(2, "part", { conclusion: "skipped" }))), [["part", "cancelled", false]]);
  assert.deepEqual(names(await read({ conclusion: "cancelled" }, aJob(1, "lint", { conclusion: "cancelled" }))), [["CI", "cancelled", false]]);
  // One that GitHub does not even list did not run.
  const two = { ...CI, jobs: [...CI.jobs, { id: "e2e", name: "e2e" }] }, cutShort = falso({ [LIST]: listed(aRun(9, { conclusion: "cancelled" })), "actions/runs/9/jobs": listed(aJob(1, "part (1)")) });
  assert.deepEqual(names(await criarLeitorGitHub(cutShort).testJobs({ slug: SLUG, sha: "abc", workflows: [two] })), [["part (1)", "success", false], ["e2e", "cancelled", false]]);
  assert.deepEqual(names(await read({ conclusion: "failure" }, aJob(1, "lint", { conclusion: "failure" }), aJob(2, "part", { conclusion: "skipped" }))), [["lint", "failure", true]]);
  assert.deepEqual(names(await read({ conclusion: "failure" }, aJob(1, "lint", { conclusion: "failure" }), aJob(2, "part (1)"))), [["part (1)", "success", false]]);
});

test("testJobs: gh failing, or a list that came cut, is null and never an empty list", async () => {
  for (const r of [{}, { [LIST]: { ...ok(""), cortado: true } }, { [LIST]: listed(aRun(9)) }, { [LIST]: listed(aRun(9)), "actions/runs/9/jobs": { ...ok(""), cortado: true } }, { [LIST]: ok("not json") }])
    assert.equal(await criarLeitorGitHub(falso(r)).testJobs({ slug: SLUG, sha: "abc", workflows: [CI] }), null);
});

test("mainJobs: the last finished run of the default branch, never one of a pull request or a cancelled one", async () => {
  const route = `repos/${SLUG}/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=20`;
  const f = falso({ [route]: listed(aRun(9, { event: "pull_request" }), aRun(8, { event: "push", conclusion: "cancelled" }), aRun(7, { event: "push", conclusion: "failure" }), aRun(6, { event: "push" })),
    "actions/runs/7/jobs": listed(aJob(1, "part (1)", { conclusion: "failure" }), aJob(2, "part (2)")) });
  assert.deepEqual([...await criarLeitorGitHub(f).mainJobs({ slug: SLUG, branch: "main", workflows: [CI] })], [[`${CI.path} part (1)`, { conclusion: "failure", id: 1 }], [`${CI.path} part (2)`, { conclusion: "success", id: 2 }]]);
  assert.equal((await criarLeitorGitHub(falso({ [route]: listed(aRun(9, { event: "pull_request" })) })).mainJobs({ slug: SLUG, branch: "main", workflows: [CI] })).size, 0, "read, and no run to compare with");
  assert.equal(await criarLeitorGitHub(falso({ [route]: listed(aRun(9, { event: "push" })) })).mainJobs({ slug: SLUG, branch: "main", workflows: [CI] }), null, "the jobs could not be read");
  assert.equal(await criarLeitorGitHub(falso({})).mainJobs({ slug: SLUG, branch: "main", workflows: [CI] }), null);
});

test("cancelRuns cancels only what is still running for that commit's test workflows", async () => {
  const f = falso({ [LIST]: listed(aRun(9, { status: "in_progress", conclusion: null }), aRun(5), aRun(10, { path: "x.yml", status: "queued", conclusion: null })), "run cancel": ok("") });
  await criarLeitorGitHub(f).cancelRuns({ slug: SLUG, sha: "abc", workflows: [CI] });
  assert.deepEqual(f.chamadas.filter((c) => c.args[1] === "cancel").map((c) => c.args), [["run", "cancel", "9", "--repo", SLUG]]);
});
