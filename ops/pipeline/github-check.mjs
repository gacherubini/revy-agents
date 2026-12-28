// The last check of a card on GitHub: which workflows of a repository test a pull request, what their jobs say about a commit, and whether a card
// still owes that check. Pure, but for testFilesIn; watchdog.mjs reads GitHub and pipeline.mjs acts.
//   testWorkflows(files) -> [{ path, name, jobs: [{ id, name }] }]      onlyTests(workflow, jobs) -> the test ones
//   verdict({ jobs, ... }) -> { do, ... }      lastCheckDue(lidos, cabeca)
import { existsSync } from "node:fs";
import { join } from "node:path";
import { falhasDaSaida } from "./base.mjs";
import { ehComandoPesado } from "../claude-code/heavy-command.mjs";
import { ESPERA_DOS_TESTES, FALHAS_DE_CI } from "./watchdog-rules.mjs";

// Why the check runs on the computer after all, as the card says it.
export const FALLBACK = Object.freeze({
  internet: "Não consegui ler os testes no GitHub. Vou testar no computador.",
  quota: "O GitHub não começou os testes. A cota de testes da conta pode ter acabado. Vou testar no computador.",
  cancelled: "Os testes no GitHub foram cancelados. Vou testar no computador.",
  approval: "O GitHub está esperando uma aprovação para rodar os testes. Vou testar no computador.",
  noRun: "O GitHub não começou nenhum teste em 10 minutos. Vou testar no computador.",
  skipped: "O GitHub pulou testes desta PR. Vou testar no computador.",
  tooLong: "Os testes no GitHub passaram do tempo. Vou testar no computador.",
  noDraft: "Este repositório não aceita PR de rascunho. Vou testar no computador.",
  push: "Não consegui abrir a PR de rascunho no GitHub. Vou testar no computador.",
});

// --- Workflow files. There is no YAML reader in the project: this reads only what it needs, line by line, and when in doubt finds no test.
const indentOf = (l) => l.length - l.trimStart().length;
const KEY = /^(\s*(?:- +)*)(?:"([\w-]+)"|'([\w-]+)'|([\w-]+)):(?:\s+(.*))?$/;
const BLOCK = /^[|>][+-]?\d?[+-]?$/;
const plain = (v) => {
  const s = String(v ?? "").trim(), quoted = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)')\s*(?:#.*)?$/.exec(s);
  if (quoted) return quoted[1] ?? quoted[2].replaceAll("''", "'");
  return s.replace(/(?:^|\s)#.*$/, "").trim();
};
// The file as [{ indent, key, value }], in order. `indent`: the column of the key. A list item that is only a word has a null key. The text of a block
// (`|`, `>`) or of a value that goes on in the next lines belongs to its key.
function entries(text) {
  const lines = String(text ?? "").split(/\r?\n/), out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const m = KEY.exec(line);
    if (!m) {
      const item = /^(\s*- +)(.+)$/.exec(line);
      if (item) out.push({ indent: item[1].length, key: null, value: plain(item[2]) });
      continue;
    }
    const indent = m[1].length, first = plain(m[5]), body = [];
    if (first) {
      for (; i + 1 < lines.length && (!lines[i + 1].trim() || indentOf(lines[i + 1]) > indent); i++) body.push(lines[i + 1].trim());
    }
    const value = !BLOCK.test(first) ? [first, ...body].filter(Boolean).join(" ") : body.join(first.startsWith("|") ? "\n" : " ");
    out.push({ indent, key: m[2] ?? m[3] ?? m[4], value });
  }
  return out;
}
// The entries inside a top-level key, and the ones directly under it.
function under(all, name) {
  const i = all.findIndex((e) => e.indent === 0 && e.key === name);
  if (i < 0) return { value: "", inside: [], direct: [] };
  const end = all.findIndex((e, k) => k > i && e.indent === 0), inside = all.slice(i + 1, end < 0 ? undefined : end);
  return { value: all[i].value, inside, direct: inside.filter((e) => e.indent === inside[0].indent) };
}

