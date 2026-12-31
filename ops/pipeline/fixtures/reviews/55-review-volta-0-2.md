## Findings
- R1 [non-blocking] .github/workflows/release.yml:140 — The whole Release run holds the `release` queue until the `site` job ends, because the called job runs inside the same run. A second Release press waits for the earlier press's site upload to finish. For example, someone retrying a failed app step would wait. The two queues (`release` and `site-publico`) have different names, so they can't deadlock. The comment on that line ("neither waits on the other") is only true for the site's own queue, not for a later Release press.
  For the owner [skip]: A new press may wait a few minutes while the site from the earlier press finishes uploading. | The site upload is short and nothing gets stuck or lost, so it isn't worth restructuring.
- R2 [non-blocking] ops/operations/release.test.mjs:177 — The new test only reads the workflow text with regular expressions. It can't prove that a refusal or a failed app step skips the site, or that a failed site leaves the release in place. That behaviour comes from GitHub's own rules: a failed `release` job skips `site`, and `summary` runs only when `release` succeeded. The workflow reads correctly: refusals exit with 1, and the `if` allows only the three outcomes. Pressing Release is the only way to check this for real, and the task forbids it.
  For the owner [skip]: The test guards the wiring, but the real behaviour only shows on the first press. | Pressing Release was ruled out for this task, so there is nothing more to check now. Look at the first run's summary when you do press it.

Checked against the spec, after the merge with main:
- The merge kept both sides. The `light-package` job and its `moved` output from main are still in place and unchanged. The new `site` and `summary` jobs sit beside them.
- The site runs only after the tag moves or when the commit is already public. It uses the exact released commit, which is the bumped commit when the app version was bumped.
- A refusal or an earlier failure skips the site.
- Only the two Cloudflare secrets are passed, with no `inherit`. The site job has `contents: read`.
- The summary says whether the site went out and from which commit. If the site fails, it says the site stayed on the previous version and how to publish again ("Public site", Run workflow, with the commit, or press Release again).
- Pressing Release again on a released commit leaves the app and engine alone, because the release steps are skipped. It publishes only the site. The "already released" message now says so.
- The queues `release` and `site-publico` have different names. Both workflows are still manual-only.
- The README, landing and desktop guide texts (English and Portuguese) no longer ask for manual link changes.

No blocking findings. The change matches the spec, so it's good to merge.
