// GitHub reading by the PR watcher, by a card's last check, by the main watch and by the issues that become tasks, with the server gh. It writes only two things: `gh run rerun --failed` and `gh run cancel`.
// Every failure becomes null (or { erro }): the watcher tries again on the next pass, nothing here throws.
import { executar as executarPadrao } from "../claude-code/proc.mjs";
import { ambienteGit } from "../claude-code/safe-git.mjs";
import { APPROVAL, jobKey, onlyTests } from "./github-check.mjs";
import { FALHAS_DE_CI, semSuperados } from "./watchdog-rules.mjs";

const UMA_HORA = 3_600_000;
const FIM_DO_LOG = 8000;
const CORTADA = Symbol("cortada");

export function numeroDaPR(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? "").trim());
  return m ? { slug: m[1], numero: Number(m[2]) } : null;
}

const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };
const linhas = (texto) => String(texto ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

export function criarLeitorGitHub({ executar = executarPadrao, agora = Date.now } = {}) {
  const gh = async (args, extra = {}) => {
    try {
      const r = await executar("gh", args, { ambiente: ambienteGit({ GIT_TERMINAL_PROMPT: "0" }), ...extra });
      return r.status === 0 ? r : null;
    } catch { return null; }
  };

  let eu = null; // { login, ate }
  async function quemSouEu() {
    if (eu && agora() < eu.ate) return eu.login;
    const r = await gh(["api", "user", "--jq", ".login"]);
    const login = r ? r.stdout.trim() : "";
    if (!login) return null;
    eu = { login, ate: agora() + UMA_HORA };
    return login;
  }

  async function lerPR({ slug, numero }) {
    const r = await gh(["pr", "view", String(numero), "--repo", slug, "--json", "state,headRefOid,headRefName"]);
    const pr = r && json(r);
    if (!pr?.state || !pr.headRefOid) return null;
    return { estado: pr.state, sha: pr.headRefOid, branch: pr.headRefName };
  }

  async function runsDoCommit({ slug, branch, sha }) {
    const r = await gh(["run", "list", "--repo", slug, "--branch", branch, "--limit", "50", "--json", "databaseId,name,status,conclusion,attempt,headSha,startedAt,workflowDatabaseId,event"]);
    const lista = r && json(r);
    if (!Array.isArray(lista)) return null;
    const outros = await deFora(slug, sha);
    return outros && [...semSuperados(lista.filter((x) => x.headSha === sha).map((x) => ({ id: x.databaseId, nome: x.name, status: x.status, conclusao: x.conclusion || null, tentativa: x.attempt ?? 1, inicio: x.startedAt || null,
      ...(x.workflowDatabaseId && { fluxo: `${x.workflowDatabaseId} ${x.event}` }) }))), ...outros];
  }

  // Checks and statuses other services (CircleCI, Vercel) put on a commit; Actions jobs are already in `run list`. `fora`: their page
  // (no rerun and no log from here). All pages, trimmed by jq so a large matrix fits. null: could not read them all.
  async function deFora(slug, ref) {
    const ler = async (rota, jq) => {
      const lista = await itens(`repos/${slug}/commits/${ref}/${rota}?per_page=100`, jq);
      return lista === CORTADA ? null : lista;
    };
    const checks = await ler("check-runs", ".check_runs[] | {id,name,status,conclusion,started_at,completed_at,html_url,app:{slug:.app.slug}} | tojson");
    const statuses = checks && await ler("status", ".statuses[] | {id,context,state,target_url,created_at} | tojson");
    return statuses && [
      ...checks.filter((c) => c.app?.slug !== "github-actions").map((c) => ({ id: `check-${c.id}`, nome: c.name, status: c.status, conclusao: c.conclusion || null, tentativa: 1, inicio: c.started_at || null, fim: c.completed_at || null, fora: c.html_url ?? "" })),
      ...statuses.map((s) => ({ id: `status-${s.id}`, nome: s.context, status: s.state === "pending" ? "in_progress" : "completed", conclusao: s.state === "pending" ? null : s.state === "success" ? "success" : "failure", tentativa: 1, inicio: s.created_at || null, fora: s.target_url ?? "" })),
    ];
  }

  // Every check of a commit, on any branch (the main watch, main-watch.mjs): the Actions runs, with start and end, and the outside ones. null: could not
  // read them all.
  async function checksDoCommit({ slug, sha }) {
    const runs = await itens(`repos/${slug}/actions/runs?head_sha=${sha}&per_page=100`,
      ".workflow_runs[] | {id,name,status,conclusion,attempt:.run_attempt,started:.run_started_at,updated:.updated_at,workflow:.workflow_id,event} | tojson");
    if (!runs || runs === CORTADA) return null;
    const outros = await deFora(slug, sha);
    return outros && [...semSuperados(runs.map((x) => ({ id: x.id, nome: x.name, status: x.status, conclusao: x.conclusion || null, tentativa: x.attempt ?? 1,
      inicio: x.started || null, fim: x.status === "completed" ? x.updated || null : null, ...(x.workflow && { fluxo: `${x.workflow} ${x.event}` }) }))), ...outros];
  }

  // The first parent of a commit. null: could not read it.
  async function paiDoCommit({ slug, sha }) {
    const r = await gh(["api", `repos/${slug}/commits/${sha}`, "--jq", ".parents[0].sha"]);
    const pai = r?.stdout.trim();
    return /^[0-9a-f]{40}$/.test(pai ?? "") ? pai : null;
  }

  // Does the repo have an active Actions workflow? null: could not know.
  async function temWorkflows({ slug }) {
    const r = await gh(["api", `repos/${slug}/actions/workflows?per_page=100`]);
    const lido = r && json(r), lista = lido?.workflows;
    if (!Array.isArray(lista)) return null;
    return lista.some((w) => w?.state === "active") || lido.total_count > lista.length;
  }

  // Does the repo have tests on GitHub (an active Actions workflow, or an outside check on the default branch or on a recent PR, for
  // the services that only run there)? null: could not know.
  async function temTestes({ slug }) {
    const actions = await temWorkflows({ slug });
    if (actions !== false) return actions;
    const outros = await deFora(slug, "HEAD");
    if (!outros || outros.length) return outros && true;
    const p = await gh(["pr", "list", "--repo", slug, "--state", "all", "--limit", "10", "--json", "statusCheckRollup"]);
    const prs = p && json(p);
    if (!Array.isArray(prs)) return null;
    return prs.some((pr) => (pr.statusCheckRollup ?? []).some((c) => c.__typename === "StatusContext" || !c.workflowName));
  }

  // `whole`: every job, for a run that was cancelled.
  async function rodarDeNovo({ slug, id, whole = false }) {
    const r = await gh(["run", "rerun", String(id), ...(whole ? [] : ["--failed"]), "--repo", slug]);
    return r ? { ok: true } : { erro: `não consegui rodar de novo o run ${id}` };
  }

  async function logDaFalha({ slug, id }) {
    // `fim`: executar keeps the end of the log, not the first 4 MB (the end is where the job broke).
    const r = await gh(["run", "view", String(id), "--repo", slug, "--log-failed"], { tempo: 60_000, fim: FIM_DO_LOG });
    return r ? r.stdout.slice(-FIM_DO_LOG) : `(não consegui ler o log do run ${id})`;
  }

  // What a job's failed steps printed, without GitHub's columns (job, step, time) and colours, for falhasDaSaida. null: could not read it whole.
  async function jobLog({ slug, id }) {
    if (!Number.isSafeInteger(id)) return null;
    const r = await gh(["run", "view", "--job", String(id), "--repo", slug, "--log-failed"], { tempo: 60_000 });
    return !r || r.cortado ? null : r.stdout.replace(/^[^\t\n]*\t[^\t\n]*\t\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, "").replace(/\x1b\[[\d;]*m/g, "");
  }

  // null: gh failed. CORTADA: the output passed executar's cap and the list would come half.
  async function itens(caminho, jq = ".[] | tojson") {
    const r = await gh(["api", "--paginate", caminho, "--jq", jq]);
    if (!r) return null;
    if (r.cortado) return CORTADA;
    const out = [];
    for (const l of linhas(r.stdout)) {
      try { out.push(JSON.parse(l)); } catch { return null; }
    }
    return out;
  }

  const converter = (prefixo, x, local = null) => ({ id: `${prefixo}-${x.id}`, autor: x.user?.login ?? "", bot: x.user?.type === "Bot", texto: x.body ?? "", url: x.html_url ?? "", local });

  // A partial list never comes back: with cut output, { erro } (the watcher warns on the card); with gh failing, null. Stops at the
  // first source that fails.
  async function comentarios({ slug, numero }) {
    const base = `repos/${slug}`;
    const fontes = [];
    for (const caminho of [`${base}/issues/${numero}/comments`, `${base}/pulls/${numero}/comments`, `${base}/pulls/${numero}/reviews`]) {
      const lista = await itens(caminho);
      if (lista === CORTADA) return { erro: "a lista de comentários desta PR passou do teto de 4 MB do executar" };
      if (!lista) return null;
      fontes.push(lista);
    }
    const [gerais, deLinha, reviews] = fontes;
    return [
      ...gerais.map((x) => converter("ic", x)),
      ...deLinha.map((x) => converter("rc", x, x.path ? `${x.path}:${x.line ?? x.original_line ?? ""}` : null)),
      ...reviews.filter((x) => String(x.body ?? "").trim()).map((x) => converter("rv", x)),
    ];
  }

  // --- A card's last check. `workflows`: those that test (testWorkflows). Every reading is whole or null.
  const RUN = "{id,path,name,event,status,conclusion,attempt:.run_attempt} | tojson";
  const JOB = "{id,name,status,conclusion,attempt:.run_attempt,steps:([.steps[]? | select(.status != \"queued\" and .status != \"pending\")] | length)} | tojson";
  const whole = (list) => (list === CORTADA ? null : list);
  async function runsAt({ slug, sha, workflows }) {
    const runs = whole(await itens(`repos/${slug}/actions/runs?head_sha=${sha}&event=pull_request&per_page=100`, `.workflow_runs[] | ${RUN}`));
    // The newest run of each workflow: GitHub starts another one when the PR changes state.
    return runs && workflows.map((w) => ({ w, run: runs.filter((r) => r.path === w.path).sort((a, b) => b.id - a.id)[0] })).filter((x) => x.run);
  }
  // While the run goes on, GitHub does not list a job that waits for another one (`needs`): the run's own line (`run-<id>`) keeps the check waiting.
  async function jobsOf(slug, { w, run }) {
    const jobs = whole(await itens(`repos/${slug}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, `.jobs[] | ${JOB}`));
    if (!jobs) return null;
    // Waiting for approval, or refused before starting: the run has no job, and speaks for itself.
    const same = { run: run.id, path: w.path, attempt: run.attempt ?? 1 }, itself = { ...same, id: `run-${run.id}`, name: w.name, status: run.status, conclusion: run.conclusion || null, steps: 0 };
    if (!jobs.length) return [itself];
    const tests = onlyTests(w, jobs), otherRed = jobs.filter((j) => !tests.includes(j) && FALHAS_DE_CI.includes(j.conclusion)).map((j) => j.name);
    const done = run.status === "completed", cancelled = done && run.conclusion === "cancelled";
    // Cancelled before the tests started: GitHub shows them as skipped, or does not show them.
    const told = (j) => ({ ...same, id: j.id, name: j.name, status: j.status, conclusion: (cancelled && j.conclusion === "skipped" ? "cancelled" : j.conclusion) || null, steps: j.steps ?? 0 });
    const list = tests.map((j) => ({ ...told(j), ...(otherRed.length && { otherRed }), ...(!w.jobs.length && { whole: true }) }));
    if (done && !cancelled && otherRed.length && !list.some((j) => j.conclusion === "success" || FALHAS_DE_CI.includes(j.conclusion))) {
      return jobs.filter((j) => FALHAS_DE_CI.includes(j.conclusion)).map((j) => ({ ...told(j), gate: true }));
    }
    if (!list.length && done) return [{ ...itself, conclusion: cancelled ? "cancelled" : "skipped" }]; // it ended, and no test was in it
    const unseen = w.jobs.filter((t) => !onlyTests({ jobs: [t] }, jobs).length);
    if (done) return [...list, ...unseen.map((t) => ({ ...itself, id: `run-${run.id}-${t.id}`, name: t.name, conclusion: cancelled ? "cancelled" : "skipped" }))];
    // What waits for an approval is another job: every test is already in the list.
    if (APPROVAL.includes(run.status) && w.jobs.length && !unseen.length) return list;
    return list.every((j) => j.status === "completed") ? [...list, itself] : list;
  }
  // Did GitHub end this red run without starting any of its red jobs? It does so when the account is out of quota or payment. A run with no job at all is
  // something else: a workflow file GitHub refused. null: could not read.
  async function neverStarted({ slug, id }) {
    const jobs = whole(await itens(`repos/${slug}/actions/runs/${id}/jobs?filter=latest&per_page=100`, `.jobs[] | ${JOB}`));
    const red = jobs?.filter((j) => FALHAS_DE_CI.includes(j.conclusion));
    return red ? red.length > 0 && red.every((j) => !j.steps) : null;
  }
  async function testJobs({ slug, sha, workflows }) {
    const runs = await runsAt({ slug, sha, workflows });
    if (!runs) return null;
    const all = await Promise.all(runs.map((x) => jobsOf(slug, x)));
    return all.includes(null) ? null : all.flat();
  }
  // How each test job ended in the last finished run of `branch`: Map(jobKey -> { conclusion, id }), of all its jobs. null: could not read.
  async function mainJobs({ slug, branch, workflows }) {
    const found = new Map();
    for (const w of workflows) {
      const route = `repos/${slug}/actions/workflows/${encodeURIComponent(w.path.split("/").pop())}/runs?branch=${encodeURIComponent(branch)}&status=completed&per_page=20`;
      const r = await gh(["api", route, "--jq", `.workflow_runs[] | ${RUN}`]);
      let runs;
      try { runs = r && !r.cortado ? linhas(r.stdout).map((l) => JSON.parse(l)) : null; } catch { runs = null; }
      if (!runs) return null;
      // A pull request from a fork may come from a branch with the same name.
      const run = runs.find((x) => x.event !== "pull_request" && x.event !== "pull_request_target" && ["success", ...FALHAS_DE_CI].includes(x.conclusion));
      const jobs = run ? await jobsOf(slug, { w: { ...w, jobs: [] }, run }) : [];
      if (!jobs) return null;
      for (const j of jobs) found.set(jobKey(j), { conclusion: j.conclusion, id: j.id });
    }
    return found;
  }
  async function cancelRuns({ slug, sha, workflows }) {
    for (const { run } of (await runsAt({ slug, sha, workflows })) ?? []) if (run.status !== "completed") await gh(["run", "cancel", String(run.id), "--repo", slug]);
  }

  // --- The issues that become tasks (issue-tasks.mjs). Every reading is whole or null.
  // Open issues with the label, oldest first, without the pull requests GitHub lists among them. The text is cut here, so a hundred long ones fit.
  const labelledIssues = async ({ slug, label }) => whole(await itens(`repos/${slug}/issues?labels=${encodeURIComponent(label)}&state=open&sort=created&direction=asc&per_page=100`,
    '.[] | select(.pull_request | not) | {number,title,body:((.body // "")[0:20000]),updated:.updated_at} | tojson'));
  // Who put the label that is on the issue now: { login, type }, both null when the account is gone. null: could not know.
  async function whoLabelled({ slug, number, label }) {
    const all = whole(await itens(`repos/${slug}/issues/${number}/events?per_page=100`, '.[] | select(.event == "labeled") | {label:.label.name,login:.actor.login,type:.actor.type} | tojson'));
    const last = all?.findLast((e) => String(e.label).toLowerCase() === label.toLowerCase());
    return last ? { login: last.login ?? null, type: last.type ?? null } : null;
  }
  // `permission` says admin, write, read or none: maintain comes as write, triage as read. null: could not read it.
  async function canWrite({ slug, login }) {
    const r = await gh(["api", `repos/${slug}/collaborators/${encodeURIComponent(login)}/permission`, "--jq", ".permission"]);
    const p = r?.stdout.trim();
    return p ? ["admin", "write"].includes(p) : null;
  }

  return { labelledIssues, whoLabelled, canWrite, neverStarted, testJobs, mainJobs, cancelRuns, quemSouEu, lerPR, runsDoCommit, checksDoCommit, paiDoCommit, temTestes, temWorkflows, rodarDeNovo, logDaFalha, jobLog, comentarios };
}
