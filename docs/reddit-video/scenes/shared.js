// What every scene shares. A scene draws any moment from `t` alone, so nothing here keeps state between frames.
const $ = (s) => document.querySelector(s);
const clamp = (x) => Math.min(1, Math.max(0, x));
const BEAT = 60 / 128; // the main video's song, in seconds
const lerp = (a, b, k) => a + (b - a) * k;
// 0 before `start`, 1 after `start + d`, eased.
const ease = (t, start, d = 0.45) => 1 - (1 - clamp((t - start) / d)) ** 3;
const pop = (t, start, d = 0.5) => { const x = clamp((t - start) / d) - 1; return 1 + 2.4 * x ** 3 + 1.4 * x ** 2; };
// Comes in at `from` rising a little, goes out at `to`.
function show(el, t, from, to = Infinity) {
  const k = ease(t, from), out = ease(t, to, 0.2);
  el.style.opacity = k * (1 - out);
  el.style.translate = `0 ${lerp(26, 0, k)}px`;
}
// Captions of a scene: [text, from, to]. The first element of the page's .caption family is made here.
function captions(list) {
  const els = list.map(([text]) => { const el = document.createElement('div'); el.className = 'caption'; el.textContent = text; document.body.append(el); return el; });
  return (t) => list.forEach(([, from, to], i) => show(els[i], t, from, to));
}
const ready = Promise.all([
  ...['700 48px Sora', '600 48px Manrope', '600 48px "JetBrains Mono"'].map((f) => document.fonts.load(f)),
  ...[...document.images].map((i) => i.decode()),
]);
