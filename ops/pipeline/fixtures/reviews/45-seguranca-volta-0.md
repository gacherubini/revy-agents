## Findings
None.

I followed each outside input to where it is used and found no path someone could exploit.

- **Typed commit:** it reaches the shell only through an environment variable. It is also checked to be 7 to 40 hex characters, so `--all` or similar is refused before git sees it.
- **Who can run it:** the run has to start from `main`. Starting a run needs write access to the repo, and strangers or forks can't do that.
- **Hand-started test runs:** the test workflow takes no inputs. A hand-started run therefore runs the full suite, and a green result is tied to that exact commit. Pull-request runs are not counted.
- **Secret:** `RELEASES_TOKEN` is passed only to the check step. It is not passed to the app step or written to the summary or logs.
- **Bump step:** `npm version` runs with scripts disabled, and the version and branch values are always quoted.
- **Docker update scripts:** they only move forward onto `estavel` and never back. An unrelated or hand-edited state stops without changing anything. The trust in the origin repo is the same as the old `git pull`.
- **"Check now":** it only changes fixed labels, with no new input.
