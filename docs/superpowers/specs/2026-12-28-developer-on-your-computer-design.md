# The Developer on your own computer

Status: built; proven with real tasks on a Mac, not yet on Windows. Delivery 3 of [More Developer tasks at the same time](2026-12-28-developer-capacity-design.md).

## Why

Someone who keeps Revy on a small server has agents that never sleep, but little memory for code, tests and a browser. Their computer at home has more. Today the desktop app
offers one or the other: a window to the server, or a whole Revy on the computer, separate from it. This design keeps the agents on the server and lets
the Developer work only on the Windows PC or the Mac.

## What the person sees

In the Developer's settings:

```
Onde o Desenvolvedor trabalha
  ( ) No servidor
  (•) Só no meu computador
      PC de casa · Windows · conectado                 [Remover]
```

- The computer connects through the desktop app. The first time, the person clicks "Conectar um computador" in the settings, and the app **on that computer**
  asks for a yes, naming the server and saying: "Quem entrar na sua conta do Revy nesse servidor poderá rodar comandos neste computador."
- After that, chat, cards, notices and Telegram work the same, from any device.
- With the computer off, the card says "Esperando o seu computador ligar". It never goes to the server by itself. If a card has waited 10 minutes, the person gets one notice.
- The app's tray icon shows that the Developer is working, and has "Pausar o Desenvolvedor neste computador".

## Goals

- Windows and Mac, with no port opened at home and nothing to configure on the router.
- Code, `claude`, tests, browser and git run only on the chosen computer.
- The card list, conversation and queue stay on the server, readable with the computer off.
- Capacity follows the memory of the computer that runs the card (part 1).

## Non-goals, for the first version

- "My computer when it is on, otherwise the server".
- More than one computer, or sharing cards between the two places.
- Moving a card midway. It ends where it started; the setting is for new cards.
- Other agents on the home computer.
- Linux: there is no desktop app for it yet.

## Approaches considered

| Approach | Gain | Cost | Decision |
|---|---|---|---|
| **A.** The pipeline stays on the server and sends each step home | one pipeline | the pipeline uses about 20 git operations and reads the card's folder directly; each one becomes a remote call, and a drop can fall between any two | rejected |
| **B.** A whole Revy at home, shown through the server | almost nothing changes in the pipeline | the cards live at home: with the computer off, there is no list and no conversation | rejected |
| **C.** The pipeline runs at home, and the cards stay on the server | code, git, tests and `claude` stay on one disk, as they expect; the list is always there | two pipelines must not touch each other's cards; the card's files have to be copied to the server | **chosen** |

C follows a line the code already has: `criarEsteira` receives the database, the conversations, the notices and the steps from outside, and almost all of the card's SQL is in `cards.mjs`.

## How it works

```
        server                                   home computer (desktop app)
 chat, Telegram, screens                          pipeline
 cards, conversation, queue   <-- one link -->    claude, code, git, tests, browser
 copy of the card's files      (opened by home)   the card's folder
```

**The link.** The app opens one encrypted connection to the server's address and keeps it open. It carries:

- **home to server:** the operations on cards that `cards.mjs` exports, by name, never free SQL; conversation messages; steps for the live screen; notices; copies of the card's files.
- **server to home:** what the person does on a card (approve, answer, stop, resume, send to main) and the context a stage needs.

**Two pipelines, one table.** Each card records where it runs. The queue, the recovery after a restart and the PR watcher of each side only see their own cards. The existing ownership mark
(`despacho`) keeps protecting against two runs of the same card.

