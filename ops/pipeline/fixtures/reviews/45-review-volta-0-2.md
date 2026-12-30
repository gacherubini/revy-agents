## Findings
None.

All three earlier findings are fixed:
- **R1:** The check for whether the app version is published now tells "no such release" (HTTP 404) apart from "GitHub didn't answer". When GitHub doesn't answer, the press refuses with a "wait a minute and press Release again" message, and nothing moves. A new test covers this. The one gap left is a token that can't see the installers repository: GitHub may answer 404 there too, so it still counts as "not published". That needs a misconfigured token and is a setup problem, not a code one.
- **R2:** A cancelled test run and a failed lookup of the runs now get their own messages instead of "failed". A new test covers both, and the running, failed and missing messages are unchanged.
- **R3:** The bump step now looks only for an open pull request, so an old closed one for the same branch no longer stands in for it. It opens a new pull request when needed, then merges by pull request number. If no open pull request can be found after creating one, it stops with a clear message.

The new changes break no part of the spec. The workflow still starts only by hand. `estavel` still moves only after the app is published.

I still couldn't check the parts that only GitHub can show. The first press, or a rehearsal on a scratch repo, should confirm these four:
- whether github-actions may merge once `tests` is green;
- whether a `tests` run started by hand on the bump branch counts as the required check;
- whether `desktop-release` started by hand on the tag takes the publish path;
- whether tag rules let the workflow push the tags.
