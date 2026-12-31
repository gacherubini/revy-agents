## Findings
None.

The earlier report had no open findings, so there was nothing to re-check. I followed each change in the new diff to where its input is used and found no path someone could exploit.

- **Pull request lookup and merge:** the branch name and version come from the app's version file on a commit of main, passed through environment variables and always quoted. Nobody outside the repo can set them. The merge now targets the exact open pull request number, not the branch name. That also stops an old closed pull request for the same branch from being picked up.
- **Published-or-not check:** it can now answer "couldn't ask GitHub". In that case the release refuses and nothing moves. Before, any failure counted as "not published". Only a clear "not found" answer still leads to publishing the app, and it does so the same way as before, so this adds no new risk.
- **Test-run lookup:** a failed lookup or a cancelled run now stops the release with a clear reason. Neither can count as green, and the rule that only a green run on that exact commit counts is unchanged.
- **Messages and logs:** the new messages contain only fixed text and the version number. They include no secret, token or personal data. `RELEASES_TOKEN` is still passed only to the step that checks for the release.
