# Waiting Frees the Slot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a Developer card that has no `claude` open because it waits to test, or is being tested by the server, stops taking one of the computer's task slots.

**Architecture:** the count of running cards moves from "every live background card" to "every one that occupies" (`occupies`, in `pipeline.mjs`). QA needs the turn and a slot at the same moment, so its request to the heavy turn carries a check (`fits`) and the queue passes over whoever does not fit yet. No limit changes.

**Tech Stack:** Node 24, `node --test`, Postgres (pgvector/pgvector:pg16) for the pipeline tests.

**Spec:** [More Developer tasks at the same time](../specs/2026-12-28-developer-capacity-design.md), part 1, step 1.

## Global Constraints

- New names, comments, tests and docs in English; existing Portuguese names stay as they are.
- On-screen text is Portuguese, with its English in the dashboard's language file.
- No limit in `machine-limits.mjs` changes. A computer that takes 1 card (8 GB) behaves exactly as today.
- `freios.processos` counts every live card, waiting or not; 1 means one card and nothing beside it.
- The first heavy turn still goes out without measuring memory. Without that rule, two sessions waiting inside their own tests with little memory would stop each other for good.
- Two cards that touch the same file never move together, even while one waits.
- Do not touch `base.mjs`, `check.mjs`, `toolchains.mjs` nor the `passouNaRepeticao` line (PR #261), nor `view-screen-process.mjs` and `view-screen.test.mjs` (branch names-files).

## Review Focus

1. Every slot taken by sessions that wait inside their own tests, and a QA at the head of the queue: the turn goes to a session, nothing stops. (Task 1)
2. A QA waits only for a slot while new cards keep arriving: no new card starts before it. (Task 2)
3. A card passes its tests with every slot taken: it goes back to the queue at the review, and does not run Dev again. (Task 2)
4. Cards pile up waiting to test: live cards stop at twice the computer's number. (Task 2)
5. An 8 GB computer, or one never measured: one card at a time, even while it tests. (Task 2)

---

### Task 1: the heavy turn passes over who does not fit yet

**Files:** Modify `ops/pipeline/heavy-turn.mjs`; Test `ops/pipeline/heavy-turn.test.mjs`

**Interfaces — Produces:**
- `pedir(numero, { frente, sinal, fits })`: `fits: () => boolean`, optional and synchronous; without it, always fits. One that throws counts as false.
- `review(): void`: looks at the queue again, because a slot outside may have freed.
- `situacao(numero).espera`: also `"lugar"`, when there is a turn and the card does not fit; `FRASE_DA_ESPERA.lugar = "Esperando lugar para testar: outras tarefas estão usando o computador."`

- [ ] **Step 1: failing tests**
  - "who does not fit is passed over, keeps its place and gets the turn after review()": 1 turn; `a` with `fits: () => open` (false), then `b`. `b` has the turn, `situacao(a).espera === "vez"`. Release `b`: `a` waits `"lugar"`. `open = true; review()`: `a` has the turn.
  - "a fits that throws does not stop the queue": `b`, behind it, gets the turn.
  - "with room for two, the one that fits is measured and gets the second turn": 2 turns, `a` has one, `b` does not fit, `c` does: `c` gets it, `b` waits `"lugar"`... and after `c`, `"vez"`.
- [ ] **Step 2:** `node --test ops/pipeline/heavy-turn.test.mjs` fails on the three.
- [ ] **Step 3:** replace the uses of `fila[0]` by the first of the queue that fits, in `andar` and in `verFolga` after the measure; do not measure when nobody fits; `explicar` gives each one its own reason.
- [ ] **Step 4:** the same command passes, old tests included.
- [ ] **Step 5:** commit "Let the heavy turn pass over a card that has no slot yet".

### Task 2: only who occupies counts

**Files:** Modify `ops/pipeline/pipeline.mjs`; Test `ops/pipeline/many-cards-turn.test.mjs`, `ops/pipeline/many-cards.test.mjs`

**Interfaces — Consumes:** `pedir({ fits })`, `review()` and `"lugar"` from Task 1.

**Rules (all in `criarEsteira`)**
- `cardLimit()` = `limitesDaMaquina(maquina).tarefas`; never measured gives 1.
- `occupies(v)` for a live background card: true when `cardLimit() < 2`, when its process is open (`fechando`), or when the heavy turn has nothing on it. Waiting for the turn: false. With the turn: only when `v.etapa === "qa"`, which is about to open its `claude`.
- `vagasDeSobra` discounts only cards that occupy and have no process.
- `conferirVaga` and `despacharFila` compare the cards that occupy with the computer's limit, and **all** live ones with `freios.processos`.
- `despacharFila` also holds new cards (`ESPERA.lugar`) when some live card waits for `"lugar"`, and when live background cards reach `2 * tarefas`. It checks occupation again right before the reservation, with no `await` between.
- The QA request passes `fits: () => others that occupy < cardLimit()`.
- `vagaLiberou` also calls `vez?.review()`. `naVez` calls `vagaLiberou` right after asking, because the card stops occupying there.

- [ ] **Step 1: failing tests** (16 GB is 4 cards; use `FOLGA` with `total: 16 * GB` and `vezes: 1`)
  - "a card at the server's tests gives its slot to another": 4 cards in the tests, a 5th starts.
  - "live cards stop at twice the computer's number": 9 cards, all reach the tests; 8 are live, the 9th has `ESPERA.lugar`.
  - "tests pass with every slot taken: back to the queue at the review, Dev does not run again".
  - "a QA that waits for a slot goes before a new card, and never has the turn without one".
  - "8 GB, or never measured: one card, even while it tests".
  - "the handwritten 2 counts who waits too".
- [ ] **Step 2:** run both files with `BRAIN_DB_URL_TESTE` set; the new ones fail.
- [ ] **Step 3:** implement the rules.
- [ ] **Step 4:** both files pass, then `capacity`, `machine-limits`, `place`, `robustness`, `revision`, `pipeline-pr` and `folder` tests.
- [ ] **Step 5:** commit "Stop counting a card with no claude open as a running task".

### Task 3: words and documents

**Files:** Modify the dashboard's English file where `FRASE_DA_ESPERA` is translated, `ops/pipeline/AGENTS.md`, the spec; Test the language tests.

- [ ] **Step 1:** the English of the new sentence: "Waiting for room to test: other tasks are using the computer."
- [ ] **Step 2:** one line in `ops/pipeline/AGENTS.md` on what occupies a slot.
- [ ] **Step 3:** the spec's part 1, step 1 says what this plan found: tests on the server already have their own memory in the calculation, so they do not take a card's slot, except where the computer takes 1 card; and the first turn keeps going out without measuring.
- [ ] **Step 4:** language tests and the whole `ops/pipeline` folder pass.
- [ ] **Step 5:** commit "Explain when a waiting card takes a slot".
