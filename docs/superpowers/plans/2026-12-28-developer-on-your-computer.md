# The Developer on Your Own Computer: Implementation Plan

> **For agentic workers:** use superpowers:executing-plans, one task at a time, test first. Steps use checkbox (`- [ ]`) syntax.

**Goal:** the owner chooses, in the Developer's settings, that it works only on their Windows PC or Mac; chat, cards, queue and Telegram stay on the server.

**Architecture:** the pipeline (`criarEsteira`, unchanged in what it does) runs in a process of the desktop app. Its database is the link: each operation of `cards.mjs` goes by name to the server, which only answers
for cards of that computer. The server's own pipeline only sees cards without a computer. What a person does on a card of a computer becomes an action, kept in the database and delivered in order.

**Spec:** [the design](../specs/2026-12-28-developer-on-your-computer-design.md). **What the proof showed:** [the proof](2026-12-28-developer-on-your-computer-proof.md); with real `claude` and GitHub, 13 cards went to
their PR with the pipeline in another process, one of them with the connection cut for 30 seconds.

## Global constraints

- Names, comments and tests in English; on-screen text in Portuguese with `tx('...')` and its English version. The setting itself is the switch: without it, and without a computer connected, nothing changes.
- No free SQL and no path from the home side reaches the server unchecked. No secret of the server goes down: never `.env`, `privado/`, connected accounts, other agents, other people.
- The key is never in argv, environment, log or error. The server keeps its SHA-256.
- Nothing changes for an installation that does not use it: same pipeline tests, same results.

## The builder's calls

- **Transport:** two HTTPS requests, as in the proof: `POST /link/do` and a long `GET /link/next`. It passes proxies and Cloudflare; no WebSocket.
- **Cloudflare Access:** the app sends the cookies of its own window with each request. If the session ended, the app asks the person to sign in, and the cards wait.
- **Answers and actions live in the database**, so a server restart neither loses nor repeats one. Answers go after 7 days.
- **Creating a card** is the server's: it enters the queue of that computer without starting, the path that already exists when the owner's slot is taken. The repository is checked by the
  computer's GitHub login when it is on, and by the server's otherwise.
- **Files:** each side keeps, per card, the hash of what both last had. Only one side changed: it is copied. Both changed: the home copy wins, because the stages write there, and the server's stays beside it as `<name>.server`.
- **`mandarNaMain`, `arrumarSobras` and creating a repository** need the computer on. Everything else waits for it.

## Tasks

### Task 1: Where a card runs
Files: migration `0NN-developer-computer.sql`, `ops/pipeline/cards.mjs`, `ops/pipeline/pipeline.mjs`, tests.
- [x] `esteira_cards.computer uuid null`; tables `developer_computers`, `developer_link_answers`, `developer_link_actions`.
- [x] `atPlace(banco, computer)`: the functions that choose cards only return those of that place; without it, all, as the screens need. `criarEsteira({ place })`, `null` being the server.
- [x] Tests: the queue, the recovery, the PR watcher, the cleanups and the waiting messages of one place never return a card of the other.

### Task 2: The link, for real
Files: `ops/pipeline/link/{operations,server,home,computers}.mjs`, tests from the proof.
- [x] From the proof: operations by name, codec, cuts, order, Stop first. New: the key gives the computer; an operation on a card of another place is refused; answers and actions in the database; `LINK_VERSION` on every request, 426 with the side to update.
- [x] `computers.mjs`: `newTicket`, `connect({ ticket, name, platform })`, `list`, `remove`, `byKey`. Ticket: once, 5 minutes, only the owner.
- [x] Tests: wrong key, removed key, used and expired ticket, another computer's card, server restart between the write and the answer.

### Task 3: One Developer for the dashboard
Files: `ops/pipeline/link/router.mjs`, `site/server/server.mjs`, `site/server/pipeline.mjs`.
- [x] `pipelineByPlace({ local, link, banco })` has the pipeline's interface. A method about a card goes to where it runs. `fase` and `podeParar` come from what the computer last told.
- [x] Off: the action waits, the answer says so. `mandarNaMain` and `arrumarSobras`: 409 with the reason.
- [x] `criarCard` with the setting on writes `computer` and does not start.

### Task 4: What goes down and what comes up
Files: `ops/pipeline/link/{context,files}.mjs`.
- [x] `contextFor(raiz, agente)`: that agent, the needed part of `cliente.json`, git identity, the owner's id and language, projects' instructions, skills. A test looks for every value of a planted `.env`, `privado/` and account in the package.
- [x] Card files both ways, 200 MB each, in parts, no symbolic link, no path outside the card's folder.
- [x] Steps, conversation and notices as services, by name.

### Task 5: The home process
Files: `ops/pipeline/link/computer.mjs`.
- [x] Reads address, key and cookies from stdin; `say` in JSON lines for the app: connected, working, waiting, needs sign-in, update, removed. Pause.
- [x] The two-process test of the proof, now with this program, and with real cards.

### Task 6: The app
Files: `desktop/computer.mjs`, `desktop/main.mjs`, `desktop/preload.cjs`, `desktop/pages/texts.js`.
- [x] Connect with a native question that names the server; key in `safeStorage`; starts the process, restarts it with growing waits; tray status, pause, remove; no sleep while a card works.

### Task 7: The screen
Files: the Developer's settings, card state, languages.
- [x] "Onde o Desenvolvedor trabalha", the connected computer, remove; "Esperando o seu computador ligar" on cards; one notice after 10 minutes; "Abrir o app" explains where it works.

### Task 8: Ready for everyone
- [ ] Fresh reviewer on the whole branch; one round of fixes, test first. Real cards on a Mac, with sleep and return. Docs in both languages. Remove the switch or say why it stays.
