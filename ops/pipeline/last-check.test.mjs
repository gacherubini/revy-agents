// The last check of a card on GitHub: settings, path, fallbacks. GitHub and the repository are fake; the database is real.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { arquivoAgentes } from "../common/paths.mjs";
import { FALLBACK } from "./github-check.mjs";
import { evento, eventos } from "./cards.mjs";
import { criarVezPesada } from "./heavy-turn.mjs";
import { NADA, SPEC, achado, ate, comBanco, fala, montar, portao } from "../tests/pipeline-fixture.mjs";

const CI = { path: ".github/workflows/ci.yml", text: "on: pull_request\njobs:\n  unit:\n    steps:\n      - run: npm test\n" }, LINT = { path: ".github/workflows/lint.yml", text: "on: pull_request\njobs:\n  lint:\n    steps:\n      - run: npx eslint .\n" };
const choose = (raiz, github, issues) => {
  const file = arquivoAgentes(raiz), all = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(all.agentes.dev.esteira, { github, ...(issues && { issues }) });
  writeFileSync(file, JSON.stringify(all));
};

comBanco("the settings list each repository once, with what tests it and what the owner chose", async (t, banco) => {
  const files = { "acme/app": [CI, LINT], "acme/bare": [LINT], "acme/gone": null };
  const byTalk = new Map(), m = montar(t, banco, { ciclo: { alcancaRepo: async (r) => ({ ok: true, privado: r !== "acme/app", permissao: "WRITE" }), workflowFiles: async ({ conversa }) => files[byTalk.get(conversa)] } });
  for (const repo of ["acme/app", "acme/app", "acme/bare", "acme/gone"]) { const c = await m.card({ repo }); byTalk.set(c.conversa, repo); }
  choose(m.raiz, { "acme/bare": { on: true, workflows: [LINT.path] }, "acme/old": { on: false } }, { "acme/bare": true, "acme/new": true });
  const list = Object.fromEntries((await m.esteira.githubRepos("dev")).map((r) => [r.repo, r]));
  assert.deepEqual(Object.keys(list).sort(), ["acme/app", "acme/bare", "acme/gone", "acme/new", "acme/old"]);
  assert.deepEqual(list["acme/app"], { repo: "acme/app", privado: false, resting: false, on: true, chosen: false, tests: [CI.path], asked: false, workflows: [CI.path, LINT.path], issues: false });
  assert.deepEqual(list["acme/bare"], { repo: "acme/bare", privado: true, resting: false, on: true, chosen: true, tests: [LINT.path], asked: true, workflows: [LINT.path], issues: true });
  assert.deepEqual([list["acme/gone"].tests, list["acme/old"].tests, list["acme/old"].chosen], [null, null, true]);
});

