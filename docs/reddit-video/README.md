# The Reddit video

Two animated videos about Revy Agents, made with [OpenFilm](https://github.com/openfilm/openfilm): the main one (60 seconds, `film.html`) and
a cut with only the team of agents (18 seconds, `timelines/team/film.html`). They are animations, not screen recordings.

- [SCRIPT.md](SCRIPT.md): what shows and when, with the exact words.
- [PRODUCTION.md](PRODUCTION.md): how they were made, step by step.
- `scenes/`: one page per scene. Both videos use the same `map.html`.

## Render again

Needs Node 22.2 or later and ffmpeg. From this folder:

```sh
cp -r ../../site/public/characters ../../site/public/fonts assets/   # not duplicated in git
npx -y openfilm@0.5.8 open .                                         # downloads its browser once and opens the editor
npx -y openfilm@0.5.8 film look                                      # a sheet of frames, to check
npx -y openfilm@0.5.8 film render --out main.mp4
cd timelines/team && npx -y openfilm@0.5.8 film render --out ../../team.mp4
```

A light preview: add `--scale 0.3334 --fps 15 --workers 2`.

## Music

`assets/music.ogg` is "A Day In, Night Out", by Tsorthan Grove, unchanged.

- Source: https://opengameart.org/content/a-day-in-night-out
- License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain dedication; no credit required). Checked on December 26, 2026.
