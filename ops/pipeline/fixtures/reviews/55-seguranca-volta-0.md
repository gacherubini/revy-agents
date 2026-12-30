## Findings
None.

I found no security problem in this card. I checked these paths:
- **Release commit:** the commit passed to the site is a full commit ID that the release check works out itself. It is not text the user typed, and the site workflow only uses it to choose which commit to check out. The summary job reads it from an environment variable, not from the script text, so nothing from outside reaches a shell command.
- **Secrets:** the site step lists only the two Cloudflare secrets, with no blanket "inherit". The site workflow already runs with read-only access and stays out of the release step that uses `RELEASES_TOKEN`.
- **When the site runs:** the site runs only when the release moved the tag or the commit was already released. A refusal or a failure before the tag moved leaves the site alone. The two workflows keep separate queues, so neither blocks the other.
- **Permissions and triggers:** the site step gets read-only access, and the summary step gets none. The release workflow and the site workflow still start only by hand.
- **Docs:** the doc changes only describe the new behavior and add no access or secrets.