// --- The path of a card. A fake GitHub answers the jobs of each reading; its clock only moves when the pipeline waits.
const MIN = 60_000, PR = "https://github.com/acme/x/pull/1", QA_OK = (o) => writeFileSync(`${o.extraDirs[0]}/qa.md`, "## Summary\nOk.\n## Criteria\n- C1 [pass] CSV — evidence: vi\n");
const job = (conclusion, extra = {}) => ({ run: 7, path: CI.path, id: 1, name: "unit", status: conclusion ? "completed" : "in_progress", conclusion, steps: 3, attempt: 1, ...extra });
// What main says of the job, whose id there is 90.
const onMain = (conclusion) => new Map([[`${CI.path} unit`, { conclusion, id: 90 }]]);
const RED = [job("failure", { attempt: 2 })], GREEN = [job("success")];
function world(t, banco, { on = true, readings = [], etapas = {}, privado = false, ...extra } = {}) {
  const w = { log: [], now: Date.now(), readings, state: "OPEN", ready: [], reruns: [], onMain: onMain("success"), checks: 0, waits: 0 };
  const github = {
    testJobs: async ({ sha }) => { w.log.push("read"); w.sha = sha; return typeof w.readings === "function" ? w.readings(sha) : w.readings.length > 1 ? w.readings.shift() : w.readings[0] ?? null; },
    mainJobs: async () => w.onMain, cancelRuns: async () => { w.log.push("cancel"); w.cancelled = true; }, rodarDeNovo: async ({ id }) => { w.reruns.push(id); return { ok: true }; },
    lerPR: async () => ({ estado: w.state, sha: w.sha, branch: "b" }), jobLog: async ({ id }) => (id === 90 ? w.mainLog : w.jobLog) ?? "not ok 1 - adds", logDaFalha: async () => "unit\tRun\t2026-12-28T00:00:00Z not ok 1 - adds", runsDoCommit: async () => [], comentarios: async () => [], quemSouEu: async () => "ana", temTestes: async () => true, temWorkflows: async () => true, ...extra.github,
  };
  const m = montar(t, banco, { etapas: { qa: true, review: true, seguranca: false, ...etapas }, github, agora: () => w.now, waitForGithub: async (ms, signal) => { w.waits++; if (extra.still) await new Promise((ok) => setTimeout(ok, 5)); else w.now += ms; await extra.onWait?.(w, signal); if (signal?.aborted) throw Object.assign(new Error("cancelado"), { cancelado: true }); await new Promise(setImmediate); },
    checar: () => { w.checks++; w.log.push("computer"); return extra.computer?.(w) ?? { ok: true, saida: "ok", assinatura: "" }; },
    rodar: { review: async () => { w.log.push("review"); return extra.review?.() ?? fala(NADA); }, qa: async (o) => { w.log.push("qa"); return extra.qa ? extra.qa(o, w) : (QA_OK(o), undefined); }, dev: async (o) => { w.log.push("dev"); return extra.dev?.(o, w) ?? fala("feito\nCommit: Add x"); } }, ...extra.montar,
    ciclo: { alcancaRepo: async () => ({ ok: true, privado, permissao: "WRITE", dono: "acme" }), workflowFiles: async () => [CI, LINT], estadoDaPR: async () => "aberta",
      conflitoComPadrao: async () => { w.log.push("conflict"); return { estado: "limpo", main: "m1", arquivos: [] }; },
      entregarCard: async (o) => { w.log.push(o.draft ? "draft" : "deliver"); w.deliveries = [...(w.deliveries ?? []), o]; return extra.deliver?.(o, w) ?? { pr: PR }; },
      markReady: async () => { w.log.push("ready"); return { ok: true }; }, closeDraft: async () => { w.log.push("close"); return { ok: true }; }, ...extra.ciclo } });
  if (on !== null) choose(m.raiz, { "acme/x": { on } });
  w.m = m;
  w.card = (campos = {}, o) => m.card({ nivel: "normal", ...campos }, o);
  // The queue until the card stops moving.
  w.run = async (c, max = 8) => { for (let i = 0; i < max; i++) { await m.rodada(w.now += MIN); const s = await m.ler(c); if (!["na-fila", "fazendo"].includes(s.estado)) return s; } return m.ler(c); };
  w.last = async (c) => (await m.tipos(c, "last-check")).at(-1);
  w.path = () => w.log.filter((x, i) => x !== "read" || w.log[i - 1] !== "read").join(" ");
  return w;
}

comBanco("off, private without a choice, or no push allowed: the same path as before, and GitHub is not read", async (t, banco) => {
  for (const o of [{ on: false }, { on: null, privado: true }, { ciclo: { alcancaRepo: async () => ({ ok: true, privado: false, permissao: "READ", dono: "acme" }) } }, { ciclo: { workflowFiles: async () => [LINT] } }]) {
    const w = world(t, banco, { readings: [GREEN], ...o }), c = await w.card();
    assert.equal((await w.run(c)).estado, "pr-pronta");
    assert.equal(w.path(), "dev computer review qa conflict deliver", JSON.stringify(o));
    assert.deepEqual([(await w.m.tipos(c, "last-check")).length, (await w.m.tipos(c, "checagem"))[0].deferred], [0, undefined]);
  }
});

comBanco("public and nobody chose: the last check goes to GitHub", async (t, banco) => {
  const w = world(t, banco, { on: null, readings: [GREEN] }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual([(await w.last(c)).where, w.checks], ["github", 0]);
});

comBanco("on: review, conflict check, draft, GitHub, QA, ready; the computer runs no test", async (t, banco) => {
  const w = world(t, banco, { readings: [[], [job(null)], GREEN] }), c = await w.card();
  const end = await w.run(c);
  assert.deepEqual([end.estado, end.pr], ["pr-pronta", PR]);
  assert.equal(w.path(), "dev review conflict draft read qa conflict deliver ready");
  assert.equal(w.checks, 0);
  assert.equal((await w.m.tipos(c, "checagem"))[0].deferred, true);
  const { ok, where, passed, cabeca } = await w.last(c);
  assert.deepEqual([ok, where, passed], [true, "github", [{ path: CI.path, jobs: ["unit"] }]]);
  assert.equal(cabeca, w.sha);
});

comBanco("only the last batch goes to GitHub", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN] }), spec = `${SPEC}\n## Tickets\n\n1. CSV.\n2. PDF.\n3. XLS.\n`;
  const c = await w.card({}, { spec });
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.equal(w.path(), "dev computer dev computer dev review conflict draft read qa conflict deliver ready");
});

