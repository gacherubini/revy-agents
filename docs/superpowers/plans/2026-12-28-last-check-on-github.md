# Last check on GitHub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the check of a card's last batch, and its repeats after each fix, run on GitHub when the repository has tests there, and on the computer when GitHub does not answer.

**Architecture:** `depoisDoCommit` stops running the last batch's check and records it as deferred. `seguir` gains one step between the review and QA: the last check.
It pushes a draft PR and reads GitHub until there is a verdict; without one, today's check runs on the computer. Rules are pure and live in a new file; GitHub reads
stay in `watchdog.mjs`; pushes stay in `cycle.mjs`.

**Tech Stack:** Node 24, `node --test`, PostgreSQL for the pipeline tests, `gh`.

**Spec:** `docs/superpowers/specs/2026-12-28-developer-capacity-design.md`, part 2.

**Builds on:** the branch `waiting-frees-slot` (part 1, step 1).

## Global Constraints

- New names, comments, tests and docs in English. On-screen text in Portuguese inside `tx('...')`, with its English in `site/public/languages/en.mjs`.
- "I could not read it" never counts as green. A skipped test is not a passed one.
- With the GitHub check on, nothing is pushed before the reviews the card's level asks for have passed.
- A private repository that was not turned on never pushes before the PR, as today.
- The switch ships **off for every repository** until one real card has gone through on a public repository. Turning the default on for public ones is its own commit.
- No new dependency: there is no YAML parser in the project.
- The computer's heavy turn is only asked for when the check falls back to it. Waiting for GitHub takes no place and no turn.

## Decisions this plan makes

- The deferred check is the `checagem` event with `{ ok: true, deferred: true, cabeca }`. `ok: true` keeps the readers that only ask "did the loop close". The readers
  that ask "what was tested" skip it: the PR body, `passouNaChecagem`, `oQueNaoRodouNaChecagem`, and the commit the next check starts from (`stages.mjs`, `desde`).
- The last check is the event `last-check`: `{ ok, where: "github" | "computer", cabeca, pr?, workflows?, reason?, excused? }`. It is due when no green one exists for the commit.
- While it runs the card is `fazendo`, at stage `review`, in the phase `github`. A restart or Stop at a check stage goes back through `seguir`, which works out again what is
  missing, finds the same draft PR and the same runs, and goes on waiting.
- `card.pr` stays empty until the PR is ready. The draft lives in the event `draft-pr` and in the conversation's `prAberta`, which `entregarCard` already reuses.
- GitHub is asked every 30 s for the first 10 minutes, then every 60 s. No run 10 minutes after the push is a fallback (`ESPERA_DOS_TESTES`). The ceiling is twice the project's
  test time limit, at least 60 minutes.
- "No quota" is a run that ends in `failure` or `startup_failure` with no job that started a step. It is a fallback, not a red.

## Review Focus

1. The dashboard restarts, or the person presses Stop, while GitHub tests: nothing is pushed twice, Dev does not run again, and the wait goes on.
2. A workflow that skips drafts: the card must not reach QA as "tested", nor wait 10 minutes on every fix.
3. The owner merges or closes the draft while Dev or QA is running: the card ends, and its `claude` closes.
4. A path filter, or a matrix in which one job is skipped and the others pass: green only if at least one test job passed and none failed.
5. The code changed after a green result (QA sent it back): the old green does not count for the new commit.

---

### Task 1: The rules

**Files:** Create `ops/pipeline/github-check.mjs`, `ops/pipeline/github-check.test.mjs`.

**Interfaces — produces:**
- `testWorkflows(files: { path, text }[]) -> { path, name, jobs: { id, name }[] }[]`: workflows with `pull_request` in `on` and a `run` step that `ehComandoPesado("Bash", { command })`
  recognises. `jobs` holds the jobs with such a step. Line-based: `on` as a word, a list or a map; `run` on one line or as a block (`|`, `>`).