// With `types`, the ones of a draft that opens and gets new commits have to be there: otherwise the tests never start.
function runsOnDrafts(on) {
  const pr = on.inside.findIndex((e) => e.key === "pull_request" && on.direct.includes(e)), own = [];
  for (let i = pr + 1; pr >= 0 && i < on.inside.length && on.inside[i].indent > on.inside[pr].indent; i++) own.push(on.inside[i]);
  const at = own.findIndex((e) => e.key === "types");
  let types = null;
  if (at >= 0) {
    types = own[at].value;
    for (let i = at + 1; i < own.length && own[i].key === null; i++) types += ` ${own[i].value}`;
  } else {
    const inline = pr >= 0 ? on.inside[pr].value : /\bpull_request\s*:\s*(\{[^}]*\})/.exec(on.value)?.[1];
    types = /\btypes\s*:\s*(\[[^\]]*\]|\w+)/.exec(inline ?? "")?.[1] ?? null;
  }
  return types === null || ["opened", "synchronize"].every((t) => types.split(/[^\w]+/).includes(t));
}
// The name of a job as GitHub may show it: a matrix has one per part, `part (1)`, and a `${{ }}` can become anything.
const shownAs = (name) => new RegExp(`^${name.split(/\$\{\{.*?\}\}/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}(?: \\(.*)?$`, "s");
const lookAlike = (a, b) => shownAs(a.name).test(b.name) || shownAs(b.name).test(a.name);

export function testWorkflows(files) {
  const found = [];
  for (const { path, text } of files ?? []) {
    const all = entries(text), on = under(all, "on");
    if (!/\bpull_request\b/.test(on.value) && !on.direct.some((e) => (e.key ?? e.value) === "pull_request")) continue;
    if (!runsOnDrafts(on)) continue;
    const jobs = under(all, "jobs"), tests = [], every = [];
    let job = null, inJob = 0;
    for (const e of jobs.inside) {
      if (jobs.direct.includes(e)) { every.push(job = { id: e.key, name: e.key }); inJob = 0; continue; }
      if (!job) continue;
      inJob ||= e.indent;
      if (e.key === "name" && e.indent === inJob && e.value) job.name = e.value;
      if (e.key === "run" && !tests.includes(job) && ehComandoPesado("Bash", { command: e.value })) tests.push(job);
    }
    // A test that could be taken for another job, or the other way round, would prove nothing.
    if (tests.some((t) => every.some((o) => !tests.includes(o) && lookAlike(t, o)))) continue;
    if (tests.length) found.push({ path, name: all.find((e) => e.indent === 0 && e.key === "name")?.value || path, jobs: tests });
  }
  return found;
}

// Of the jobs GitHub shows for a run of `workflow`, the ones that test.
// A name that matches nothing proves nothing: another job never stands for the tests. All of them only in a file of the owner's with no test recognised.
export function onlyTests(workflow, jobs) {
  if (!workflow.jobs.length) return jobs;
  const names = workflow.jobs.map((j) => shownAs(j.name));
  return jobs.filter((j) => names.some((n) => n.test(j.name)));
}

// --- What the test jobs of a commit say.
export const APPROVAL = ["waiting", "action_required"];
const TESTY = /test|spec|e2e/i;
const failed = (j) => FALHAS_DE_CI.includes(j.conclusion);
// The key of a job in `onMain`: two workflows may have a job with the same name.
export const jobKey = (j) => `${j.path} ${j.name}`;
// jobs: { run, path, id, name, status, conclusion, steps, attempt, otherRed?, whole?, gate? } of the commit's test workflows, latest attempt; null: could not read. `steps`: how many the job started.
// `otherRed`: a job of that run that is not a test failed. `whole`: from a file of the owner's where no test was recognised (onlyTests).
// `gate`: not a test, but it failed and the tests of its run never started.
// onMain: Map(jobKey -> conclusion) of main's last finished run; undefined: not read yet. rerun: Map(run -> did GitHub accept the new attempt).
// sentAt: when the commit was pushed. readAt: the last time GitHub answered. Returns { do }:
//   "wait"   "rerun" (ids: runs)   "green" (passed: [{ path, jobs }], skipped: job names; excused: jobs also red on main, ids: their runs with nothing else red)   "red" (failed: job names, ids: runs)
//   "compare" (the same: main does not say how those jobs go there)   "computer" (reason: a key of FALLBACK)
export function verdict({ jobs, onMain, rerun = new Map(), sentAt, readAt = sentAt, now, limitMs }) {
  const computer = (reason) => ({ do: "computer", reason }), wait = () => (now - sentAt >= limitMs ? computer("tooLong") : { do: "wait" });
  if (!Array.isArray(jobs)) return now - readAt >= ESPERA_DOS_TESTES ? computer("internet") : wait();
  if (!jobs.length) return now - sentAt >= ESPERA_DOS_TESTES ? computer("noRun") : wait();
  if (jobs.some((j) => j.status !== "completed" && !APPROVAL.includes(j.status))) return wait();
  const red = jobs.filter(failed);
  if (red.some((j) => !j.steps)) return computer("quota");
  if (red.length) {
    const again = red.filter((j) => j.attempt < 2 && rerun.get(j.run) !== false);
    const ask = [...new Set(again.map((j) => j.run))].filter((r) => !rerun.has(r));
    if (ask.length) return { do: "rerun", ids: ask };
    if (again.length) return wait();
    const there = (j) => onMain?.get(jobKey(j)), mine = red.filter((j) => !FALHAS_DE_CI.includes(there(j)));
    if (mine.length) return { do: !onMain || mine.some((j) => there(j) === "success") ? "red" : "compare", failed: mine.map((j) => j.name), ids: [...new Set(mine.map((j) => j.run))] };
    if (red.some((j) => j.gate)) return computer("skipped");
  }
  if (jobs.some((j) => APPROVAL.includes(j.status) || APPROVAL.includes(j.conclusion))) return computer("approval");
  if (jobs.some((j) => j.conclusion === "cancelled" || j.conclusion === "stale")) return computer("cancelled");
  const good = jobs.filter((j) => j.conclusion === "success"), rest = jobs.filter((j) => !failed(j) && j.conclusion !== "success");
  // In a file where no test was recognised, a skipped job may be the tests, unless the names say that they ran and it is something else.
  const maybeTests = (j) => j.whole && (TESTY.test(j.name) || !good.some((g) => g.path === j.path && TESTY.test(g.name)));
  if ((!good.length && !red.length) || rest.some(maybeTests)) return computer("skipped");
  const passed = [...new Set(good.map((j) => j.path))].map((path) => ({ path, jobs: good.filter((j) => j.path === path).map((j) => j.name) }));
  return { do: "green", passed, skipped: rest.map((j) => j.name), ...(red.length && { excused: red.map((j) => j.name), ids: [...new Set(red.filter((j) => !j.otherRed).map((j) => j.run))] }) };
}

