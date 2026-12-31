## Findings
- R1 [non-blocking] .github/workflows/site-previa.yml:81 — Both workflows run `wrangler pages deploy` from `landing/`, and `landing/wrangler.jsonc` is also there. That file is for the old address (`assets` pointing at `old-address`). Wrangler may read it during the deploy. I couldn't run the deploy here, so I can't tell whether it ignores the file. The spec asks the Dev to check this, and the diff has no sign it was checked.
  For the owner [skip]: The first preview run will show whether the old config gets in the way. If it does, the deploy fails and nothing reaches the public site | Not worth blocking the change. Just look at that first run when you create the keys.
- R2 [non-blocking] .github/workflows/site-publico.yml:114 — GitHub's queue holds only one waiting run per group. If a third public publish starts while one runs and one waits, the waiting one is dropped. The newest one still goes out, so the public site ends on the latest release.
  For the owner [skip]: In the rare case of three releases in a row, one middle release is skipped, but the last one always wins | It is a limit of GitHub, and the final result is the one you want.

I checked the rest against the request and found nothing else wrong:
- The download function picks the right file for each platform and ignores drafts and pre-releases.
- Every failure goes to the latest-release page.
- The 10-minute cache is there, and the test runs without internet.
- Both languages use the new `/baixar/...` links.
- The preview workflow only runs on pushes to `main` and by hand. It adds `noindex` to its own copy of the headers file only.
- The public workflow only runs when called or by hand, publishes the given commit, and creates no new "Liberar" button.
- Neither workflow runs on pull requests.
- The setup guide and the workflow table are updated.

Simplicity: nothing to cut. `net: -0 lines possible.`
