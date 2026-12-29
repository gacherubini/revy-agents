# More Developer tasks at the same time

Status: approved. Step 1 of the first delivery and the last check on GitHub are built. Three deliveries, in this order, each with its own plan and PRs:

1. **Slots by real memory** (this document)
2. **Last check on GitHub** (this document)
3. **The Developer on your own computer**: [its own design](2026-12-28-developer-on-your-computer-design.md)

## Why

The number of cards that run together comes from a fixed calculation (`ops/pipeline/machine-limits.mjs`): 1.5 GB reserved per card, measured on
a Linux server. A 16 GB Mac gets 4 cards and 2 heavy turns (tests or browser), although an open `claude` there was seen using 0.25 to 0.5 GB.
A card that waits for its turn to test also counts as one of the 4, with no `claude` open. The owner wants more cards moving at once, on every
installation, with bigger computers taking more.

## Goals

- Start a card whenever the computer really has room for it.
- Move the server's last check of a card to GitHub when GitHub can run it.
- Never trade that for a computer that runs out of memory.

## Non-goals

- One `claude` with a subagent per card.
- More QA at once: QA keeps the heavy turn.
- Any change to the Claude subscription limits. More cards spend them faster.
- Running a whole test suite on the computer. `commands.mjs` avoids it on purpose, and that stays.

## Approaches considered

| Approach | Gain | Cost | Decision |
|---|---|---|---|
| Limit by measured memory | more cards everywhere, small change | tests still wait in one queue | **chosen, part 1** |
| One `claude`, a subagent per card | least memory while writing code | one crash stops every card; no stop, resume or chat per card; tests weigh the same | rejected |
| Last check on GitHub | removes heavy turns; runs the project's whole suite | slower answer; needs tests set up there; private repositories have a quota | **chosen, part 2** |

## Part 1: slots by real memory

It ships in two steps, so the first does not wait for the measure.

### Step 1: waiting does not take a slot

- A card counts while it has a `claude` open, or is between two of them. Waiting for the heavy turn, waiting for GitHub, or being tested by the server does
  not count: the calculation already keeps separate memory for each heavy turn.
- A computer that takes 1 card is the exception: nothing runs beside it, not even while it tests. An 8 GB server already had processes killed with 1.
- A Dev session waiting inside its own test still has a `claude` open, so it still counts.
- QA needs the heavy turn and a slot at the same moment. It gets both together, or waits, and new cards leave a place for it. While it has no slot, the turn
  goes to the next one that can use it, so sessions waiting inside their own tests never stop the queue.
- The first heavy turn keeps going out without measuring memory, as today. Otherwise two sessions waiting inside their tests with little memory would stop each other.
- A card whose tests pass with every slot taken goes back to the queue at its next stage. The queue's order stays: the older card first, or the owner's order.
  A card that has not started does not touch its files before it.
- Live cards stop at twice the computer's number, so tests do not pile up without end.
- `freios.processos` counts every live card, waiting or not. 1 keeps its meaning: one card, and nothing beside it.
- Two cards that change the same files still do not run together, even while one of them waits.

### Step 2: the cost of a card by system

- **Measure** on a 16 GB Mac: 2, 4, 6 and 8 real cards together, recording the memory of each process tree, free memory, swap and CPU. Today the code
  stops at 4 there, so the measuring tool needs a way past the limit that exists only for it. It spends the owner's subscription, so it runs only when
  the owner says so.
- **Cost of a card:** the value 3 in 4 sessions stay under, the same rule as today's 1.5 GB. Linux keeps 1.5 GB; macOS gets the measured one; Windows
  keeps 1.5 GB until someone measures it.
- **Ceiling:** the largest number of cards that kept 1.5 GB free with swap not growing. It matters on macOS and Windows, which have no memory cap per
  process. It never goes below today's number for the same computer.
- 6 to 8 cards on that Mac is a guess until then.

**Kept as is:** another card starts only if free memory, less the 1.5 GB reserve, fits it; the 45 seconds between two starts;
`CLAUDE_PROCESSOS_MAX`; and the slots for the chat and for the stage with the owner.

**Measured** on 28 Dec 2026, on a Mac with 16 GB and 8 cores. Not with 2, 4, 6 and 8 whole cards, as planned: 8 small cards in one queue never had more than 3 working at once, because
they start 45 seconds apart and finish in about 90. So the measure is of 8 `claude` sessions opened together, each reading six large files of a big project and running a test file. 7 of the 8 stayed up to
0.42 GB with all they opened, the largest reached 0.85, all together 3.5; 46% of the memory was free at the worst moment, and swap did not grow. The Mac's cost became 0.8 GB, twice what 7 in 8 used: 8 cards with 16 GB, still 1
with 8 GB. The free memory is still checked before each card starts. Not measured: 8 long cards together, for hours, and Windows.

## Part 2: last check on GitHub

### What it really saves