comBanco("with the review failing, nothing is pushed", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN], review: () => fala(achado("R1")) }), c = await w.card();
  assert.equal((await w.run(c, 12)).estado, "travou");
  assert.deepEqual([w.log.includes("draft"), w.checks], [false, 0]);
});

comBanco("red twice: Dev gets the log, the change is reviewed again, and the next check goes to the same PR", async (t, banco) => {
  let fixed = false; const asked = [];
  const w = world(t, banco, { readings: () => (fixed ? GREEN : w.reruns.length ? RED : [job("failure")]), dev: (o) => { asked.push(o.texto); if (asked.length > 1) fixed = true; } }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual(w.reruns, [7]);
  assert.match(asked[1], /not ok 1 - adds/);
  assert.equal(w.path(), "dev review conflict draft read dev review conflict draft read qa conflict deliver ready");
  assert.equal(w.checks, 0);
});

comBanco("the same failure again and again stops at the brakes", async (t, banco) => {
  const w = world(t, banco, { readings: [RED] }), c = await w.card(), end = await w.run(c, 14);
  assert.equal(end.estado, "travou");
  assert.match(end.motivo, /mesma falha 3 vezes/);
});

comBanco("red on main too is not the card's: it goes on, and the watcher does not send it back for that", async (t, banco) => {
  const w = world(t, banco, { readings: [RED], github: { runsDoCommit: async () => [{ id: 7, nome: "CI", status: "completed", conclusao: "failure", tentativa: 2, inicio: null }] } }), c = await w.card();
  w.onMain = onMain("failure");
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual((await w.last(c)).excused, ["unit"]);
  await w.m.esteira.vigiarPRs(w.now += 10 * MIN);
  const after = await w.m.ler(c);
  assert.deepEqual([after.estado, (await w.m.tipos(c, "ci-falhou")).length], ["pr-pronta", 0]);
  assert.equal((await w.m.tipos(c, "leitura-pr")).at(-1).testes.pode, false, "Send to main still sees it red");
});

comBanco("a job red on main too hides nothing new: the test that passes there goes to Dev", async (t, banco) => {
  const asked = [], w = world(t, banco, { readings: () => (asked.length > 1 ? GREEN : RED), dev: (o) => { asked.push(o.texto); } }), c = await w.card();
  w.onMain = onMain("failure"); w.jobLog = "not ok 1 - adds\nnot ok 2 - exports"; w.mainLog = "not ok 1 - adds";
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.match(asked[1], /passam na main: exports\./);
  assert.equal(w.path(), "dev review conflict draft read dev review conflict draft read qa conflict deliver ready");
});

comBanco("a job red on main too that cannot be compared is tested on the computer, and the watcher does not send the card back for it", async (t, banco) => {
  for (const [jobLog, mainLog] of [["boom", undefined], [undefined, "boom"], [undefined, null]]) {
    const w = world(t, banco, { readings: [RED], github: { runsDoCommit: async () => [{ id: 7, nome: "CI", status: "completed", conclusao: "failure", tentativa: 2, inicio: null }], jobLog: async ({ id }) => (id === 90 ? mainLog : jobLog) === undefined ? "not ok 1 - adds" : id === 90 ? mainLog : jobLog } }), c = await w.card();
    w.onMain = onMain("failure");
    assert.equal((await w.run(c)).estado, "pr-pronta");
    assert.deepEqual([w.checks, (await w.last(c)).where, (await w.last(c)).reason], [1, "computer", "mainRed"]);
    assert.ok((await w.m.tipos(c, "aviso")).some((x) => x.texto === FALLBACK.mainRed));
    await w.m.esteira.vigiarPRs(w.now += 10 * MIN);
    assert.equal((await w.m.ler(c)).estado, "pr-pronta");
  }
});

comBanco("Update branch clicked on the PR: the task takes it in, checks what came, and goes on", async (t, banco) => {
  // The branch moves while GitHub tests, and once more while QA runs.
  let there = 0, here = 0; const seen = [];
  const w = world(t, banco, { readings: (sha) => { seen.push(sha); if (seen.length === 1) there = 1; return GREEN; }, qa: (o) => { if (here === 1) there = 2; QA_OK(o); },
    ciclo: { bringBranch: async () => { const moved = here < there; if (moved) { here = there; w.m.git.cabeca = String(here).repeat(40); w.log.push("bring"); } return { conflitos: [], moved }; } },
    deliver: () => (here < there ? { erro: "A branch andou no GitHub" } : null) }), c = await w.card();
  assert.equal((await w.run(c, 14)).estado, "pr-pronta");
  assert.equal(w.path(), "dev review conflict draft read bring review conflict draft read qa bring review conflict draft read qa conflict deliver ready");
  assert.equal(seen.at(-1), "2".repeat(40), "the last tests are of what goes to the PR");
});

comBanco("what came to the branch conflicts with the task: Dev solves it", async (t, banco) => {
  let clash = false, dev = 0;
  const w = world(t, banco, { readings: () => { if (dev === 1) clash = true; return GREEN; }, dev: () => { dev++; clash = false; },
    ciclo: { bringBranch: async ({ keep = false }) => { w.log.push(keep ? "bring to Dev" : "bring"); return { conflitos: clash ? ["a.css"] : [], moved: false, commit: "b".repeat(40) }; }, naBranch: async () => !clash } }), c = await w.card();
  assert.equal((await w.run(c, 14)).estado, "pr-pronta");
  assert.equal(dev, 2);
  assert.ok(w.log.includes("bring to Dev"));
  assert.deepEqual((await w.m.tipos(c, "volta"))[0].itens, ["a.css"]);
});

comBanco("without a PR of its own on GitHub a task looks for no branch there", async (t, banco) => {
  const w = world(t, banco, { on: false, ciclo: { bringBranch: async () => { throw new Error("not asked"); } } }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
});

comBanco("without an answer from GitHub the whole card is tested on the computer, in the heavy turn, and the card says why", async (t, banco) => {
  const cases = { cancelled: [[job("cancelled")]], approval: [[job(null, { status: "waiting" })]], quota: [[job("failure", { steps: 0 })]], skipped: [[job("skipped")]], noRun: [[]], internet: [null], tooLong: [[job(null)]] };
  for (const [reason, readings] of Object.entries(cases)) {
    const turns = [], line = criarVezPesada({ limite: () => 1, medir: async () => null }), vez = { ...line, pedir: (n, o) => { turns.push(n); return line.pedir(n, o); } };
    const w = world(t, banco, { readings, etapas: { qa: false }, montar: { vez } }), c = await w.card();
    assert.equal((await w.run(c)).estado, "pr-pronta", reason);
    assert.deepEqual([w.checks, turns.length], [1, 1], reason);
    const { ok, where, reason: said } = await w.last(c);
    assert.deepEqual([ok, where, said], [true, "computer", reason]);
    assert.ok((await w.m.tipos(c, "aviso")).some((a) => a.texto === FALLBACK[reason]), reason);
    await banco.consultar("delete from esteira_eventos where tipo = 'last-check'");
  }
});

comBanco("after two cards in a row that GitHub did not test, the repository rests for a day; one alone does not count", async (t, banco) => {
  const w = world(t, banco, { readings: [[]] }), one = async () => { w.log.length = 0; w.waits = 0; const c = await w.card(); assert.equal((await w.run(c)).estado, "pr-pronta"); await w.m.esteira.cancelar(c.numero); return c; };
  await one();
  await one();
  assert.ok(w.log.includes("draft") && w.waits > 10, "the second still asked GitHub");
  const c = await one();
  assert.deepEqual([w.log.includes("draft"), w.waits, w.log.filter((x) => x === "computer").length], [false, 0, 1]);
  assert.ok((await w.m.tipos(c, "aviso")).some((a) => /Por um dia/.test(a.texto)));
  assert.equal((await w.m.esteira.githubRepos("dev")).find((r) => r.repo === "acme/x").resting, true);
  w.now += 25 * 60 * MIN; w.readings = [GREEN];
  await one();
  assert.ok(w.log.includes("draft"), "a day later it asks again");
  await one();
  assert.ok(w.log.includes("draft"));
});

comBanco("a push that fails also falls back, and the PR step tries again", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN], deliver: (o) => (o.draft ? { erro: "sem rede" } : null) }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.equal(w.path(), "dev review conflict draft computer qa conflict deliver");
});

