## Findings
- R1 [non-blocking] ops/operations/release.mjs:693 — If GitHub can't answer the question "is this app version published?" (a rate limit, a network blip, or a token that can't see the installers repo), `published()` returns false. The press then treats a version that is already out as unpublished. It skips the "did the app change" check and force-moves the `desktop-v<version>` tag of the published version onto the new commit. Then it tries to publish that version again.
  For the owner [skip]: A hiccup on GitHub's side during a press could move the label of an app version that is already out and start a pointless rebuild, which would then most likely fail and leave the public where it was. | The public never gets half a version in that case, and the slip needs a rare failure at exactly that moment, so it isn't worth more code now.
- R2 [non-blocking] ops/operations/release.mjs:663 — A test run cancelled by a newer push, or a failed lookup of the runs, is reported as "The tests for this commit failed" or "no finished test run". That wording is misleading for an older commit that you type by hand. For the default (latest) commit it is fine.
  For the owner [skip]: You could be told a commit failed when its run was only cancelled, and you would just release a newer commit or rerun the tests. | The refusal itself is correct and nothing wrong goes out, so it's only a wording gap.
- R3 [non-blocking] .github/workflows/release.yml:152 — If an old, closed pull request for the same bump branch exists, `gh pr view` finds it and no new pull request is opened. The merge step then fails and the run stops with "GitHub refused to merge". The public stays on the previous version.
  For the owner [skip]: A second try after someone closed the old bump request by hand would stop with a confusing message. | Nothing wrong reaches the public, and it needs a manual step nobody is expected to take.

The rest matches the spec. I could not check the parts that only GitHub can show, so rehearse them on a scratch repo before the first real press, as the spec says:
- whether github-actions may merge once `tests` is green;
- whether the `tests` run started by hand on the bump branch counts as the required check;
- whether `desktop-release` started by hand on the tag takes the publish path;
- whether tag rules allow the workflow to push the tags.

The checks it does cover:
- **Release workflow:** it starts only by hand and presses queue. The static test enforces both.
- **Decision rules:** every refusal and action has a test, including the "app changed" cases and reusing an unpublished version.
- **Order of steps:** `estavel` moves only after the app is published.
- **Update scripts:** the shell and PowerShell versions match in code, messages and test cases.
- **"Check now":** the app and locally built Docker follow `estavel`. The ready-made image, the owner's server and local installs keep their current lines.
- **Guides and the other spec points:**
  - The guides are updated in English and Portuguese.
  - `estavel` is not created.
  - The `main` channel code is untouched.