- `verdict({ jobs, onMain, rerun, sentAt, now, limitMs }) -> { do: "wait" | "rerun" | "green" | "red" | "computer", ids?, failed?, excused?, reason? }`. `jobs`: those of the commit's test
  workflows, `{ run, id, name, status, conclusion, steps }`, or null when unread. `onMain`: `Map(name -> conclusion)` of main's latest finished run, or null.
- `onlyTests(workflow, jobs) -> jobs`: of the jobs GitHub shows for a run, the ones that test, matrix parts included; all of them when the names cannot be matched.
- `FALLBACK`: the reasons, as on-screen sentences: `internet`, `quota`, `cancelled`, `approval`, `noRun`, `skipped`, `tooLong`.
- `lastCheckDue(lidos, cabeca) -> boolean`.

- [ ] **Step 1: Failing tests**, one per line:
  - `on: pull_request`, `on: [push, pull_request]` and the map form are recognised; `on: push` alone is not
  - `run: npm test`, a block with `pytest` on its second line, and `node --test` are tests; `eslint .`, `docker build` and a commented line are not
  - a workflow with a lint job and a test job names only the test job
  - verdict: all passed → green; one running → wait; one failed, first time → rerun; failed again → red; failed again and red on main too → green with `excused`
  - failed again with `onMain` null → red with `failed`, so the caller compares on the computer
  - every test job skipped → computer/`skipped`; one passed and one skipped → green
  - cancelled → computer/`cancelled`; waiting for approval → computer/`approval`; no run at 9 min 59 s → wait, at 10 min → computer/`noRun`
  - failed with no step started → computer/`quota`; unread → wait, and computer/`internet` after 10 minutes unread; past the limit → computer/`tooLong`
  - `lastCheckDue`: true with no event, true for another commit, false with a green one on this commit
- [ ] **Step 2:** `node --test ops/pipeline/github-check.test.mjs` → FAIL, module not found
- [ ] **Step 3:** implement
- [ ] **Step 4:** same command → PASS
- [ ] **Step 5:** commit `Decide what a card's GitHub tests say`

### Task 2: Reading and writing GitHub

**Files:** Modify `ops/pipeline/watchdog.mjs`, `ops/claude-code/cycle.mjs`; tests beside each.

**Interfaces — produces:**
- `github.testJobs({ slug, sha, workflows }) -> jobs | null` (latest attempt of each run), `github.mainJobs({ slug, branch, workflows }) -> Map | null`, `github.cancelRuns({ slug, sha }) -> void`.
- `ciclo.entregarCard({ ..., draft: true })`: opens the PR as a draft with the title and a body that says the card is still being tested. A PR already open is pushed to and keeps its state.
- `ciclo.markReady({ conversa }) -> { ok } | { erro }`, `ciclo.closeDraft({ conversa }) -> { ok } | { erro }`: only on the PR this conversation opened, and only while it is a draft.
- `ciclo.workflowFiles({ conversa }) -> { path, text }[]`: read from `origin/<default>`, never from the card's own change.

- [ ] **Step 1: Failing tests** with the fake `executar`: exact `gh` arguments of each call; a failing or cut `gh` → null; `closeDraft` on a ready PR and on someone else's PR → refused, no call;
  `entregarCard({ draft: true })` twice → one `pr create`, two pushes; a workflow the card itself added is not in `workflowFiles`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS
- [ ] **Step 5:** commit `Open a card's PR as a draft and read its test jobs`

### Task 3: The setting

**Files:** Modify `ops/pipeline/config.mjs`, `ops/agent/agents.mjs`, `ops/pipeline/pipeline.mjs` (`githubRepos`), `site/server/pipeline.mjs`, `site/public/pipeline-config.mjs`, `site/public/languages/en.mjs`; tests beside each.

**Interfaces — produces:** `githubCheck(block, repo, { privado }) -> { on, chosen, workflows: string[] | null }`, from the agent's `esteira.github["owner/name"]`, compared without case: the agent sheet
already has a way to save and check it. An invalid entry is dropped, so a typo does not take the whole block to the default.
`GITHUB_CHECK_DEFAULT = { public: false, private: false }`.

