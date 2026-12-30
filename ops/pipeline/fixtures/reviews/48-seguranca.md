## Findings
None.

What I checked:
- **Fork access:** neither new workflow runs on `pull_request` or `pull_request_target`. The preview runs only on pushes to `main` and on a manual run. The public one runs only when called by another workflow or run by hand. Permissions are read-only, so forks never reach the Cloudflare key.
- **The `ref` input:** the public workflow uses it only as the checkout reference, never inside a shell command. The deploy command gets the commit from `git rev-parse` and the preview gets it from `github.sha`. Neither can carry injected text.
- **Secrets:** the key is passed only through the environment of the check step and the deploy step. The README step-by-step contains no real key.
- **Download redirect:** the address in the redirect comes only from the release list of the project's own releases repo. The platform name from the visitor is checked against a fixed list and is never echoed back, so there is no open redirect. Every failure goes to the fixed releases page.
- **Cache:** failed GitHub answers are never cached. The cache key is a fixed address, so a visitor can't poison it.