comBanco("a red check on the computer after the fallback sends the card back to Dev with its output", async (t, banco) => {
  const asked = [], w = world(t, banco, { readings: [[job("cancelled")]], dev: (o) => { asked.push(o.texto); }, computer: (x) => (x.checks === 1 ? { ok: false, saida: "not ok 1 - soma", assinatura: "a1", comando: "npm test" } : null) }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.match(asked[1], /not ok 1 - soma/);
});

comBanco("green on one commit does not count for the next one: QA sent the card back", async (t, banco) => {
  let n = 0;
  const w = world(t, banco, { readings: [GREEN], qa: (o) => (n++ ? QA_OK(o) : writeFileSync(`${o.extraDirs[0]}/qa.md`, "## Summary\nNo.\n## Criteria\n- C1 [fail] CSV — evidence: vazio\n")) }), c = await w.card();
  assert.equal((await w.run(c, 12)).estado, "pr-pronta");
  const passed = (await w.m.tipos(c, "last-check")).filter((e) => e.ok).map((e) => e.cabeca);
  assert.deepEqual([passed.length, new Set(passed).size, passed.at(-1)], [2, 2, w.sha]);
});

comBanco("the PR says where the tests ran, and does not say that everything was tested", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN] }), c = await w.card();
  await w.run(c);
  const draft = w.deliveries.find((d) => d.draft), final = w.deliveries.at(-1);
  assert.match(draft.corpo, /still being tested/);
  assert.match(final.corpo, /Passed on GitHub: unit \(`\.github\/workflows\/ci\.yml`\)/);
  assert.doesNotMatch(final.corpo, /all tests|still being tested/i);
});

