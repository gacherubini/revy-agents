# The Reddit video

Two animated videos about Revy Agents, made with [OpenFilm](https://github.com/openfilm/openfilm):

- [revy-agents.mp4](revy-agents.mp4): the main one, 45 seconds, from `film.html`.
- [revy-agents-team.mp4](revy-agents-team.mp4): only the team of agents, 18 seconds, from `timelines/team/film.html`.

They are animations, not screen recordings.

- [SCRIPT.md](SCRIPT.md): what shows and when, with the exact words.
- [PRODUCTION.md](PRODUCTION.md): how they were made, step by step.
- `scenes/`: one page per scene. Both videos use the same `map.html`; the main one plays it faster.

## Render again

Needs Node 22.2 or later and ffmpeg. From this folder:

```sh
export OPENFILM_NO_STATS=1                                           # turns OpenFilm's anonymous statistics off
cp -r ../../site/public/characters ../../site/public/fonts assets/   # not duplicated in git
npx -y openfilm@0.5.8 open .                                         # downloads its browser once and opens the editor
npx -y openfilm@0.5.8 film look                                      # a sheet of frames, to check
npx -y openfilm@0.5.8 film render --out revy-agents.mp4
cd timelines/team && npx -y openfilm@0.5.8 film render --out ../../revy-agents-team.mp4
```

A light preview: add `--scale 0.3334 --fps 15 --workers 2`.

## Music

Both songs are unchanged files under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain dedication; no credit required).

Main video: `assets/music-main.mp3` is "Funky House", by Of Far Different Nature.

- Source: https://opengameart.org/content/funky-house (license checked on December 27, 2026)

Team cut: `assets/music.ogg` is "A Day In, Night Out", by Tsorthan Grove.

- Source: https://opengameart.org/content/a-day-in-night-out (license checked on December 26, 2026)