After each batch of code, the server checks the card. In a `node --test` repository it runs only the tests linked to the change, 25 at most; in most others, the project's
whole test command. Part 2 moves the check of the **last** batch, and its repeats after each fix, to GitHub. So it saves a lot where the command is heavy. In a
`node --test` repository it saves less, but the whole suite runs before QA, which does not happen today.

The checks of the earlier batches and the tests Dev runs while writing stay on the computer.

### When it applies

| Repository | Behaviour |
|---|---|
| Public, with tests on GitHub | on by itself; the person can turn it off |
| Private, with tests on GitHub | off; the person turns it on for that repository, and the screen warns about the quota |
| No tests on GitHub, or the server cannot push there | the computer, as today |

"With tests on GitHub" means a workflow on `pull_request` with a step that runs a test command, by the rule that already recognises one (`heavy-command.mjs`). A
workflow that only checks style, adds labels or builds an image is not enough. If Revy does not recognise the tests, the person can say which workflow has them.

### The card's path

```
write code -> code and security review -> last check -> QA -> PR ready
 computer            computer               GitHub    computer
```

1. The reviews come before the push: the code of a public repository is visible to everyone as soon as it goes up. A stage the card's level does not ask
   for is skipped, as today.
2. The server checks for a conflict with main, because GitHub does not start the tests of a PR that conflicts. Then it pushes the branch and opens a **draft** PR.
3. **Green:** QA starts, and hears what already passed on that commit. Then the server marks the PR as ready.
4. **Red:** the failed jobs run once more. Red again, the log goes to Dev, and the fix is reviewed again, only what changed.
5. **Red on main too:** if the same job is also red in main's latest run, the failing tests of the two are compared by name, in the log of each job. A test that fails here
   and passes on main goes to Dev, by name. If every one also fails on main, the failure is not the card's, and it goes on. When the logs do not say which tests failed, the
   whole card is tested on the computer, which compares with main by itself. If main has no result for that job, the failure is the card's, and Dev is told that it could not
   be compared. The excuse is kept for that commit, so the watcher does not send the card back after QA. "Send to main" keeps refusing a red PR.
6. **The branch moved on GitHub** ("Update branch" on the PR, or someone's commit): what is there comes into the card, and is reviewed and tested like the rest. Nothing is
   forced. A conflict goes to Dev.

### When GitHub does not answer

Today's last-batch check runs on the computer, in the heavy turn, and the card says why, when there is: no internet, no quota, a run cancelled by someone else, one waiting for
approval, no run within 10 minutes, a failure that main also has and that cannot be compared, or **every test job skipped**. Many workflows skip draft PRs, and a skipped test is not a passed one. Revy remembers that a repository skips
drafts, and stops trying there. "I could not read it" never counts as green.

### What GitHub does not cover

A workflow can leave tests out, such as the browser ones. The card names the workflows that ran and never says that everything was tested. QA still opens the app.

### Stop, cancel and the draft PR

- The card shows "Testing on GitHub", with a link and the time so far. Stop cancels the run, and Resume starts it again.
- Cancelling the card closes the draft PR that Revy opened, and leaves the branch.
- If the owner closes the draft, the card is cancelled; if they merge it, the card is done, as with a ready PR. Comments on a draft are handled once it is ready.
- The brakes reset only when the PR becomes ready, not when the draft opens.

## Testing

- **Part 1:** the calculation for 8, 16 and 32 GB on each system; a waiting card frees the slot; QA gets the turn and the slot together; with one
  heavy turn and every slot taken, the queue still moves; `freios.processos: 1` keeps one card.
- **Part 2:** a fake GitHub reader for green, red, red on main too, cancelled, all skipped, no run, no quota and no internet; the review comes before the push; a
  private repository that is off never pushes early; a workflow with no tests does not turn it on.
- One real card on a public repository before part 2 is on by default.

## The builder's calls

- Names of the new states and of the setting, and where the switch goes on the Developer's screen.
- How often to ask GitHub for the result.
- How to tell that the quota ended, from what GitHub returns.

## The last check with real cards

28 Dec 2026, on a Mac, with the real `claude`, git and GitHub, on a public repository made for this. 12 small cards, all ended with a PR ready to merge.

- Green: from the draft to the result, about 32 seconds. Red took 67, with one more try and the comparison. The computer ran no test in the last check, and QA did not repeat them.
- A workflow with a matrix (Node 20 and 24) was read right: both jobs appear in the PR.
- Red: a rule that only runs on GitHub failed the card. It was compared with `main`, went back to Dev with the end of the log, Dev fixed it, and the second check passed on the same PR.
- 8 cards in one queue: no draft was lost, and each PR ended with its own result.
- Not seen with real cards: a private repository, a quota that ran out, and an approval asked by GitHub. The tests cover them with a fake GitHub.

So the check is on for public repositories nobody chose for, and off for private ones.