comBanco("while GitHub tests, the card takes no place, no heavy turn, and does not hold the publication", async (t, banco) => {
  const wait = portao(); let holding = 0;
  const vez = criarVezPesada({ limite: () => 1, medir: async () => null });
  const w = world(t, banco, { readings: () => (wait.aberto ? GREEN : [job(null)]), onWait: () => wait.p, montar: { vez, durante: async (fn) => { holding++; try { return await fn(); } finally { holding--; } } } }), c = await w.card();
  const running = w.m.esteira.tique(w.now);
  await ate(() => w.waits > 0);
  assert.deepEqual([holding, vez.situacao(c.numero), w.m.esteira.fase(c.numero)?.nome, w.m.esteira.fase(c.numero)?.link], [0, null, "github", PR]);
  assert.equal((await w.m.tipos(c, "last-check-start")).length, 1);
  (await vez.pedir(999))();
  wait.aberto = true; wait.abrir();
  await running; await w.m.esteira.ocioso();
  assert.equal((await w.run(c)).estado, "pr-pronta");
});

// --- Stop, cancel, restart, and the owner's own hands on the draft.
const waiting = async (w, c) => { const running = w.m.esteira.tique(w.now); await ate(() => w.m.esteira.fase(c.numero)?.nome === "github" && w.waits > 0); return running; };
// A wait that only ends with `gate`, or when the signal cuts it.
const held = (gate) => (w, signal) => Promise.race([gate.p, new Promise((ok) => signal?.addEventListener("abort", ok, { once: true }))]);

comBanco("Stop cancels the run on GitHub, and Resume starts it again on the same PR, without Dev", async (t, banco) => {
  const gate = portao(); let done = false;
  const w = world(t, banco, { onWait: held(gate), readings: () => (done && w.reruns.length ? [job("success", { attempt: 2 })] : w.cancelled ? [job("cancelled")] : [job(null)]) }), c = await w.card();
  await waiting(w, c);
  const stopped = await w.m.esteira.parar(c.numero);
  assert.equal(stopped.estado, "travou");
  await w.m.esteira.ocioso();
  assert.equal(w.log.at(-1), "cancel");
  assert.equal((await w.m.ler(c)).estado, "travou");
  done = true; gate.abrir(); w.log.length = 0;
  await w.m.esteira.retomar({ numero: c.numero });
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual(w.reruns, [7]);
  assert.equal(w.path(), "conflict read qa conflict deliver ready");
  assert.equal(w.checks, 0);
});

