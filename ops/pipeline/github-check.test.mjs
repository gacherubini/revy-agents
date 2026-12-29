import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FALLBACK, lastCheckDue, onlyTests, testWorkflows, verdict } from "./github-check.mjs";

const MIN = 60_000, T0 = Date.parse("2026-12-28T12:00:00Z");
const flow = (on, steps, { job = "tests", name = "CI" } = {}) => ({ path: ".github/workflows/ci.yml", text: `name: ${name}\n${on}\njobs:\n  ${job}:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v5\n${steps}\n` });
const RUN = "      - run: npm test", jobsOf = (f) => testWorkflows([f]).map((w) => w.jobs.map((j) => j.id));

test("a workflow counts when it runs on pull_request, however `on` is written", () => {
  for (const on of ["on: pull_request", "on: [push, pull_request]", "on:\n  - push\n  - pull_request", "on:\n  push:\n    branches: [main]\n  pull_request:\n    types: [opened, synchronize]", "on:\n  pull_request: { types: [opened, synchronize], branches: [main] }", "on: { pull_request: { branches: [main] } }", "'on': pull_request", '"on":\n  pull_request:', "on: { push: {}, pull_request: {} }", "on:   # when\n  pull_request: # always"])
    assert.deepEqual(jobsOf(flow(on, RUN)), [["tests"]], on);
  for (const on of ["on: push", "on:\n  push:\n    branches: [pull_request]", "on: pull_request_target", "on:\n  pull_request: { types: [ready_for_review] }", "on: { pull_request: { types: [labeled] } }", "on:\n  pull_request:\n    types: [ready_for_review]", "on:\n  pull_request:\n    types:\n      - labeled\n      - opened", "on:\n  workflow_dispatch:\n  # pull_request:"]) assert.deepEqual(jobsOf(flow(on, RUN)), [], on);
});

test("only a step that runs a test command makes it a test workflow", () => {
  const on = "on: pull_request";
  for (const steps of [RUN, "      - name: Tests\n        run: node --test", "      - run: |\n          pip install .\n          pytest -q", "      - run: >-\n          npm\n          test", '      - run: "npm test"', "      - run: npm test # all", "      -   run: npx vitest run"])
    assert.deepEqual(jobsOf(flow(on, steps)), [["tests"]], steps);
  for (const steps of ["      - run: npx eslint .", "      - run: docker build .", "      # - run: npm test", "      - name: npm test\n        run: echo ok", "      - run: |\n          # npm test\n          echo ok", "      - uses: x/y@v1\n        with:\n          script: npm test"])
    assert.deepEqual(jobsOf(flow(on, steps)), [], steps);
});

test("a workflow with a lint job and a test job names only the test job", () => {
  const f = flow("on: pull_request", "      - run: npx eslint .", { job: "lint" });
  f.text += "  # the suite\n  unit-tests:\n    name: Unit\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\nenv:\n  A: npm test\n";
  assert.deepEqual(testWorkflows([f]), [{ path: ".github/workflows/ci.yml", name: "CI", jobs: [{ id: "unit-tests", name: "Unit" }] }]);
});

test("a test job whose name cannot be told from another job's is not recognised", () => {
  const two = (name, other) => { const f = flow("on: pull_request", RUN); f.text = f.text.replace("  tests:\n", `  tests:\n    name: ${name}\n`) + `  other:\n    name: ${other}\n    steps:\n      - run: npx eslint .\n`; return testWorkflows([f]).length; };
  assert.equal(two("${{ matrix.name }}", "lint"), 0);
  assert.equal(two("${{ matrix.os }} / ${{ matrix.node }}", "lint / format"), 0);
  assert.equal(two("Unit", "${{ matrix.name }}"), 0);
  assert.equal(two("Test ${{ matrix.node }}", "Lint ${{ matrix.node }}"), 1);
  // Alone in the file, any name is the tests'.
  const alone = flow("on: pull_request", RUN); alone.text = alone.text.replace("  tests:\n", "  tests:\n    name: ${{ matrix.name }}\n");
  assert.equal(testWorkflows([alone]).length, 1);
});

