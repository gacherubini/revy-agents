## Findings
- R1 [non-blocking] site/server/version-check.mjs:95 — A Docker install built from a `main` commit newer than `estavel` gets `unknown` / `not-published`. The screen reads that as "this version isn't among the published ones, it may be a copy with your own changes" (`site/public/settings.js:195`). This is the normal state of every install made before the first press, and of every install after the owner pushes to `main` without releasing. The spec accepted `unknown` for this case, but asked that the wording say "ahead of the public version" if it reads as an error. It doesn't read as an error, because the tone is neutral. It does hint at a hand-edited copy, which is wrong here. `update.sh` and `update.ps1` already say "ahead of the public version" in this case, so the two messages disagree.
  For the owner [skip]: Someone whose install is newer than the public version sees a vague "can't tell" message that hints they edited things, when really they are just ahead. | It is a wording problem only: nothing is lost or blocked, and the update scripts already explain it correctly.

Spec checks, with no other findings:
- **Merge:** The merge with `main` kept both sides. The workflows guide lists `release.yml` and `desktop-release.yml` together with the new `site-previa.yml` and `site-publico.yml` rows, and I found no overlap. The `main` channel is untouched: `deploy.mjs`, `client.mjs` and `puxarMotor` don't appear in the diff.
- **Earlier findings:** The previous report had none open. Its three fixes are still in place:
  - A failed lookup of whether the app version is published refuses and moves nothing.
  - A cancelled run and a failed lookup of the runs get their own messages.
  - The version bump only counts an open pull request.
- **Workflow:** `workflow_dispatch` is the only trigger and the concurrency group doesn't cancel running presses. `estavel` moves only after `desktop-release` is green, and the Move step is skipped if the app step fails.
- **Docker scripts:** The scripts cover the cases the spec lists: no tag, equal, behind, ahead and diverged. Both languages have the new messages. The backup and keep-the-old-image rules are unchanged.
- **"Check now":** The app and locally built Docker compare with `estavel`. The ready-made image, the server and local keep their lines.
- **Cards:** Nothing in the diff creates the tag or publishes a version.

I still couldn't check what only GitHub can show, so the first press or a rehearsal on a scratch repo should confirm it:
- Whether github-actions may merge once `tests` is green.
- Whether a `tests` run started by hand on the bump branch counts as the required check.
- Whether `desktop-release`, started by hand on the tag, takes the publish path.
- Whether tag rules let the workflow push `estavel` and `desktop-v*`.