// The run that Stop cancelled, started again by Resume (attempt 2): it fails, and only the other try passes.
const afterStop = (w) => () => (w.reruns.length > 1 ? [job("success", { attempt: 3 })] : w.reruns.length ? [job("failure", { attempt: 2 })] : w.cancelled ? [job("cancelled")] : [job(null)]);
comBanco("after Stop and Resume a first failure still gets another try", async (t, banco) => {
  const gate = portao(), w = world(t, banco, { onWait: held(gate) }), c = await w.card();
  w.readings = afterStop(w);
  await waiting(w, c); await w.m.esteira.parar(c.numero); await w.m.esteira.ocioso();
  gate.abrir(); w.log.length = 0;
  await w.m.esteira.retomar({ numero: c.numero });
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual([w.reruns, w.path()], [[7, 7], "conflict read qa conflict deliver ready"]);
});

comBanco("the same with the server restarting after Resume", async (t, banco) => {
  const w = world(t, banco, { onWait: held(portao()) }), c = await w.card();
  w.readings = () => (w.reruns.length ? [job(null, { attempt: 2 })] : w.cancelled ? [job("cancelled")] : [job(null)]);
  await waiting(w, c); await w.m.esteira.parar(c.numero); await w.m.esteira.ocioso();
  w.waits = 0; await w.m.esteira.retomar({ numero: c.numero }); await waiting(w, c);
  assert.deepEqual(w.reruns, [7]);
  const again = world(t, banco, { montar: { raiz: w.m.raiz } });
  again.reruns.push("before the restart"); again.readings = afterStop(again);
  again.now = w.now; again.m.git.cabeca = w.m.git.cabeca;
  await again.m.esteira.recuperar();
  assert.equal((await again.run(c)).estado, "pr-pronta");
  assert.deepEqual([again.reruns.slice(1), again.path()], [[7], "conflict read qa conflict deliver ready"]);
});

comBanco("a restart during the wait goes on waiting: no second push, no Dev, and the time already waited counts", async (t, banco) => {
  const w = world(t, banco, { onWait: () => new Promise(() => {}), readings: [[job(null)]] }), c = await w.card();
  await waiting(w, c);
  const again = world(t, banco, { readings: [[job(null)], GREEN], montar: { raiz: w.m.raiz } });
  again.now = w.now; again.m.git.cabeca = w.m.git.cabeca;
  await again.m.esteira.recuperar();
  assert.equal((await again.run(c)).estado, "pr-pronta");
  assert.equal(again.path(), "conflict read qa conflict deliver ready");
  assert.equal(w.log.includes("cancel"), false);
});

comBanco("Cancel closes the draft and stops its run; a card with its PR ready keeps it open", async (t, banco) => {
  const w = world(t, banco, { onWait: held(portao()), readings: [[job(null)]] }), c = await w.card();
  await waiting(w, c);
  await w.m.esteira.cancelar(c.numero);
  await w.m.esteira.ocioso();
  assert.equal((await w.m.ler(c)).estado, "cancelado");
  assert.deepEqual([w.log.filter((x) => x === "close").length, w.log.filter((x) => x === "cancel").length], [1, 1]);
  const r = world(t, banco, { readings: [GREEN] }), ready = await r.card();
  await r.run(ready);
  await r.m.esteira.cancelar(ready.numero);
  await r.m.esteira.ocioso();
  assert.equal(r.log.includes("close"), false);
});

comBanco("the draft merged or closed on GitHub ends the card, in the wait, in QA and while Dev fixes it", async (t, banco) => {
  for (const [state, end] of [["mergeada", "feito"], ["fechada", "cancelado"]]) {
    for (const where of ["wait", "qa", "dev"]) {
      let now = "aberta", cut = 0, devs = 0;
      const stay = (o) => { now = state; return new Promise((_, no) => o.sinal.addEventListener("abort", () => { cut++; no(Object.assign(new Error("cancelado"), { cancelado: true })); }, { once: true })); };
      const w = world(t, banco, {
        still: true, readings: where === "wait" ? () => { now = state; return [job(null)]; } : where === "dev" ? [RED] : [GREEN],
        dev: (o) => (where === "dev" && ++devs > 1 ? stay(o) : null), qa: (o) => (where === "qa" ? stay(o) : QA_OK(o)),
        ciclo: { estadoDaPR: async () => now, mergeDaPR: async () => ({ commit: "m9" }), entrouNaPadrao: async () => null },
      }), c = await w.card();
      const running = (async () => { for (let i = 0; i < 4; i++) await w.m.rodada(w.now += MIN); })();
      await ate(() => now === state);
      await ate(async () => { await w.m.esteira.tique(w.now += 6 * MIN); return (await w.m.ler(c)).estado === end; });
      await running;
      assert.equal((await w.m.ler(c)).estado, end, `${state} ${where}`);
      if (where !== "wait") assert.equal(cut, 1, `${state} ${where}: its claude closes`);
      assert.equal(w.log.includes("ready"), false);
    }
  }
});

