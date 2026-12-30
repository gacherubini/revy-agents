## Findings
- R1 [non-blocking] ops/pipeline/stages.mjs:1011 — In a report that has no `## Checked` section and no line opening the checked list, a closing sentence with no list marker, such as "No blocking findings. Good to merge.", comes right after a finding's `For the owner` line. The reader glues it onto that line, so it ends up inside the finding's reason shown to the owner. It never becomes a finding and never blocks. The real reports of tasks 45 to 55 all have an opening line, so the fixtures don't hit this.
  For the owner [skip]: A small finding could show the reviewer's closing "good to merge" sentence at the end of its explanation | It is only a cosmetic slip, nothing wrongly blocks or passes, and the new format with `## Checked` avoids it.
- R2 [non-blocking] ops/operations/test-times.json:84 — `revision.test.mjs` is listed at 9 seconds, and this card adds six more tests there that run the whole pipeline against the database. The file wasn't updated. AGENTS.md asks for the time of any file that is 2 seconds or more to be corrected from the CI log. I couldn't measure it here because I have no terminal.
  For the owner [skip]: The test parts on GitHub may end up a bit uneven until someone corrects the number | It doesn't affect how the product works, and the real number only shows in the CI log of the PR.

Checked against the spec, no blocking finding:
- Denials of a block, in English and Portuguese ("No blocking findings", "Nothing blocking", "não bloqueia", "seguem abertos e não bloqueantes"), never block. A line that denies in one part and states in another ("No blocking findings in the UI, but R3 is blocking") still blocks. Lines that really say something blocks, out of the format, still block, including after `None.` and after a line opening the checked list.
- Nothing under `## Checked` becomes a finding, and the saved report keeps it. A report with only `## Checked` does not close the stage. The reviewer request asks for `## Checked` in the code review, the security review and the security part of the code review.
- The fixtures from tasks 45, 48, 49 and 55 are real texts. Their expected results match the spec: #49 gives no findings in code or security, #45 gives only R1 with its own text, #48 gives R1 and R2, and #55 gives only R1 and R2, small, with no blocking.
- A report in the old format still reads, and a small finding in the format still keeps its owner line, so it still shows up in the PR leftovers.
- The second look after Dev returns with no change:
  - It runs once per commit, and the event is saved in the card log, so a restart or Stop doesn't skip or repeat it.
  - If the reviewer doesn't confirm a blocking finding, the card goes on with a notice in the card and the conversation, with the finding number, in both languages.
  - If the reviewer confirms one, the card goes back to Dev. If Dev returns again with no change, the card stops with the usual reason, and there is no third look.
  - An empty or unreadable second look goes the usual way and is never an approval.
  - It works for the separate security check and for the security done by the code review. The path where Dev disagrees, and the owner's own returns, are not touched.
- I have no terminal here, so I didn't run the tests. This is a read of the code against the spec.