test("without a name, the workflow is named by its path; Windows line ends and broken files do not stop it", () => {
  const f = flow("on: pull_request", RUN);
  assert.equal(testWorkflows([{ ...f, text: f.text.replace("name: CI\n", "").replaceAll("\n", "\r\n") }])[0].name, ".github/workflows/ci.yml");
  assert.deepEqual(testWorkflows([{ path: "a.yml", text: ":::\n\t- [" }, { path: "b.yml", text: null }]), []);
});

test("this project's own workflow is recognised", () => {
  const path = ".github/workflows/testes.yml";
  assert.deepEqual(testWorkflows([{ path, text: readFileSync(new URL(`../../${path}`, import.meta.url), "utf8") }]), [{ path, name: "tests", jobs: [{ id: "part", name: "part" }] }]);
});

test("the jobs GitHub shows are matched to the test ones, matrix parts included", () => {
  const w = (...jobs) => ({ path: "ci.yml", name: "CI", jobs }), shown = ["part (1)", "part (2)", "lint", "party", "Unit"].map((name) => ({ name }));
  const names = (wf) => onlyTests(wf, shown).map((j) => j.name);
  assert.deepEqual(names(w({ id: "part", name: "part" })), ["part (1)", "part (2)"]);
  assert.deepEqual(names(w({ id: "u", name: "Unit" })), ["Unit"]);
  // A name GitHub works out matches what it can become, also when the job was skipped and GitHub shows the name as written. One that matches nothing proves nothing.
  const node = w({ id: "a", name: "Node ${{ matrix.node }} (x)" });
  assert.deepEqual(onlyTests(node, ["Node 22 (x)", "Node ${{ matrix.node }} (x)", "lint", "Node"].map((name) => ({ name }))).map((j) => j.name), ["Node 22 (x)", "Node ${{ matrix.node }} (x)"]);
  assert.deepEqual(names(w({ id: "gone", name: "gone" })), []);
  // The owner's file where no test was recognised: every job.
  assert.equal(names(w()).length, 5);
});

const job = (name, conclusion, extra = {}) => ({ run: 7, path: "ci.yml", id: name, name, status: conclusion ? "completed" : "in_progress", conclusion, steps: 3, attempt: 1, ...extra });
const said = (list) => new Map(list.map(([key, conclusion], i) => [key, { conclusion, id: 90 + i }]));
const ask = (jobs, extra = {}) => verdict({ jobs, onMain: undefined, sentAt: T0, now: T0 + 5 * MIN, limitMs: 60 * MIN, ...extra });

test("green needs one test that passed, and none that failed", () => {
  assert.deepEqual(ask([job("a", "success"), job("b", "success")]), { do: "green", passed: [{ path: "ci.yml", jobs: ["a", "b"] }], skipped: [] });
  // Only what ran is said to have passed.
  assert.deepEqual(ask([job("a", "success"), job("b", "skipped"), job("c", "skipped", { path: "e2e.yml" })]), { do: "green", passed: [{ path: "ci.yml", jobs: ["a"] }], skipped: ["b", "c"] });
  // The owner's file, with no test recognised in it: a skipped job there may be the tests.
  assert.deepEqual(ask([job("a", "success", { whole: true }), job("b", "skipped", { whole: true })]), { do: "computer", reason: "skipped" });
  assert.deepEqual(ask([job("a / tests", "success", { whole: true }), job("deploy", "skipped", { whole: true })]), { do: "green", passed: [{ path: "ci.yml", jobs: ["a / tests"] }], skipped: ["deploy"] });
  for (const [ran, skipped] of [["a / tests", "e2e"], ["lint (ubuntu-latest)", "unit"], ["lint (ubuntu-latest)", "deploy"], ["e2e", "integration"], ["tests", "deploy tests"]])
    assert.equal(ask([job(ran, "success", { whole: true }), job(skipped, "skipped", { whole: true })]).do, "computer", `${ran}, ${skipped}`);
  assert.deepEqual(ask([job("a", "skipped"), job("b", "skipped")]), { do: "computer", reason: "skipped" });
  assert.deepEqual(ask([job("a", "neutral")]), { do: "computer", reason: "skipped" });
});

