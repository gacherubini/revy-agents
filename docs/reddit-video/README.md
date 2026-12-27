# The Reddit video

Two animated videos about Revy Agents, made with [OpenFilm](https://github.com/openfilm/openfilm):

- [revy-agents.mp4](revy-agents.mp4): the main one, the whole product in 45 seconds, from `film.html`.
  The same film in Portuguese comes from `timelines/pt/film.html`; the website shows both (`landing/public/assets/product*.mp4`).
- [revy-agents-team.mp4](revy-agents-team.mp4): only the team of agents, 18 seconds, from `timelines/team/film.html`.

They are animations, not screen recordings. In the main one, the chat, the board, the routines and the CRM are animated from photos of the real screens.

- [SCRIPT.md](SCRIPT.md): what shows and when, with the exact words.
- [PRODUCTION.md](PRODUCTION.md): how they were made, step by step.
- `scenes/`: the main video is one page, `orbit.html`, with its look in `orbit.css`, everything that moves in `orbit.js` and the positions of the cards in the photos in `orbit-data.js`. The team cut uses `map.html`, `brand.html` and `link.html`.
- `assets/app/`: the photos of the dashboard, with the English demo's data. `assets/crm/`: the photos of the CRM. The Portuguese ones are in the `pt` folder of each.

## Render again

Needs Node 22.2 or later and ffmpeg. From this folder:

```sh
export OPENFILM_NO_STATS=1                                           # turns OpenFilm's anonymous statistics off
cp -r ../../site/public/characters ../../site/public/fonts ../../landing/public/assets/team assets/   # not duplicated in git
npx -y openfilm@0.5.8 open .                                         # downloads its browser once and opens the editor
npx -y openfilm@0.5.8 film look                                      # a sheet of frames, to check
npx -y openfilm@0.5.8 film render --fps 60 --out big.mp4
ffmpeg -i big.mp4 -c:v libx264 -b:v 1560k -pass 1 -an -f null /dev/null                              # two passes, for about 10 MB
ffmpeg -i big.mp4 -c:v libx264 -preset slow -b:v 1560k -maxrate 5M -bufsize 8M -pass 2 -pix_fmt yuv420p -c:a copy -movflags +faststart revy-agents.mp4
cp scenes/orbit.html scenes/orbit-pt.html                             # the page's name chooses the language
(cd timelines/pt && npx -y openfilm@0.5.8 film render --fps 60 --out ../../big.mp4)                      # in Portuguese
cd timelines/team && npx -y openfilm@0.5.8 film render --out ../../revy-agents-team.mp4
```

A light preview: add `--scale 0.3334 --fps 15 --workers 2`.

## Music

Both songs are unchanged files under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (public domain dedication; no credit required).

Main video: `assets/music-main.mp3` is "Funky House", by Of Far Different Nature.

- Source: https://opengameart.org/content/funky-house (license checked on December 27, 2026)

Team cut: `assets/music.ogg` is "A Day In, Night Out", by Tsorthan Grove.

- Source: https://opengameart.org/content/a-day-in-night-out (license checked on December 26, 2026)
