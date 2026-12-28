// The last check of a card on GitHub: which workflows of a repository test a pull request, what their jobs say about a commit, and whether a card
// still owes that check. Pure; watchdog.mjs reads GitHub and pipeline.mjs acts.
//   testWorkflows(files) -> [{ path, name, jobs: [{ id, name }] }]      onlyTests(workflow, jobs) -> the test ones
//   verdict({ jobs, ... }) -> { do, ... }      lastCheckDue(lidos, cabeca)
import { ehComandoPesado } from "../claude-code/heavy-command.mjs";
import { ESPERA_DOS_TESTES, FALHAS_DE_CI } from "./watchdog-rules.mjs";

// Why the check runs on the computer after all, as the card says it.
export const FALLBACK = Object.freeze({
  internet: "Não consegui ler os testes no GitHub. Vou testar no computador.",
  quota: "O GitHub não começou os testes. A cota de testes da conta pode ter acabado. Vou testar no computador.",
  cancelled: "Os testes no GitHub foram cancelados. Vou testar no computador.",
  approval: "O GitHub está esperando uma aprovação para rodar os testes. Vou testar no computador.",
  noRun: "O GitHub não começou nenhum teste em 10 minutos. Vou testar no computador.",
  skipped: "O GitHub pulou todos os testes desta PR. Vou testar no computador.",
  tooLong: "Os testes no GitHub passaram do tempo. Vou testar no computador.",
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

export function testWorkflows(files) {
  const found = [];
  for (const { path, text } of files ?? []) {
    const all = entries(text), on = under(all, "on");
    if (!/\bpull_request\b/.test(on.value) && !on.direct.some((e) => (e.key ?? e.value) === "pull_request")) continue;
    const jobs = under(all, "jobs"), tests = [];
    let job = null, inJob = 0;
    for (const e of jobs.inside) {
      if (jobs.direct.includes(e)) { job = { id: e.key, name: e.key }; inJob = 0; continue; }
      if (!job) continue;
      inJob ||= e.indent;
      if (e.key === "name" && e.indent === inJob && e.value) job.name = e.value;
      if (e.key === "run" && !tests.includes(job) && ehComandoPesado("Bash", { command: e.value })) tests.push(job);
    }
    if (tests.length) found.push({ path, name: all.find((e) => e.indent === 0 && e.key === "name")?.value || path, jobs: tests });
  }
  return found;
}

// Of the jobs GitHub shows for a run of `workflow`, the ones that test. A matrix shows one per part: `part (1)`. When the names cannot be matched, all of them.
export function onlyTests(workflow, jobs) {
  const names = workflow.jobs.map((j) => j.name);
  if (names.some((n) => n.includes("${{"))) return jobs;
  const tests = jobs.filter((j) => names.some((n) => j.name === n || j.name.startsWith(`${n} (`)));
  return tests.length ? tests : jobs;
}

// --- What the test jobs of a commit say.
const APPROVAL = ["waiting", "action_required"];
const failed = (j) => FALHAS_DE_CI.includes(j.conclusion);
// jobs: { run, id, name, status, conclusion, steps, attempt } of the commit's test workflows, latest attempt; null: could not read. `steps`: how many the job started.
// onMain: Map(job name -> conclusion) of main's last finished run, or null. rerun: Map(run -> did GitHub accept the new attempt).
// sentAt: when the commit was pushed. readAt: the last time GitHub answered. Returns { do }:
//   "wait"   "rerun" (ids: runs)   "green" (excused: jobs also red on main, ids: their runs)   "red" (failed: job names, ids: runs)   "computer" (reason: a key of FALLBACK)
export function verdict({ jobs, onMain = null, rerun = new Map(), sentAt, readAt = sentAt, now, limitMs }) {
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
    const mine = red.filter((j) => !FALHAS_DE_CI.includes(onMain?.get(j.name)));
    if (mine.length) return { do: "red", failed: mine.map((j) => j.name), ids: [...new Set(mine.map((j) => j.run))] };
  }
  if (jobs.some((j) => APPROVAL.includes(j.status) || APPROVAL.includes(j.conclusion))) return computer("approval");
  if (jobs.some((j) => j.conclusion === "cancelled" || j.conclusion === "stale")) return computer("cancelled");
  if (red.length) return { do: "green", excused: red.map((j) => j.name), ids: [...new Set(red.map((j) => j.run))] };
  return jobs.some((j) => j.conclusion === "success") ? { do: "green" } : computer("skipped");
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

// Does the code at `cabeca` still owe its last check? A check that ran whole on the computer, as before this one existed, counts.
export const lastCheckDue = (lidos, cabeca) => !cabeca || !lidos.some((e) => e.dados?.ok === true && e.dados.cabeca === cabeca
  && (e.tipo === "last-check" || (e.tipo === "checagem" && !e.dados.deferred)));
