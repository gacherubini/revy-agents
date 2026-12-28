# How it was made

The owner's own Revy agents made these videos. This record was written while the work happened. The videos are animations, not screen
recordings: they illustrate the product, as [SCRIPT.md](SCRIPT.md#what-is-illustration) explains.

## Who did what

| Who | What |
|---|---|
| Owner | Asked for the videos and set the format, the scenes and the rules. Chose animation over real screens. Agreed to the characters and colors, free music, English text, the CRM as the example, the link at the end, and to having everything in this public repository. After seeing the finished result, asked for a livelier song and a shorter, faster main video. |
| Planning agent | Asked the owner the open questions and wrote the plan, with the script second by second. |
| Dev agent | Checked OpenFilm, picked the music, wrote the scenes, rendered and checked both videos, fixed what the checks found, and wrote this record. |
| Security agent | Looked for security and privacy problems in the new files. |
| Reviewer agent | Reviewed the scenes, the texts and this record, in each round of checks below. |
| QA agent | Checked the videos and the files against the plan, in each round of checks below. |

## Before production

The owner asked to see the script first. The plan carried the script and said that approving one was approving the other. Production started
after the plan was ready.

## December 26, 2026: scenes and music (Dev agent)

1. Read OpenFilm's license (MIT), instructions and install scripts from a separate clone, commit `2407c6a`. It needs no key and no payment.
2. Installed the published package, `openfilm@0.5.8`, outside this repo, instead of building the clone (0.6.0, not on npm yet). Its anonymous
   statistics were turned off. ffmpeg was already on the server. Nothing was changed in OpenFilm.
3. Looked for music. FreePD had closed, and two searches of the Internet Archive failed. On OpenGameArt, four CC0 tracks were compared by
   length, loudness and description. "A Day In, Night Out" won: 100 beats per minute, even loudness and a natural ending. The agent measured
   the tracks; it can't listen to them.
4. Wrote the scenes as web pages. Most scene changes fall on the music's bars. Each video uses a later stretch of the 88 s track (19.2 s to
   79.2 s in the main one, 60 s to 78 s in the cut) and fades it out at its own end, before the track is over.
5. Drew the first sheet of frames. Fixes after it: larger text in the map and on the phone, better line breaks, and less empty space on the board.
6. A second sheet showed the task touching a column's name. It was moved down.
7. Rendered low resolution previews of both videos (640x360, 15 frames a second, 2 workers): 49 s for the main one, 18 s for the cut. Checked
   length and sound, and compared frames with the script: one per second of the main video, 12 moments of the cut.

## December 26 and 27, 2026: final videos (Dev agent)

1. A 5 second test at full size had suggested about 14 MB for the main video, over the 10 MB limit. The full render came out at 6.9 MB, so
   the estimate was wrong. No extra compression was needed.
2. Rendered both with OpenFilm 0.5.8 at 1920x1080, 30 frames a second, one at a time: the cut in 56 s (`--workers 2`), then the main one in
   137 s (`--workers 3`). The files are what OpenFilm wrote, unchanged.
3. Checked with ffprobe: H.264 and AAC, 60 s and 18 s. No silence was found. The music fades out over the last 1.2 s; the picture doesn't
   fade, and the last scene stays still for 4.8 s.
4. Played both to the end in Chrome, at four times the speed, and compared frames with the script. This was before the main video was
   rendered again, below. The link at the end opens this repository.
5. Left copies and sheets of frames for the owner to watch before any post.

## December 27, 2026: last checks (Dev agent)

1. Compared this record with the commits, the plan and the files.
2. Compared the names and numbers in the videos with the English demo, and searched the new files and the videos' metadata for private data.
   None was found.
3. Followed [README.md](README.md) in a clean copy, with nothing installed before except Node and ffmpeg, and rendered 2 seconds of each video.

## December 27, 2026: first round of checks (Security, Reviewer and QA agents)

1. The Security agent found that the commands in the README left OpenFilm's anonymous statistics on.
2. The Reviewer agent found that this record wrongly said both videos end where the track ends. It also noted that, in the map scene, the
   answer's bubble doesn't point to who is answering. It suggested leaving that as it is, because the color and the envelope show it, and
   it was left.
3. The QA agent found that the task, hopping from one column to the next, covered the column names "Dev" and "QA" for about half a second
   at a time. It also found the same mistake about the track, and another one: this record said the picture fades out with the music.

## December 27, 2026: fixes (Dev agent)

1. Checked every frame position of the factory scene, lowered the hop from 46 to 20 pixels, and checked again: the task no longer crosses
   any name.
2. Rendered the main video again (`--workers 2`, 161 s): 60 s, 6.9 MB. The team cut doesn't use that scene and didn't change.
3. Corrected the two sentences about how the music ends, and added to the README the setting that turns the statistics off.

## December 27, 2026: second round of checks (Reviewer, QA and Dev agents)