test("one still running waits, even with another that failed", () => {
  assert.deepEqual(ask([job("a", null), job("b", "failure")]), { do: "wait" });
  assert.deepEqual(ask([job("a", null, { status: "queued" })]), { do: "wait" });
});

test("a failure runs once more before it counts", () => {
  assert.deepEqual(ask([job("a", "failure"), job("b", "success"), job("c", "timed_out", { run: 8 }), job("d", "failure")]), { do: "rerun", ids: [7, 8] });
  const again = { attempt: 2 };
  assert.deepEqual(ask([job("a", "failure", again), job("b", "success", again)]), { do: "red", failed: ["a"], ids: [7] });
  // GitHub refused the new run, or it was already asked for and did not start yet.
  assert.deepEqual(ask([job("a", "failure")], { rerun: new Map([[7, false]]) }), { do: "red", failed: ["a"], ids: [7] });
  assert.deepEqual(ask([job("a", "failure")], { rerun: new Map([[7, true]]) }), { do: "wait" });
});

test("the attempts of before a Stop do not count: a failure after Resume still runs once more", () => {
  const revived = new Map([[7, 1]]);
  assert.deepEqual(ask([job("a", "failure", { attempt: 2 })], { revived }), { do: "rerun", ids: [7] });
  assert.equal(ask([job("a", "failure", { attempt: 3 })], { revived }).do, "red");
  assert.equal(ask([job("a", "failure", { attempt: 2, run: 8 })], { revived }).do, "red", "another run");
});

test("red on main too is not the card's: only when every failed job is red there, in the same workflow", () => {
  const jobs = [job("a", "failure", { attempt: 2 }), job("b", "failure", { attempt: 2 }), job("c", "success", { attempt: 2 })], main = (o) => said(Object.entries(o));
  assert.deepEqual(ask(jobs, { onMain: main({ "ci.yml a": "failure", "ci.yml b": "timed_out" }) }), { do: "green", passed: [{ path: "ci.yml", jobs: ["c"] }], skipped: [], excused: ["a", "b"], ids: [7], compare: [{ name: "a", run: 7, id: "a", main: 90 }, { name: "b", run: 7, id: "b", main: 91 }] });
  assert.deepEqual(ask(jobs, { onMain: main({ "ci.yml a": "failure", "ci.yml b": "success" }) }), { do: "red", failed: ["b"], ids: [7] });
  assert.deepEqual(ask(jobs, { onMain: main({ "other.yml a": "failure", "other.yml b": "failure" }) }), { do: "red", failed: ["a", "b"], ids: [7], unsure: ["a", "b"] });
  // Another job of that run failed, one that is not a test: the watcher still has to look at the run.
  const lint = jobs.map((x) => ({ ...x, otherRed: ["lint"] })), both = { "ci.yml a": "failure", "ci.yml b": "failure" };
  assert.deepEqual(ask(lint, { onMain: main(both) }).ids, []);
  // Red on main as well, like a last job that only sums up the others: nothing new to look at.
  assert.deepEqual(ask(lint, { onMain: main({ ...both, "ci.yml lint": "failure" }) }).ids, [7]);
});

