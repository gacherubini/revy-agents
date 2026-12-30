## Findings
- R1 [non-blocking] .github/workflows/release.yml:40 — The whole Release run holds the `release` queue until the `site` job ends, because the called job runs inside the same run. A second Release press, for example one that retries a failed app step, waits for the previous press's site upload to finish. The two queues (`release` and `site-publico`) have different names, so they can't deadlock. The comment at line 137 ("neither waits on the other") is only true for the site's own queue, not for a later Release press.
  For the owner [skip]: A new press may wait a few minutes while the site from the earlier press finishes uploading. | The site upload is short and nothing gets stuck or lost, so it isn't worth restructuring.

- R2 [non-blocking] ops/operations/release.test.mjs:167 — The new test only reads the workflow text with regular expressions. It can't prove that a refusal or a failed app step skips the site, or that a failed site leaves the release in place. That behaviour comes from GitHub's own rules (a failed `release` job skips `site` and `summary`), and the code reads correctly: refusals exit with 1, and `if` only allows the three outcomes. This is the best that can be checked without pressing Release, which the task forbids.
  For the owner [skip]: The test guards the wiring, but the real behaviour only shows on the first press. | Pressing Release was ruled out for this task, so there is nothing more to check now. Look at the first run's summary when you do press it.

Checked against the spec:
- The site runs only after the tag moves or when the commit is already public, using the exact released commit. A refusal or an earlier failure skips it.
- Only the two Cloudflare secrets are passed, with no `inherit`.
- The site job has `contents: read`.
- The summary says whether the site went out and from which commit. If the site fails, it says how to publish again.
- Pressing Release again on a released commit leaves the app and engine alone and publishes only the site.
- The triggers are unchanged and manual only.
- The README, landing and desktop guide texts no longer ask for manual link changes. I found no leftovers in the repo.

No blocking findings. The change matches the spec, so it's good to merge.
