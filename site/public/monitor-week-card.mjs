// "My team this week": the last seven days of the whole team as a picture to keep and share (Monitor, Overview). It is drawn here, in the
// browser, from what /api/monitor already answers, and nothing is uploaded. The words and numbers come ready from weekCard (monitor-data.mjs).
import { tx } from './language.mjs';
import { ler } from '/settings-parts.mjs';
import { criarJanela } from '/agent-dialogs.mjs';
import { weekCard } from '/monitor-data.mjs';
import { h, rosto } from '/monitor-parts.mjs';

const WIDTH = 1080, EDGE = 72, GAP = 20, FACTS = 300, FACT = 196, ROW = 124, FACE = 88;
const TITLE = 'Sora, Manrope, sans-serif', BODY = 'Manrope, system-ui, sans-serif';

// The face as the screens show it: the drawing (or the initial of an agent already deleted) and the colors its CSS gives it.
async function faceOf(agent, place) {
  const e = rosto(agent, 40), img = e.querySelector('img');
  place.append(e);
  const { backgroundColor, color } = getComputedStyle(e);
  e.remove();
  await img?.decode().catch(() => {}); // without the drawing, its color stays
  return { img: img?.naturalWidth ? img : null, initial: img ? '' : e.textContent, backgroundColor, color };
}

function draw(canvas, card, faces) {
  const css = getComputedStyle(document.body), color = (name) => css.getPropertyValue(name).trim(), g = canvas.getContext('2d');
  canvas.width = WIDTH; canvas.height = FACTS + FACT + card.agents.length * ROW - (ROW - FACE) + EDGE;
  const box = (x, y, w, height, r, fill) => { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, height, r); g.fill(); };
  // One line of text, smaller until it fits; what does not fit even at 60% is cut.
  const write = (text, x, y, { size, weight = 700, family = BODY, fill = color('--text'), width = WIDTH - 2 * EDGE, align = 'left' }) => {
    g.textAlign = align; g.fillStyle = fill;
    const set = (s) => { g.font = `${weight} ${s}px ${family}`; return g.measureText(text).width; };
    const full = set(size);
    if (full > width && set(Math.max(size * 0.6, size * width / full)) > width) {
      const letters = [...text];
      while (letters.length && g.measureText(`${letters.join('')}…`).width > width) letters.pop();
      text = `${letters.join('').trimEnd()}…`;
    }
    g.fillText(text, x, y);
    return g.measureText(text).width;
  };
  box(0, 0, WIDTH, canvas.height, 0, color('--bg'));
  g.textBaseline = 'alphabetic';
  write(card.title, EDGE, 142, { size: 66, family: TITLE });
  write(card.range, EDGE, 206, { size: 34, weight: 600, fill: color('--text-muted') });
  write('Revy Agents', WIDTH - EDGE, 206, { size: 34, family: TITLE, fill: color('--text-muted'), align: 'right' });

  const wide = (WIDTH - 2 * EDGE - GAP * (card.facts.length - 1)) / card.facts.length;
  card.facts.forEach(({ label, value, note }, i) => {
    const x = EDGE + i * (wide + GAP), inside = { width: wide - 48 };
    box(x, FACTS - 44, wide, FACT, 24, color('--raised'));
    write(label, x + 24, FACTS + 6, { ...inside, size: 26, weight: 600, fill: color('--text-muted') });
    write(value, x + 24, FACTS + 72, { ...inside, size: 50, family: TITLE });
    write(note, x + 24, FACTS + 120, { ...inside, size: 26, weight: 600, fill: color('--text-muted') });
  });

  const left = EDGE + FACE + 28;
  card.agents.forEach((a, i) => {
    const y = FACTS + FACT + i * ROW, face = faces[i];
    box(EDGE, y, FACE, FACE, FACE / 2, face.backgroundColor);
    if (face.img) { g.save(); g.clip(); g.drawImage(face.img, EDGE, y, FACE, FACE); g.restore(); }
    else write(face.initial, EDGE + FACE / 2, y + 58, { size: 40, family: TITLE, fill: face.color, align: 'center' });
    const number = write(a.value, WIDTH - EDGE, y + 42, { size: 38, family: TITLE, align: 'right', width: 240 });
    write(a.name, left, y + 42, { size: 34, width: WIDTH - EDGE - left - number - 32 });
    const track = WIDTH - EDGE - left;
    box(left, y + 62, track, 14, 7, color('--raised'));
    box(left, y + 62, Math.max(14, track * a.part), 14, 7, color('--mo-dado'));
  });
}

export function createWeekCard({ agenteDe }) {
  const view = criarJanela({ id: 'dlg-semana', classe: 'mo-janela' });
  let turn = 0;
  const foot = (...buttons) => { view.pe.replaceChildren(...buttons, h('button', { type: 'button', class: 'mo-bt', 'data-fechar': '' }, tx('Fechar'))); view.pe.hidden = false; };
  const say = (text) => view.meio.replaceChildren(h('p', { class: 'mo-nada', role: 'status' }, text));

  async function paint(mine) {
    const data = await ler('/api/monitor?periodo=7'); // always the whole team and seven days, whatever the filters show
    if (!data.total.n) return mine === turn && say(tx('Nenhuma resposta nos últimos 7 dias.'));
    const card = weekCard(data, (id) => agenteDe(id).nome);
    const [faces] = await Promise.all([Promise.all(card.agents.map((a) => faceOf(agenteDe(a.id), view.el))), ...['Sora', 'Manrope'].map((f) => document.fonts.load(`700 40px ${f}`).catch(() => {}))]);
    if (mine !== turn) return;
    const canvas = h('canvas', { class: 'mo-semana', role: 'img', 'aria-label': [card.title, card.range, ...card.facts.map((f) => `${f.label}: ${f.value}, ${f.note}`), ...card.agents.map((a) => `${a.name}: ${a.value}`)].join('. ') });
    draw(canvas, card, faces);
    view.meio.replaceChildren(canvas);
    const save = h('button', { type: 'button', class: 'mo-bt cheio', onclick: () => canvas.toBlob((blob) => {
      const link = h('a', { href: URL.createObjectURL(blob), download: `${card.title} ${data.serie.at(-1).dia}.png` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000); // the browser may still be reading it
    }, 'image/png') }, tx('Salvar imagem'));
    foot(save); save.focus({ preventScroll: true });
  }
  return function open() {
    view.titulo.textContent = tx('Minha equipe esta semana');
    view.meio.replaceChildren(h('div', { class: 'mo-ossos', 'aria-hidden': 'true' }, [0, 1, 2, 3].map(() => h('span', { class: 'osso' }))));
    foot(); view.abrir('.cf-d-pe [data-fechar]');
    const mine = ++turn;
    paint(mine).catch((e) => mine === turn && say(e.message));
  };
}
