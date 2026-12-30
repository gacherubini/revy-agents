## Findings
None.

Nenhum achado em aberto. O relatório anterior também não tinha achados, então não havia nada para reconferir.

- **Merge with main:** it kept both sides. The new Release workflow, the site preview workflow and the public-site workflow are all present, and the workflows guide lists all three. The public-site workflow still moves no tag. The only change to the desktop build workflow is a header comment.
- **Who can press the button:** only someone with write access can run it. The workflow also refuses any ref other than main. It has no schedule and no push trigger. Someone with write access could start a modified copy from another branch, but they could already do that by pushing their own workflow, so this card adds no new reach.
- **Typed commit:** it reaches only one place, an environment variable. It must match 7 to 40 hex characters, so a value like `--all` is refused, and it is always quoted. It must also be on main and have a green run of the tests on that exact commit. The tests that count are pushes and manual runs, not pull-request runs.
- **App version:** on the bump path it is computed from numbers only, and `npm version` runs with `--ignore-scripts`. On the reuse path it comes from the app's version file on a commit already on main with green tests, passed through environment variables and quoted. Nobody outside the repo can set it.
- **Secrets:** `RELEASES_TOKEN` is passed only to the step that checks the release and to a single `gh api` call for that check. It never appears in messages, logs or the pull request text. The workflow's own token has only the permissions it needs.
- **Tags and the app build:** `estavel` moves only after the app release is confirmed as a success, and it is never moved backwards because the check refuses older or diverged commits. The app build starts on a tag whose commit is on main, and the build's own check requires the tag to match the version.
- **Update scripts:** tag names are fixed text, with no outside input reaching a command. The scripts never move the code backwards, never overwrite local edits, and stop with the "check git status" message when a change is refused.
- **"Check now":** it only changes which line is compared. It adds no new outside input or data.
