# The Developer on Your Computer: Proof Plan (step 1 of 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** One real card goes from request to PR on a Windows PC, with its list, conversation and queue on another machine, to answer the two unknowns of the design.

**Architecture:** Throwaway, on its own branch, never merged. The pipeline (`criarEsteira`) runs in a plain Node process on the PC. Where it expects a database it gets an object that sends the
name and arguments of a `cards.mjs` operation to the server over HTTPS. The server keeps Postgres and runs the operation.

**Tech Stack:** Node 24, no new dependency. HTTPS requests plus one long request for what comes down: the path the app already uses for notices (`/api/push/avisos`).

**Spec:** `docs/superpowers/specs/2026-12-28-developer-on-your-computer-design.md`

## What the code already gives

- `ops/pipeline/pipeline.mjs` never writes SQL: it passes `banco` to functions of `cards.mjs`. The one other user is `criarNoAr` (deploy), which stays on the server.
- It reaches the outside only by what `criarEsteira` receives: `claudeCode.rodarEtapa`, `ciclo`, `conversas` (`registrar`, `renomear`), `registrarPasso`, `avisos`, `github`.
- `site/server/server.mjs:521` is the only place that starts it. The dashboard's `ligarApps` and `criarTelegramNoPainel` also use the object it returns.
- `desktop/local/local-mode.mjs` starts a whole dashboard with Postgres and the gateway. The proof must not need any of the three.

## The questions, and what counts as an answer

| Question | Yes | No |
|---|---|---|
| Does the pipeline run without the rest of the dashboard? | the card reaches a PR with only the home process running | the list of what it asked for that is not there |
| Does the link pass Cloudflare Access? | an operation and a long request work with the app's own signed-in session | what Access answered, and the smallest change that lets it through |
| Does the pipeline hold up on Windows? | same card, no change by hand | each failure, with its file and line |
| How long does each operation take over the link? | median and worst, for the real card | |

## Global Constraints

- The card goes to a repository made for this, never to a real one, and the server is a test one: never the owner's live server.
- The test server listens on this computer only. Nothing is published and no port is opened without the owner's yes.
- Running a real card spends the owner's Claude subscription: only after their yes, one card, `rapida` level.
- No secret of the server goes down: the home process gets no `.env` and no `privado/`.
- Only operations on a fixed list, by name. Never free SQL.

## Review Focus

- A date that crosses the link comes back as text: `card.fim`, `evento.quando` and `naoAntesDe` must be dates again.
- An operation that fails on the server must fail at home with the same `status` (the pipeline reads `e.status === 409`).
- The same write sent twice, after a cut, must not write two events.
- Windows paths in the card's folder and in the commands of the check.
- The PC sleeping in the middle of a stage.

### Task 1: The cards from far away

**Files:** Modify `ops/pipeline/cards.mjs`. Create `ops/pipeline/link/operations.mjs`, `ops/pipeline/link/operations.test.mjs`.

**Interfaces:** Produces `remoteCards(send) -> banco`, where `send(name, args) -> Promise<result>`, and `runOperation(banco, name, args) -> Promise<result>`, which refuses a name outside `OPERATIONS`.
In `cards.mjs`, each exported function that takes `banco` starts with the remote one when `banco.call` exists.

- [x] Failing test: every function of `cards.mjs` that takes `banco` is in `OPERATIONS`, or in a short list of server-only ones with the reason. A new function in neither list fails.
- [x] Failing test: through `remoteCards` with a JSON round trip, `criarCard`, `lerCard`, `mudar` with a wrong `despacho` (null), `evento` and `eventos` give what they give directly, dates included.
- [x] Failing test: `runOperation(banco, "consultar", ["select 1"])` is refused.
- [x] Implement, run, commit.

### Task 2: The whole pipeline over it

**Files:** Create `ops/pipeline/link/pipeline.test.mjs`.

- [x] Run the existing `last-check`, `pipeline` and `heavy-turn` cases with `banco` behind `remoteCards` and a JSON round trip, by a switch in `ops/tests/pipeline-fixture.mjs`. Expected: all pass. Each failure is a finding: fix it in the link, never in the pipeline, and write it down.
- [x] Commit.

### Task 3: The link

**Files:** Create `ops/pipeline/link/server.mjs`, `ops/pipeline/link/home.mjs`, `ops/pipeline/link/link.test.mjs`.

**Interfaces:** `POST /link/do` `{ id, name, args }` -> `{ result }` or `{ error, status }`; `id` repeated gives the first answer again. `GET /link/next?after=<n>` waits up to 25 s for what the person did.
One key per computer, sent in a header; the server keeps its hash.

- [x] Failing tests: wrong key refused; `status` kept; the same `id` writes once; a cut in the middle of 20 events loses none and keeps their order; Stop on the server cuts the stage at home.
- [x] Implement, run, commit.

### Task 4: Two processes on this Mac

**Files:** Create `ops/pipeline/link/try-home.mjs` (starts `criarEsteira`, `criarCiclo` and the real `claude` runner, without dashboard, Postgres or gateway) and `ops/pipeline/link/two-processes.test.mjs` (the server side).

- [x] With a fake `claude`: one card to PR against a local bare repository; the home process has no database address in its environment.
- [x] Count the operations and their time, and write them down.
- [x] Commit.

## Answers so far (one Mac, two processes, fake `claude` and `gh`, real git)

- **The pipeline runs without the dashboard, Postgres and the gateway.** `pipeline.mjs` did not change. `cards.mjs` changed only in how each operation is reached.
- With the cards behind the link, 533 of the 534 pipeline tests pass. The other one is the deploy reader, which stays on the server.
- **Cuts:** before or after the server hears a request, nothing was lost or written twice, and the order stayed.
- **Traffic:** a one-stage card made 26 operations of its own. The rest is the queue asking, 6 times per tick: worth one operation that answers all of them.
- **What home needs besides the link:** `config/agentes.json`, `config/cliente.json`, `config/identidade-git.json`, the project's `INSTRUCOES.md`, the skills, and the card's `spec.md` when the card
  did not start at home. This is what "goes down" in step 4 of the design.
- **What the proof leaves out:** the server keeps answers and waiting actions in memory, so its restart loses them, and a repeated write after a restart could happen twice. Step 5 has to keep both in the database.
- **Still open:** Windows, a real `claude`, the computer sleeping, and Cloudflare Access.

### Task 5: The real one, with the owner

Needs their yes, their PC on, and one card of their subscription.

- [ ] On the PC, only read first: Node, git and `claude` versions, and whether `claude` and `gh` are signed in.
- [ ] One card, to a PR in the repository made for this. Put the PC to sleep once in the middle.
- [ ] One operation and one long request through an address behind Cloudflare Access.
- [ ] Write the answers in the spec, and only then the plan of steps 2 to 6.