// The log of `gh run view --log-failed` as the test runner wrote it: without `job<TAB>step<TAB>time` and colours.
export const testOutput = (log) => String(log ?? "").split(/\r?\n/).map((l) => l.replace(/^[^\t]*\t[^\t]*\t\uFEFF?\d{4}-\S+Z ?/, "").replace(/\u001b\[[\d;]*m/g, "")).join("\n");
// The Node test files where the failures of that output are, as paths of `cwd`. They go into a command: only plain names, of files that exist there.
export function testFilesIn(saida, cwd) {
  const found = new Set();
  for (const { arquivo, nome } of falhasDaSaida(saida)) {
    let parts = String(arquivo ?? nome).replace(/^file:\/\//, "").split("/").filter(Boolean);
    if (parts.includes("..") || !/\.test\.[cm]?js$/.test(parts.at(-1) ?? "")) continue;
    for (; parts.length; parts = parts.slice(1)) {
      const path = parts.join("/");
      if (/^[\w@.][\w@./-]*$/.test(path) && existsSync(join(cwd, path))) { found.add(path); break; }
    }
  }
  return [...found];
}

// The workflows a card waits for: the owner's (`chosen`, paths), or those that test. A chosen one where no test was recognised counts whole.
export function workflowsToWait(files, chosen = null) {
  const found = testWorkflows(files);
  if (!chosen) return found;
  return chosen.filter((path) => files.some((f) => f.path === path)).map((path) => found.find((w) => w.path === path) ?? { path, name: path, jobs: [] });
}
// The last event that says what ran: a deferred check ran nothing.
export const lastTested = (lidos) => lidos.findLast((e) => e.tipo === "last-check" || (e.tipo === "checagem" && !e.dados?.deferred))?.dados ?? null;
// Dev closed with its check left for the end (`deferred`), and the code at `cabeca` was not tested yet.
export const owesLastCheck = (lidos, cabeca) => Boolean(lidos.findLast((e) => e.tipo === "checagem" && e.dados?.ok === true)?.dados.deferred) && lastCheckDue(lidos, cabeca);

// The draft of this card that is not ready yet: { pr, commit }, or null. A finished card that goes back to work has the old PR in `card.pr`.
// `draft-closed`: it was merged or closed, by the owner or by Cancel.
export const openDraft = (lidos) => lidos.slice(lidos.findLastIndex((e) => e.tipo === "pr" || e.tipo === "draft-closed") + 1).findLast((e) => e.tipo === "draft-pr")?.dados ?? null;

// Does the code at `cabeca` still owe its last check? A check that ran whole on the computer, as before this one existed, counts.
export const lastCheckDue = (lidos, cabeca) => !cabeca || !lidos.some((e) => e.dados?.ok === true && e.dados.cabeca === cabeca
  && (e.tipo === "last-check" || (e.tipo === "checagem" && !e.dados.deferred)));