- [ ] **Step 1: Failing tests:** missing, on, off, and an invalid value → not chosen; saving keeps the other repositories and settings; only the owner can save; a private repository shows the quota warning;
  a repository with no recognised tests shows the list of workflows to choose from; both languages
- [ ] **Step 2:** run → FAIL. **Step 3:** implement with `gravarAtomico`. **Step 4:** run → PASS
- [ ] **Step 5:** commit `Let the owner choose where a repository's last check runs`

### Task 4: The card's path

**Files:** Modify `ops/pipeline/pipeline.mjs`, `ops/pipeline/stages.mjs`; create `ops/pipeline/last-check.test.mjs`.

**Interfaces — consumes:** Tasks 1–3. **Produces:** `lastCheck(card, despacho, entrada, cabeca)`, called by `seguir` after the review and before QA or the PR.

- [ ] **Step 1: Failing tests** with a fake GitHub:
  - off, or a repository the server cannot push to: the calls and events are the same as today
  - on: an earlier batch is checked on the computer; the last one runs nothing there and records `deferred`
  - the order is review and security, conflict check, draft, green, QA, ready; with the review failing, nothing is pushed
  - red twice: Dev gets the log, only the change is reviewed again, and the second check goes to the same PR
  - red on main too: goes on, `excused` is saved, and the watcher does not send the card back for that job on that commit
  - each fallback reason: the check runs on the computer in the heavy turn, over the whole card, and the card says why
  - a repository whose drafts are skipped is remembered, and the next check goes straight to the computer
  - green on one commit, then QA sends it back: the new commit is checked again
  - the PR body and QA name the workflows that ran, and never say that everything was tested
  - brakes: the draft does not reset them; the ready PR does
  - waiting for GitHub: `occupies` is false, the heavy turn is free, and publishing the dashboard is not held
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run it with `pipeline-pr`, `revision` and `many-cards-turn` → PASS
- [ ] **Step 5:** commit `Run a card's last check on GitHub, before QA`

### Task 5: Stop, cancel, restart, and the owner's own hands

**Files:** Modify `ops/pipeline/pipeline.mjs`; test `ops/pipeline/last-check.test.mjs`.

- [ ] **Step 1: Failing tests:**
  - Stop cancels the run, and Resume starts it again on the same PR, without Dev
  - a restart during the wait: no second push and no second PR, and the wait goes on
  - Cancel closes the draft and leaves the branch; a ready PR is not closed
  - the draft merged on GitHub while Dev, the wait or QA runs: the card is `feito` and its `claude` closes; closed: `cancelado`
  - a comment on the draft is handled once the PR is ready
  - "Send to main" still refuses a red PR
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS
- [ ] **Step 5:** commit `Stop, cancel and restart a card that is testing on GitHub`

### Task 6: What the person sees

**Files:** Modify `ops/pipeline/progress.mjs`, `ops/pipeline/time.mjs`, `site/public/pipeline-conversation.mjs`, `site/public/languages/en.mjs`, `ops/pipeline/AGENTS.md`, `docs/en/` where the Developer is described; tests beside each.

- [ ] **Step 1: Failing tests:** "Testando no GitHub" with a link to the PR and the time so far; the fallback sentence; the red one; both languages; time on GitHub counts as tests, not as Dev
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS, and look at the screen in both themes and on a phone width
- [ ] **Step 5:** commit `Show when a card is testing on GitHub`

### Task 7: One real card, then the default

Needs the owner's yes: it spends their subscription and pushes to a repository of theirs.

- [ ] **Step 1:** run one small card on a public repository with the switch on. Write down, in the spec, what happened at each step and how long it took.
- [ ] **Step 2:** failing test: a public repository nobody chose for is on, a private one is off. Set `GITHUB_CHECK_DEFAULT.public = true`. Run → PASS
- [ ] **Step 3:** commit `Turn the GitHub check on for public repositories`