1. The Reviewer agent found nothing new, and no security problem.
2. The QA agent confirmed the fix in the video. It found that this record left out the review and the security check, and that the branch
   held two versions of the main video.
3. The Dev agent added those steps here and combined the branch's last commits before anything was pushed, so the history keeps only the
   final version of each video. No video was rendered again.

## December 27, 2026: third round of checks (Reviewer and QA agents)

The Reviewer agent found nothing to fix, and the QA agent passed every point of the plan. The pull request then opened with the 60 second version.

## December 27, 2026: a shorter, faster main video (Dev agent)

The owner saw the result and asked for a livelier song in the main video, less than the 60 seconds it had, and a faster pace. The words, the
order of the scenes and the team cut didn't change.

1. Compared ten more CC0 tracks from OpenGameArt by tempo, loudness and description. "Funky House" won: 128 beats per minute (the first song
   has 100), described by its author as beach party music. The agent measured it; it can't listen to it.
2. Cut the video to 45 s, which is 24 bars of the song, and moved the scenes to its beats. The stretch used, 22.5 s to 67.5 s, finishes where
   the song's last bar does. Its calm part starts with "It asks you before sending.", and the beat comes back with "Pull request ready".
3. Tried to give the map page a setting for the faster times. OpenFilm refused the page's address with a setting in it, so the main video plays
   the same page in four stretches, each at its own speed.
4. Rendered a preview (640x360, 122 s). In it, the task crossed the "Revy Agents" in the corner as it entered the board. It now appears inside
   its column.
5. Rendered the final video at 1920x1080 and 30 frames a second (`--workers 3`, 118 s): 45 s, 5.9 MB. Checked the format, a frame per second,
   the frames around the scene changes and the sound: no silence, and the music fades out over the last 0.6 s. Played it to the end in Chrome, muted, at
   four times the speed.

The 60 second version stays in the branch's history. When this was written, the owner hadn't confirmed watching this new version. Nothing had
been posted, and the videos hadn't been uploaded to any other service besides this public repository.

## December 27, 2026: fourth round of checks (Security, Reviewer, QA and Dev agents)

1. The Security agent found nothing, and the Reviewer agent found nothing new.
2. The QA agent passed the new video. It found that this record left out the third round and said there had been only two.
3. The Dev agent corrected this record. No video was rendered again.

Later checks are listed here only if they lead to a change.

## December 27, 2026: a new main video, in the look of the new website (Claude Code, with the owner)

The owner found the main video hard to follow and asked for one based on the new website. It mixed two stories (the CRM and an accounting firm)
and never showed the finished app. The team cut didn't change.

1. Wrote a new script with a single story, and one page for all of it instead of one per scene. The song and the 45 seconds stayed.
2. Ran a copy of the CRM with its example data and took photos of its screens, with the words translated to English in the browser.
3. Rendered with OpenFilm 0.5.8 at 1920x1080 and 30 frames a second (`--workers 4`), then compressed with ffmpeg to stay under 10 MB.
4. Checked a frame per second, the scene changes, the format and the sound, and ran OpenFilm's check of every frame: no flash, jump, still
   picture or black. Nobody listened to it in this step; the song and its volume are the same as before.

## December 27, 2026: the whole product (Claude Code, with the owner)

The owner liked that video but saw that it was only about the CRM, and asked for one that shows the whole product, faster, with more motion.

1. Wrote a new script that goes through the agents, the software factory, the app, the routines and the connected apps. The song and the 45 seconds stayed.
2. Started the English demo in Docker with the dashboard in its new black look, added a Developer and three example tasks straight in its database,
   gave some routines to other agents, and took photos of the chat, the board and the week. No agent ran.
3. Drew everything on one turning ring (`scenes/orbit.*`) and removed the scenes of the CRM video, which never entered this repository.
4. Rendered with OpenFilm 0.5.8 at 1920x1080 and 60 frames a second (`--workers 5`), then compressed in two passes to about 10 MB.
5. Checked 27 moments, the frames of two scene changes, the format, and that no part is frozen, black or silent. Nobody listened to it in this step.
6. Made the Portuguese one for the website: the same code, the words in `scenes/orbit.js`, and photos of the Portuguese demo and of the CRM in its
   own language. Checked 19 moments of it.

## Commands

The Dev agent installed OpenFilm in a folder outside this repository:

```sh
npm install openfilm@0.5.8 --ignore-scripts
node node_modules/playwright-core/cli.js install chromium-headless-shell
```

Then, with `openfilm` standing for `node node_modules/openfilm/bin/openfilm.mjs` in that folder and `OPENFILM_NO_STATS=1` set:

```sh
openfilm film look 2 5 8.5 12                              # frames at those seconds, to check (the moments varied)
openfilm film render --scale 0.3334 --fps 15 --workers 2   # preview
openfilm film render --workers 3                           # final main video
openfilm film render --workers 2                           # final cut, from timelines/team
```

[README.md](README.md) has a shorter way to do the same.
