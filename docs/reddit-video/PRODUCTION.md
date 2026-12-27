# How it was made

Notes taken while the work happened. The videos are animations, not screen recordings.

## Before production

- The owner asked for the video, chose animation over real screens, and settled the characters and colors, free music, English text, the CRM as
  the example and the link at the end. The owner also asked to see the script before production.
- The planning agents turned that into the plan, with the script in [SCRIPT.md](SCRIPT.md).

## December 26, 2026: scenes and music (Dev agent)

1. Read OpenFilm's license (MIT), instructions and install scripts from a separate clone, commit `2407c6a`. It needs no key and no payment.
2. Installed the published package, `openfilm@0.5.8`, outside this repo, instead of building the clone (0.6.0, not on npm yet). Its anonymous
   statistics were turned off. ffmpeg was already on the server. Nothing was changed in OpenFilm.
3. Looked for music. FreePD had closed, and two searches of the Internet Archive failed. On OpenGameArt, four CC0 tracks were compared by
   length, loudness and description. "A Day In, Night Out" won: 100 beats per minute, even loudness and a natural ending. The agent measured
   the tracks; it can't listen to them.
4. Wrote the scenes as web pages. Most scene changes fall on the music's bars, and each video plays the end of the track, so the song
   finishes with it.
5. Drew the first sheet of frames. Fixes after it: larger text in the map and on the phone, better line breaks, and less empty space on the board.
6. A second sheet showed the task touching a column's name. It was moved down.
7. Rendered low resolution previews of both videos (640x360, 15 frames a second, 2 workers): 49 s for the main one, 18 s for the cut. Checked
   length, sound and one frame per second against the script.

Nothing was published or sent to another service.