test("red with no answer from main is the card's, and says which could not be compared", () => {
  const jobs = [job("a", "failure", { attempt: 2 }), job("b", "failure", { attempt: 2 })];
  assert.deepEqual(ask(jobs, { onMain: new Map() }), { do: "red", failed: ["a", "b"], ids: [7], unsure: ["a", "b"] });
  assert.deepEqual(ask(jobs, { onMain: said([["ci.yml a", "failure"], ["ci.yml b", "skipped"]]) }), { do: "red", failed: ["b"], ids: [7], unsure: ["b"] });
  assert.deepEqual(ask(jobs, { onMain: said([["ci.yml a", "success"], ["ci.yml b", "success"]]) }), { do: "red", failed: ["a", "b"], ids: [7] });
  assert.deepEqual(ask(jobs, { onMain: undefined }), { do: "red", failed: ["a", "b"], ids: [7] }, "not asked yet");
});

test("a job that is not a test and kept the tests from running: the card's when main passes it, no proof when main fails it too", () => {
  const jobs = [job("lint", "failure", { attempt: 2, gate: true })];
  assert.equal(ask(jobs, { onMain: said([["ci.yml lint", "success"]]) }).do, "red");
  assert.deepEqual(ask(jobs, { onMain: said([["ci.yml lint", "failure"]]) }), { do: "computer", reason: "skipped" });
});

test("what is not an answer about the code goes to the computer", () => {
  assert.deepEqual(ask([job("a", "cancelled"), job("b", "success")]), { do: "computer", reason: "cancelled" });
  assert.deepEqual(ask([job("a", "action_required")]), { do: "computer", reason: "approval" });
  assert.deepEqual(ask([job("a", null, { status: "waiting" })]), { do: "computer", reason: "approval" });
  assert.deepEqual(ask([job("a", "failure", { steps: 0 }), job("b", "success")]), { do: "computer", reason: "quota" });
  assert.deepEqual(ask([job("a", "startup_failure", { steps: 0 })]), { do: "computer", reason: "quota" });
  // A test that really failed says more than one that was cancelled because of it.
  assert.deepEqual(ask([job("a", "failure", { attempt: 2 }), job("b", "cancelled", { attempt: 2 })]), { do: "red", failed: ["a"], ids: [7] });
});

test("no run, or no reading, for 10 minutes goes to the computer; so does one past the limit", () => {
  assert.deepEqual(ask([], { now: T0 + 10 * MIN - 1000 }), { do: "wait" });
  assert.deepEqual(ask([], { now: T0 + 10 * MIN }), { do: "computer", reason: "noRun" });
  assert.deepEqual(ask(null, { readAt: T0 + 20 * MIN, now: T0 + 29 * MIN }), { do: "wait" });
  assert.deepEqual(ask(null, { readAt: T0 + 20 * MIN, now: T0 + 30 * MIN }), { do: "computer", reason: "internet" });
  assert.deepEqual(ask([job("a", null)], { now: T0 + 60 * MIN }), { do: "computer", reason: "tooLong" });
  assert.deepEqual(ask([job("a", "success")], { now: T0 + 90 * MIN }).do, "green");
});

test("every reason has its sentence", () => assert.deepEqual(Object.keys(FALLBACK).sort(), ["approval", "cancelled", "internet", "mainRed", "noDraft", "noRun", "push", "quota", "skipped", "tooLong"]));

test("the last check is due until one passes on this commit", () => {
  const ev = (tipo, dados) => ({ tipo, dados });
  assert.equal(lastCheckDue([], "a1"), true);
  assert.equal(lastCheckDue([ev("last-check", { ok: true, cabeca: "a1" })], "a2"), true);
  assert.equal(lastCheckDue([ev("last-check", { ok: false, cabeca: "a1" })], "a1"), true);
  assert.equal(lastCheckDue([ev("last-check", { ok: true, cabeca: "a1" }), ev("etapa", {})], "a1"), false);
  // A check that ran on the computer without being deferred already saw the whole card.
  assert.equal(lastCheckDue([ev("checagem", { ok: true, cabeca: "a1" })], "a1"), false);
  assert.equal(lastCheckDue([ev("checagem", { ok: true, cabeca: "a1", deferred: true })], "a1"), true);
  assert.equal(lastCheckDue([ev("last-check", { ok: true, cabeca: "a1" })], null), true);
});