comBanco("a comment on the draft waits for the PR to be ready, and then goes to Dev", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN], github: { comentarios: async () => [{ id: "ic1", autor: "ana", texto: "troca o nome", url: "https://x", local: null }] } }), c = await w.card();
  w.m.git.mudou = true;
  assert.equal((await w.run(c)).estado, "pr-pronta");
  await w.m.esteira.vigiarPRs(w.now += 10 * MIN);
  assert.deepEqual((await w.m.tipos(c, "volta")).map((v) => v.origem), ["comentario"]);
});

comBanco("a finished card that goes back to work: its new draft is closed by Cancel, and seen when merged by hand", async (t, banco) => {
  for (const how of ["cancel", "merged"]) {
    let now = "aberta", n = 0;
    const w = world(t, banco, { still: true, readings: () => (n < 2 ? GREEN : [job(null)]), deliver: () => ({ pr: PR.replace(/1$/, String(Math.max(1, n))) }), ciclo: { estadoDaPR: async (pr) => (pr.endsWith("/1") ? "mergeada" : now), mergeDaPR: async () => ({ commit: "m9" }) } });
    n = 1;
    const c = await w.card();
    // The first PR was open while its card worked.
    const first = w.m.esteira; now = "aberta";
    await evento(banco, c.numero, "draft-pr", { pr: PR, commit: "old" });
    await evento(banco, c.numero, "pr", { pr: PR, commit: "old" });
    await banco.consultar("update esteira_cards set pr = $2 where numero = $1", [c.numero, PR]);
    n = 2;
    const running = first.tique(w.now);
    await ate(() => first.fase(c.numero)?.nome === "github" && w.waits > 0);
    if (how === "cancel") {
      await first.cancelar(c.numero);
      await running; await first.ocioso();
      assert.deepEqual([w.log.includes("cancel"), w.log.includes("close")], [true, true]);
    } else {
      now = "mergeada";
      await ate(async () => { await first.tique(w.now += 6 * MIN); return (await w.m.ler(c)).estado === "feito"; });
      await running;
      assert.equal((await w.m.ler(c)).pr, PR.replace(/1$/, "2"));
    }
  }
});

comBanco("the owner closed the draft and the watcher did not see it yet: the card ends, and no other PR opens", async (t, banco) => {
  let now = "aberta";
  const w = world(t, banco, { readings: [GREEN], qa: (o) => { now = "fechada"; QA_OK(o); }, ciclo: { estadoDaPR: async () => now, entrouNaPadrao: async () => null } }), c = await w.card();
  w.m.esteira.vigiarFechadas?.(w.now);
  assert.equal((await w.run(c)).estado, "cancelado");
  assert.deepEqual([w.log.includes("deliver"), w.log.includes("ready")], [false, false]);
});

comBanco("with the commit unreadable the card stops and says so, instead of testing forever", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN], etapas: { qa: false, review: false } }), c = await w.card();
  w.m.git.cabeca = null; w.m.git.mudou = false;
  await evento(banco, c.numero, "wip", { etapa: "dev" });
  const end = await w.run(c);
  assert.equal(end.estado, "travou");
  assert.match(end.motivo, /ler o commit/);
  assert.equal(w.checks, 0);
});

comBanco("turned off, closing Dev reads nothing from GitHub", async (t, banco) => {
  const w = world(t, banco, { on: false, ciclo: { alcancaRepo: async () => { w.log.push("reach"); return { ok: true, privado: false, permissao: "WRITE", dono: "acme" }; } } }), c = await w.card();
  await w.run(c);
  const until = w.log.slice(w.log.indexOf("dev"), w.log.indexOf("review"));
  assert.deepEqual(until, ["dev", "computer"]);
});