**Cards about the workspace itself** (the installation's private folder: notes, settings, skills) stay on the server, because that folder lives there. Revy's own code (`revy-agents`) is a project like any other, and runs on the computer. The card says so.

**The card's files.** Attachments go down before the stage. The plan, design, reports, screenshots and videos come up when they change, and the screens and the workspace's published copy keep
reading them on the server. The code does not come up: it goes to GitHub, as today.

**What a stage receives.** The instructions of the agent and of the project, and the person's notes, as text, when the agent learns with them. The workspace's skills stay on the server: tasks on GitHub repositories don't use them. The server's `.env`, `privado/` and connected accounts do **not**
go down. So in the first version these cards have no connected accounts, no server models that depend on a key kept there, and do not save new notes. The settings say so.

**Accounts.** `claude` and GitHub use the logins made on that computer. The app already does both, and already downloads the test browser.

**"Open the app".** The button works only on the computer that runs the card. Elsewhere it says so.

**The Developer's chat** stays on the server: it creates and follows cards, but does not see the home computer's files.

## When the connection drops

| What happens | What the card does |
|---|---|
| Short drop | the work goes on; what was to be saved waits at home, in order, and goes up when it returns |
| The computer sleeps or turns off | when it returns, the existing recovery resumes the card at the same stage |
| The person writes, approves or stops with the computer off | the server keeps it, marks it as waiting for the computer and delivers it on return; Stop goes first |
| The person asks to send to main with the computer off | refused, with the reason: it needs a fresh check |

The app keeps the computer from sleeping by itself while a card is working, not while it waits. Closing the lid still sleeps.

## Safety

- Only the installation's owner connects a computer, and the yes is given on the computer itself. It includes the app's "Acesso completo", which the Developer already needs.
- Each computer gets its own key. The server keeps only its hash; the app keeps it in the system's safe storage. "Remover" ends it at once, from either side.
- The app only talks to the address it was connected to, over HTTPS.
- The home side can only act on cards that run there.
- This does not protect the home computer from someone who controls the server or the owner's account. That is why the sentence above is shown before the yes.

## Versions

The server and the app update at different times. The link has its own version number, which changes only when the link changes. If the two do not match, the cards wait, and the screen says
which side to update. The database's shape never reaches the home side, so an ordinary server update does not break it.

## Order of work

1. **Prove it:** one real card, from request to PR, on a Windows PC against a test server, with the link in its simplest form. Throwaway. It answers the two unknowns: whether the
   pipeline runs in the app without the rest of the dashboard, and whether the link passes when the server sits behind Cloudflare Access.
2. Connect and remove a computer.
3. Cards by place: the link's operations and the two pipelines.
4. Files, live screen and notices.
5. Drops, waiting actions and versions.
6. The setting, for everyone. It is the switch: without it, and without a computer connected, nothing changes.

## What the build answered

- The pipeline runs in the app without the rest of the dashboard. With the real app on a Mac, a task went from the request, through a question and the plan's approval, to its tests on GitHub; the
  app was killed in the middle, the card said it was waiting for the computer, nothing stayed running, and it went on from the same stage when the app came back.
- The link is plain HTTPS requests, one of them long. The app sends the cookie of Cloudflare Access along, and says "sign in to the server again" when it ends. This was tested with a cookie of pretend, not behind a real Cloudflare Access.
- When both sides changed the same file of a card, home wins and the server's stays beside it as `<name>.server`.
- Pausing ends the program on the computer; continuing resumes each card at its stage.
- The same computer connected again after being removed, or after another one took its place, gets its cards back: the app keeps the old key, locked, for that server only.
- Each server has a folder of its own on the computer, because the numbers of the cards start again on every server.
- Sending to main happens now or not at all: the computer asks the server right before doing it. Once it started, the person is not told that it failed; a failure after that is written on the card and sent as a notice.
- Creating cards stays on the server, and the computer can't change whose a card is.
- A notice may go out twice if the server stops between sending it and writing down that it did.

## Testing

- Both sides in one test, with a link that can be cut at any moment: nothing lost, nothing saved twice, order kept.
- A card from one place is never picked, recovered or watched by the other.
- With the computer off, no card ever starts on the server.
- A removed key, a wrong key and a member who is not the owner are refused.
- No secret from the server appears in what goes down.
- The whole path on real Windows and real Mac, including sleep and return.

## The builder's calls

- The link's format, and how it checks that the other side is alive.
- How large files are cut and resumed.
- Names in the code and the exact text on screen.