comBanco("a card whose draft was merged by hand can work again: the new change is tested and opens another PR", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN], ciclo: { estadoDaPR: async (pr) => (pr === PR ? "mergeada" : "aberta"), mergeDaPR: async () => ({ commit: "m9" }) }, deliver: () => ({ pr: PR.replace(/1$/, "2") }) }), c = await w.card();
  await evento(banco, c.numero, "draft-pr", { pr: PR, commit: "old" });
  assert.equal((await w.run(c)).estado, "feito");
  assert.equal(w.log.includes("draft"), false);
  await banco.consultar("update esteira_cards set estado = 'na-fila', etapa = 'dev', fim = null, motivo = null where numero = $1", [c.numero]);
  const end = await w.run(c);
  assert.deepEqual([end.estado, end.pr], ["pr-pronta", PR.replace(/1$/, "2")]);
  assert.ok(w.log.includes("draft"));
});

comBanco("red with nothing on main to compare: it is the card's, Dev hears that it could not be compared, and the computer does not overrule GitHub", async (t, banco) => {
  const asked = [], w = world(t, banco, { readings: [RED], dev: (o) => { asked.push(o.texto); } }), c = await w.card();
  w.onMain = new Map();
  assert.equal((await w.run(c, 14)).estado, "travou");
  assert.equal(w.checks, 0);
  assert.match(asked[1], /A main não tem resultado de unit para comparar/);
  assert.match(asked[1], /not ok 1 - adds/);
});

comBanco("everything that failed already fails on main, and nothing passed: the card and the PR say that", async (t, banco) => {
  const w = world(t, banco, { readings: [RED], etapas: { qa: false } }), c = await w.card();
  w.onMain = onMain("failure");
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.match(w.deliveries.at(-1).corpo, /No test passed on GitHub/);
  const said = (await w.m.tipos(c, "andamento")).map((x) => x.texto);
  assert.deepEqual([said.some((x) => /já falham na main/.test(x)), said.includes("Testes passaram.")], [true, false]);
});

comBanco("a slow run keeps the card off GitHub only until its PR is ready", async (t, banco) => {
  const w = world(t, banco, { readings: [GREEN] }), c = await w.card();
  await evento(banco, c.numero, "last-check", { ok: true, where: "computer", reason: "tooLong", cabeca: "old" });
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.equal(w.log.includes("draft"), false);
  await banco.consultar("update esteira_cards set estado = 'na-fila', etapa = 'dev' where numero = $1", [c.numero]);
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.equal(w.log.includes("draft"), true);
});

comBanco("main's tests could not be read: it asks again before comparing here", async (t, banco) => {
  let n = 0;
  const w = world(t, banco, { readings: [RED], github: { mainJobs: async () => (++n < 3 ? null : onMain("failure")) } }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual([n, (await w.last(c)).excused], [3, ["unit"]]);
});

comBanco("a card GitHub gave no test waits for it only once, however many times it goes back to Dev", async (t, banco) => {
  let n = 0;
  const w = world(t, banco, { readings: [[]], qa: (o) => { if (n++) QA_OK(o); else writeFileSync(`${o.extraDirs[0]}/qa.md`, "## Summary\nBad.\n## Criteria\n- C1 [fail] CSV — evidence: vi\n"); } }), c = await w.card();
  assert.equal((await w.run(c)).estado, "pr-pronta");
  assert.deepEqual([w.log.filter((x) => x === "draft").length, w.log.filter((x) => x === "computer").length, n], [1, 2, 2]);
});

comBanco("a push that fails does not rest the repository; one that takes no drafts does", async (t, banco) => {
  for (const [erro, reason, rests] of [["A branch foi empurrada, mas a PR falhou: Could not resolve host: github.com", "push", false], ["A branch foi empurrada, mas a PR falhou: GraphQL: Draft pull requests are not supported in this repository. (createPullRequest)", "noDraft", true]]) {
    const w = world(t, banco, { readings: [GREEN], deliver: (o) => (o.draft ? { erro } : { pr: PR }) });
    for (let i = 0; i < 2; i++) { const c = await w.card(); assert.equal((await w.run(c)).estado, "pr-pronta"); assert.equal((await w.last(c)).reason, reason); await w.m.esteira.cancelar(c.numero); }
    assert.equal((await w.m.esteira.githubRepos("dev")).find((r) => r.repo === "acme/x").resting, rests, reason);
    await banco.consultar("delete from esteira_eventos where tipo = 'last-check'");
  }
});
