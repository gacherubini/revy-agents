// The whole main video. Every frame is drawn from `t` alone. Times are in beats of the song (see BEAT in shared.js).
const at = (beat) => beat * BEAT;
const smooth = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };
const between = (t, from, to, d = 0.25) => smooth((t - from) / d) * (1 - smooth((t - to) / d));
const press = (t, when) => Math.sin(Math.PI * clamp((t - when + 0.12) / 0.26));
function random(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const luck = random(7), all = (s) => [...document.querySelectorAll(s)], TAU = Math.PI * 2;

// The same film in Portuguese: orbit-pt.html, a copy of orbit.html made before a render (see README.md). The words are here and the photos in assets/app/pt and assets/crm/pt.
const PT = location.pathname.endsWith('-pt.html') && {
  'Meet your AI team.': 'Conheça o seu time de IA.', 'One agent for each job.': 'Um agente para cada função.', 'Just ask.': 'É só pedir.', 'They help each other.': 'Eles se ajudam.', 'They ask before sending.': 'E pedem o seu sim.',
  'Need software? Ask for it.': 'Precisa de software? Peça.', 'The PM plans. You approve.': 'O PM planeja. Você aprova.', 'The Designer draws it.': 'O Designer desenha.', 'The Dev builds it.': 'O Dev constrói.', 'The Reviewer finds bugs.': 'O Reviewer acha os erros.', 'QA tests it.': 'O QA testa.',
  'Follow it all on one board.': 'Acompanhe tudo no quadro.', 'You get a pull request.': 'A pull request chega pronta.', 'And your app is ready.': 'E o seu app está pronto.', 'They work on a schedule.': 'Rotinas na hora marcada.', 'Your models. Your apps.': 'Os seus modelos. Os seus apps.',
  'Your day': 'Seu dia', 'Your money': 'Seu dinheiro', 'Your calendar': 'Sua agenda', 'Your customers': 'Seus clientes',
  "Why did Renata's<br>sales tax go up?": 'Por que o DAS da<br>Renata subiu?', "Better sales month.<br>It's not a penalty.": 'Ela vendeu mais.<br>Não é multa.', 'Reply for Renata<br>is ready. Send it?': 'A resposta da Renata<br>está pronta. Envio?', 'Yes, send it': 'Sim, pode enviar', 'Sent': 'Enviada',
  'Build a sales CRM for my company': 'Crie um CRM para a minha empresa', 'Plan: Sales CRM': 'Plano: CRM de vendas', 'Customers': 'Clientes', 'Deals, drag and drop': 'Negócios, é só arrastar', 'Tasks': 'Tarefas', 'Sales reports': 'Relatórios de vendas', 'Approve': 'Aprovar', 'Approved': 'Aprovado',
  'Add a customer': 'Cadastrar um cliente', 'Drag a deal': 'Arrastar um negócio', 'Open the reports': 'Abrir os relatórios', "Bug: a stage that doesn't exist": 'Erro: uma etapa que não existe', 'Fixed before you see it': 'Corrigido antes de você ver',
  'Finance': 'Financeiro', 'Calendar': 'Agenda', 'Developer': 'Desenvolvedor', 'Prospecting': 'Prospecção', 'Support': 'Atendimento', 'Free and open source': 'Grátis e de código aberto',
};
const tx = (text) => (PT && PT[text]) || text, photo = (file) => (PT ? file.replace(/(app|crm)\//, '$1/pt/') : file);
if (PT) { for (const el of all('.say, .card h2, .left')) el.innerHTML = tx(el.innerHTML); for (const el of all('#world img')) el.src = photo(el.getAttribute('src')); }

// When each panel is in front, in beats. The song calms down at 32, with the software factory, and its beat comes back at 64, with the app.
const [CHAT, HELP, YES, ASK, PM, DESIGN, DEV, REVIEW, QA, BOARD, APP, WEEK, APPS] = [15, 21, 27, 31.5, 36, 40.5, 44, 47.5, 52, 56, 64, 72.5, 78.5].map(at);
const JOBS = at(7), MARK = at(84.5), END = at(96), ARRIVE = [CHAT, HELP, YES, ASK, PM, DESIGN, DEV, REVIEW, QA, BOARD, APP, WEEK, APPS];
const LIGHT = ['#fff5e8', '#fff5e8', '#ff8426', '#5790ff', '#ff8426', '#5790ff', '#ff6fae', '#ff8426', '#b277ff', '#4be38c', '#ff8426', '#5790ff', '#2fdcd8', '#fff5e8'];

const CAPTIONS = [
  ['Meet your AI team.', -1, JOBS], ['One agent for each job.', JOBS, CHAT], ['Just ask.', CHAT, HELP], ['They help each other.', HELP, YES], ['They ask before sending.', YES, ASK],
  ['Need software? Ask for it.', ASK, PM], ['The PM plans. You approve.', PM, DESIGN], ['The Designer draws it.', DESIGN, DEV], ['The Dev builds it.', DEV, REVIEW], ['The Reviewer finds bugs.', REVIEW, QA], ['QA tests it.', QA, BOARD],
  ['Follow it all on one board.', BOARD, at(61)], ['You get a pull request.', at(61), APP], ['And your app is ready.', APP, WEEK], ['They work on a schedule.', WEEK, APPS], ['Your models. Your apps.', APPS, MARK],
].map(([text, from, to]) => { const el = document.createElement('div'); el.className = 'caption'; el.innerHTML = tx(text).split(' ').map((w) => `<span>${w}</span>`).join(' '); document.body.append(el); return { words: [...el.children], el, from, to }; });
// Words turn up one after the other, and leave together.
function drawCaptions(t) {
  for (const { el, words, from, to } of CAPTIONS) {
    const out = smooth((t - to + 0.16) / 0.14); el.style.visibility = t < from - 0.2 || out >= 1 ? 'hidden' : 'visible'; el.style.opacity = 1 - out; el.style.translate = `0 ${-34 * out}px`;
    words.forEach((w, i) => { const k = ease(t, from - 0.12 + i * 0.055, 0.42); w.style.opacity = clamp(k * 1.6); w.style.transform = `translateY(${lerp(50, 0, k)}px) rotateX(${lerp(-88, 0, k)}deg)`; });
  }
}

// ---------- the panels' contents ----------
const CREW = [['revy', '#fff5e8', 'Your day'], ['financas', '#4be38c', 'Your money'], ['agenda', '#2fdcd8', 'Your calendar'], ['atendimento', '#5790ff', 'Your customers'], ['prospeccao', '#b277ff', ''], ['designer', '#ff6fae', ''], ['trabalho', '#ff8426', '']];
$('#team').insertAdjacentHTML('afterbegin', CREW.map(([who]) => `<div class="mate ${who === 'revy' ? 'dark' : ''}"><img src="../assets/team/${who}.webp"></div>`).join(''));
$('.job').innerHTML = CREW.slice(0, 4).map(([, light, job]) => `<b style="color:${light}">${tx(job)}</b>`).join('');
const mates = all('.mate'), jobs = all('.job b'), panels = all('.panel');

const tick = (color) => `<svg viewBox="0 0 58 58"><circle cx="29" cy="29" r="29" fill="${color}"/><path d="M17 30l8.500 8.500L42 21" fill="none" stroke="#000" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const list = (box, texts, top, step, color) => texts.map((text, i) => { const el = document.createElement('div'); el.className = 'item'; el.style.top = `${top + i * step}px`; el.innerHTML = tick(color) + tx(text); $(box).append(el); return el; });
const plan = list('#plan', ['Customers', 'Deals, drag and drop', 'Tasks', 'Sales reports'], 138, 78, '#5790ff');
const checks = list('#qa', ['Add a customer', 'Drag a deal', 'Open the reports'], 70, 150, '#4be38c'); checks.forEach((el) => { el.style.fontSize = '72px'; });

// The sketch has the real app's shapes: side menu, header, four columns of deals.
const shapes = [[2, 2, 178, 612, 0], [30, 34, 110, 26, 6], ...[0, 1, 2, 3].map((i) => [30, 104 + i * 56, 122, 22, 6]), [214, 34, 190, 34, 8], [820, 30, 156, 44, 12]];
[3, 4, 3, 2].forEach((many, c) => { shapes.push([214 + c * 196, 106, 176, 8, 4]); for (let i = 0; i < many; i++) shapes.push([214 + c * 196, 136 + i * 114, 176, 98, 14]); });
$('#sketch').innerHTML = shapes.map(([x, y, w, h, r]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" stroke="#ff6fae" stroke-width="4" pathLength="1" stroke-dasharray="1 1" fill="#ff6fae"/>`).join('');
const rects = [...$('#sketch').children];

const CODE = ['def move(deal, stage):', '    if stage == deal.stage:', '        return deal', '    deal.stage = stage', '    deal.save()'], FIX = ['    if stage not in STAGES:', '        raise Error("No stage")'];
const paint = (line) => line.replace(/&/g, '&amp;').replace(/\b(def|if|return|not in|raise)\b/g, '<i>$1</i>');
const lines = (box, texts) => texts.map((text) => { const el = document.createElement('div'); el.className = 'code'; el.innerHTML = `<b></b><span>${paint(text)}</span>`; $(box).append(el); return el; });
const devLines = lines('#dev', CODE), reviewLines = lines('#review', CODE), fixLines = lines('#review', FIX);
devLines.forEach((el, i) => { el.style.top = `${104 + i * 84}px`; });

const S = 1520 / 1440; // the dashboard's photos are 1440 px wide, shown at 1520
const boards = all('#p-board .full'), moves = all('#p-board .move'), week = $('#p-week .lens');
moves.forEach((el, i) => { const [x, y, w] = BOARD_CARDS[i]; el.style.cssText = `left:${x * S}px;top:${y * S}px;width:${w * S}px`; });
const routines = (PT ? WEEK_CARDS_PT : WEEK_CARDS).map(([x, y, w, h]) => { const el = document.createElement('div'); el.className = 'routine'; el.style.cssText = `left:${x * S}px;top:${y * S}px;width:${w * S}px;height:${h * S}px`; el.innerHTML = `<img src="${photo('../assets/app/week.webp')}" style="left:${-x * S}px;top:${-y * S}px">`; week.append(el); return { el, x, y }; });
const apps = Object.entries(LOGOS).map(([, [box, art]]) => { const el = document.createElement('div'); el.className = 'app'; el.innerHTML = `<svg viewBox="${box}">${art}</svg>`; $('#p-apps').append(el); return el; });

const CAST = [['Revy', 'revy', '#fff5e8'], ['Finance', 'financas', '#4be38c'], ['Calendar', 'agenda', '#2fdcd8'], ['Developer', 'trabalho', '#ff8426'], ['Design', 'designer', '#ff6fae'], ['Prospecting', 'prospeccao', '#b277ff'], ['Support', 'atendimento', '#5790ff']];
$('#cast').innerHTML = CAST.map(([name, who]) => `<div class="cast abs ${who === 'revy' ? 'dark' : ''}"><img src="../assets/team/${who}.webp"><span>${tx(name)}</span></div>`).join('');
const cast = all('.cast');

// ---------- light ----------
const P = 1800, CX = 960, CY = 560, R = 1700, STEP = 48 * Math.PI / 180; // the same perspective as #world
const c = $('#sharp').getContext('2d'), glow = [$('#near'), $('#far')].map((x) => x.getContext('2d'));
const eye = (x, y, z) => { const s = P / (P - z); return [CX + x * s, CY + y * s, s]; };
const stars = Array.from({ length: 130 }, () => ({ a: luck() * TAU, y: -640 + luck() * 1200, r: 0.7 + luck() ** 3 * 2.2, phase: luck() * TAU }));
const road = Array.from({ length: 64 }, () => ({ d: (luck() + luck() - 1) * 74, wave: 5 + luck() * 24, freq: 2 + Math.floor(luck() * 7), phase: luck() * TAU, force: 0.25 + luck() ** 2 * 0.75, pulse: luck(), pace: 0.05 + luck() * 0.09 }));
const sky = Array.from({ length: 16 }, () => ({ d: (luck() + luck() - 1) * 260, wave: 20 + luck() * 60, freq: 1 + Math.floor(luck() * 4), phase: luck() * TAU, force: 0.12 + luck() * 0.2, pulse: luck(), pace: 0.04 + luck() * 0.06 }));

// The threads that lie around the ring, seen from the camera's side. `cam` counts panels.
function drawRing(t, cam, base, set, strength) {
  const tone = c.createLinearGradient(0, 0, 1920, 0), near = Math.floor(cam);
  for (let i = near - 1; i <= near + 2; i++) { const a = (i - cam) * STEP; if (Math.abs(a) > 1.4) continue; const [x] = eye(Math.sin(a) * R, 0, Math.cos(a) * R - R); if (x >= 0 && x <= 1920) tone.addColorStop(x / 1920, LIGHT[(i + 14) % 14]); }
  c.strokeStyle = tone;
  const point = (l, a) => { const w = a + cam * STEP; return eye(Math.sin(a) * (R + l.d * 0.4), base + l.d + Math.sin(w * l.freq + l.phase + t * 0.9) * l.wave, Math.cos(a) * R - R); };
  const line = (l, from, to) => { c.beginPath(); for (let a = from; a <= to + 0.001; a += 0.035) { const [x, y] = point(l, a); a === from ? c.moveTo(x, y) : c.lineTo(x, y); } c.stroke(); };
  for (const l of set) {
    c.lineWidth = 1 + l.force; c.globalAlpha = l.force * 0.75 * strength; line(l, -0.86, 0.86);
    const u = ((t * l.pace * 4 + l.pulse) % 1) * 1.9 - 0.95; if (l.pulse < 0.6) { c.globalAlpha = strength; c.lineWidth = 2.6; line(l, u, u + 0.08); }
  }
}
// The ball of light: a sphere wound with threads. It is the request, and what everything turns around.
const strands = Array.from({ length: 30 }, () => ({ turn: luck() * Math.PI, open: luck() * Math.PI, speed: 0.6 + luck() * 1.2, force: 0.4 + luck() * 0.6 }));
function ball(x, y, r, turn, alpha, color = () => '#fff') {
  if (alpha <= 0 || r <= 0.5) return;
  strands.forEach((s, i) => { c.globalAlpha = s.force * alpha; c.strokeStyle = color(i); c.lineWidth = 1.8; c.beginPath(); c.ellipse(x, y, r, r * Math.abs(Math.sin(s.open + turn * s.speed)), s.turn + turn * 0.4, 0, TAU); c.stroke(); });
  c.globalAlpha = 0.16 * alpha; c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
}
// A bundle of threads between two points, hanging a little.
function bundle(ax, ay, bx, by, color, t, strength, grown = 1, many = 9, sag = 60) {
  c.strokeStyle = color;
  for (let i = 0; i < many; i++) { const k = i / (many - 1) - 0.5, mx = (ax + bx) / 2 + k * 40, my = (ay + by) / 2 + sag + k * 130 + Math.sin(t * 1.7 + i) * 16;
    c.globalAlpha = strength * (0.35 + 0.5 * Math.abs(Math.sin(i * 2.3))); c.lineWidth = 1.5; c.setLineDash([2000 * grown, 4000]); c.beginPath(); c.moveTo(ax, ay); c.quadraticCurveTo(mx, my, bx, by); c.stroke(); }
  c.setLineDash([]);
}

// The mark at the end has the logo's proportions, as in landing/public/js/threads.js.
const K = 1.42, FLOOR = 1000, STEM = 1238, TOP = 226, TURN = 190 * K, SPOT = { x: STEM + 380 * K, y: TOP, r: 70 * K }, castX = (i) => 210 + i * 250;
const mark = CAST.flatMap((_, a) => Array.from({ length: 34 }, () => {
  const d = Math.max(-1, Math.min(1, (a + 0.5 + (luck() + luck() - 1) * 1.05) / 7 * 2 - 1)) * 60 * K, out = (luck() - 0.5) * 2, x0 = castX(a) + out * 34, x1 = STEM + d, meet = 790, up = FLOOR - meet, center = TOP + TURN, points = [];
  for (let i = 0; i <= 30; i++) { const k = i / 30, u = 1 - k; points.push([u ** 3 * x0 + 3 * u * u * k * (x0 + (x1 - x0) * 0.12) + 3 * u * k * k * x1 + k ** 3 * x1, u ** 3 * FLOOR + 3 * u * u * k * (FLOOR - up * (0.8 + out * 0.14)) + 3 * u * k * k * (meet + up * 0.12) + k ** 3 * meet]); }
  for (let i = 1; i <= 10; i++) points.push([x1, lerp(meet, center, i / 10)]);
  const r = TURN - d, tip = Math.sqrt(Math.max(0, (60 * K) ** 2 - d * d));
  for (let i = 1; i <= 26; i++) { const g = Math.PI / 2 * (i / 26); points.push([STEM + TURN - Math.cos(g) * r, center - Math.sin(g) * r]); }
  points.push([STEM + TURN + tip, center - r]);
  return { a, points, wave: 1.5 + luck() * 6, freq: 0.06 + luck() * 0.1, phase: luck() * TAU, force: 0.25 + luck() ** 2 * 0.75, late: luck() * 0.22, pulse: luck(), pace: 0.2 + luck() * 0.25 };
}));
function drawMark(t, grown, strength) {
  for (const l of mark) {
    const last = l.points.length - 1, reach = Math.round(last * smooth((grown - l.late) / 0.78)); if (reach < 1) continue;
    // The threads sway sideways, never along themselves.
    const Q = (i) => { const [x, y] = l.points[i], [ax, ay] = l.points[Math.max(0, i - 1)], [bx, by] = l.points[Math.min(last, i + 1)], long = Math.hypot(bx - ax, by - ay) || 1, s = Math.sin(i * l.freq * 2 + l.phase + t * 0.9) * l.wave * Math.min(1, i / 8); return [x - (by - ay) / long * s, y + (bx - ax) / long * s]; };
    const line = (a, b) => { c.beginPath(); c.moveTo(...Q(a)); for (let i = a + 1; i <= b; i++) c.lineTo(...Q(i)); c.stroke(); };
    c.strokeStyle = CAST[l.a][2]; c.globalAlpha = l.force * 0.75 * strength; c.lineWidth = 1 + l.force * 0.7; line(0, reach);
    const i = Math.floor(((t * l.pace + l.pulse) % 1) * last);
    if (l.pulse < 0.6 && i > 3 && i <= reach) { c.globalAlpha = strength; c.lineWidth = 2.4; line(i - 3, i); }
  }
}

// ---------- one frame ----------
const turnAt = (when, d = 0.62) => (t) => { const x = clamp((t - when + d * 0.55) / d); return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; };
const TURNS = ARRIVE.map((when) => turnAt(when)), camera = (t) => TURNS.reduce((sum, f) => sum + f(t), 0);
const look = (el, zoom, x, y) => { el.style.transform = `translate(${760 - x * S * zoom}px, ${405 - y * S * zoom}px) scale(${zoom})`; }; // (x, y) of the photo in the window's middle
window.film = {
  duration: END,
  // The pictures again: this file adds some, and the Portuguese film changes their address while the first ones load.
  ready: Promise.allSettled([ready]).then(() => Promise.all([...document.images].map((img) => img.decode()))),
  frame(t) {
    drawCaptions(t);
    const cam = camera(t), speed = (camera(t + 0.02) - camera(t - 0.02)) / 0.04, leave = smooth((t - MARK + 0.3) / 0.45), beat = Math.abs(Math.sin(t * Math.PI / BEAT));
    panels.forEach((el, i) => { const d = i - cam, near = Math.abs(d) < 1.25; el.style.display = near ? '' : 'none'; if (!near) return;
      el.style.transform = i ? `translateZ(${-R - leave * 500}px) rotateY(${d * 48}deg) translateZ(${R}px)` : `translateX(${d * 1500}px)`; el.style.opacity = clamp(1.25 - Math.abs(d) * 1.15) * (1 - leave) * (i === 1 ? smooth(cam * 4) : 1);
      const who = el.querySelector('.who'); if (who && i !== 2) { const hop = pop(t, ARRIVE[i - 1] - 0.05, 0.45); who.style.left = `${(i === 1 ? 300 : 440) + d * 380}px`; who.style.top = `${lerp(1160, 1000, clamp(hop)) - beat * 14}px`; who.style.scale = lerp(0.6, i === 1 ? 1.02 : 1.24, Math.max(0, hop)); } });

    c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, 1920, 1080); c.globalCompositeOperation = 'lighter'; c.lineCap = c.lineJoin = 'round';
    c.fillStyle = '#fff'; for (const s of stars) { const a = ((s.a - cam * STEP * 0.5 - t * 0.02) % TAU + TAU * 1.5) % TAU - Math.PI; if (Math.abs(a) > 0.9) continue; c.globalAlpha = 0.35 + 0.25 * Math.sin(t * 1.4 + s.phase); const long = Math.min(60, Math.abs(speed) * 9); c.beginPath(); c.roundRect(CX + Math.sin(a) * 1250 - long / 2, CY + s.y, s.r * 2 + long, s.r * 2, s.r); c.fill(); }
    const onRing = smooth((t - CHAT + 0.35) / 0.5) * (1 - leave);
    if (onRing > 0) { drawRing(t, cam, 455, road, onRing); drawRing(t, cam, -470, sky, onRing); }

    // The team turns around the ball; then one of them comes to the front on every second beat.
    const birth = ease(t, 0.05, 0.7), dim = 1 - smooth((t - CHAT + 0.35) / 0.35), hits = [0, 1, 2, 3].map((i) => JOBS + at(i * 2)), stepIn = hits.slice(1).reduce((s, h) => s + turnAt(h, 0.5)(t), 0);
    const fast = clamp(t / (JOBS + 0.1)), spin = TAU * 2.5 * (1 - (1 - fast) ** 2.2) - TAU * 2.5 + stepIn * TAU / 7, jobsOn = smooth((t - JOBS + 0.2) / 0.4), r = lerp(lerp(120, 640, birth), 700, jobsOn);
    if (dim > 0) {
      const back = lerp(-r, -760, jobsOn), hub = eye(0, -120, back);
      mates.forEach((el, i) => {
        const a = i * TAU / 7 - spin, x = Math.sin(a) * r, deep = Math.cos(a), z = deep * r - r, inn = pop(t, 0.12 + i * 0.09, 0.5), front = jobsOn * smooth((deep - 0.8) / 0.2), y = lerp(330, 365, jobsOn) + (deep - 1) * 62 - beat * 12 * front;
        el.style.left = `${CX + x}px`; el.style.top = `${CY + y}px`; el.style.transform = `translateZ(${z}px) scale(${Math.max(0, inn) * lerp(1, 1.42, front)})`; el.style.zIndex = Math.round(deep * 100) + 100; el.style.filter = `brightness(${lerp(0.42, 1, smooth((deep + 1) / 1.7))})`;
        const [sx, sy, s] = eye(x, y - 170, z); bundle(hub[0], hub[1], sx, sy, CREW[i][1], t + i, dim * clamp(inn) * lerp(0.35, 0.9, (deep + 1) / 2), clamp(inn), 7, 40 * s);
      });
      jobs.forEach((el, i) => { const on = between(t, hits[i] - 0.12, (hits[i + 1] ?? CHAT) - 0.22, 0.14); el.style.opacity = on; el.style.transform = `rotateX(${(1 - on) * 80}deg)`; });
    }

    // Two agents, and the question that goes from one to the other.
    { const [a, b] = all('#p-help .who'), d = 2 - cam, ask = smooth((t - HELP - 0.35) / 0.5), back = smooth((t - at(24) - 0.05) / 0.5);
      [a, b].forEach((el, i) => { const inn = pop(t, HELP + i * 0.12, 0.45); el.style.left = `${(i ? 1560 : 360) + d * 300}px`; el.style.top = `${1000 - beat * 12 * (i ? 1 : 0.6)}px`; el.style.scale = 1.12 * Math.max(0, inn); });
      const line = [['#q', 0.12, 230, 214, '#5790ff'], ['#r', at(3) + 0.35, 1070, 214, '#ff8426']]; line.forEach(([s, w, x, y, bg]) => { const e = $(s), k = pop(t, HELP + w, 0.4); e.style.cssText = `left:${x}px;top:${y}px;background:${bg};color:#000;scale:${Math.max(0, k)};opacity:${clamp(k * 2)};transform-origin:${x < 600 ? '10%' : '90%'} 100%`; });
      const seen = between(t, HELP + 0.1, YES - 0.3, 0.2); if (seen > 0) { bundle(500, 860, 1420, 860, '#ff8426', t, seen * 0.7, 1, 6, 90); bundle(500, 860, 1420, 860, '#5790ff', t + 2, seen * 0.7, 1, 6, -10); } }

    // The ball: in the middle of the team, then down on the threads, then in the middle of the apps, then the dot of the mark.
    { const go = smooth((t - CHAT + 0.4) / 0.6), up = smooth((t - APPS + 0.25) / 0.55), home = smooth((t - MARK + 0.15) / 0.75), helping = between(t, HELP + 0.25, YES - 0.35, 0.25), trip = smooth((t - HELP - 0.4) / 0.6) - smooth((t - at(24) - 0.1) / 0.6);
      const hub = eye(0, -120, lerp(-r, -760, jobsOn)); let x = lerp(hub[0], 960, go), y = lerp(hub[1], 1016 - beat * 10, go), size = lerp(lerp(10, 108, birth), 44, go);
      x = lerp(x, lerp(520, 1400, trip), helping); y = lerp(y, 860 - Math.sin(Math.PI * trip) * 40, helping);
      const asked = between(t, ASK - 0.2, at(35.3), 0.2); x = lerp(x, 960, asked); size *= 1 - 0.75 * asked;
      x = lerp(x, 960, up); y = lerp(y, 610, up); size = lerp(size, 130, up); x = lerp(x, SPOT.x, home); y = lerp(y, SPOT.y, home) - Math.sin(Math.PI * home) * 60; size = lerp(size, SPOT.r, home);
      ball(x, y, size + Math.min(20, Math.abs(speed) * 3), t * 1.6 + cam * 3, clamp(t / 0.2), home > 0 || t < CHAT ? (i) => CAST[i % 7][2] : () => '#fff'); }
    if (t > MARK - 0.1) drawMark(t, clamp((t - MARK + 0.05) / 2.1), smooth((t - MARK + 0.1) / 0.3));

    // The apps circle the ball on two rings, one above and one below, turning opposite ways.
    if (t > APPS - 0.6 && t < MARK + 0.4) apps.forEach((el, i) => { const inn = pop(t, APPS - 0.1 + i * 0.045, 0.5), ring = i % 2 ? 1 : -1, a = Math.floor(i / 2) * TAU / 5 + ring * (0.3 + 4.2 * (1 - (1 - clamp((t - APPS + 0.4) / 3.6)) ** 2.2)), rr = lerp(250, ring > 0 ? 720 : 600, clamp(inn)), x = Math.sin(a) * rr, z = Math.cos(a) * rr, y = ring * 175 + Math.cos(a) * 55 + x * ring * 0.09;
      const [sx, sy] = eye(x, y + 50, z - 660); el.style.left = `${CX + x - 85}px`; el.style.top = `${CY + y + 50 - 85}px`; el.style.transform = `translateZ(${z - 560}px) scale(${Math.max(0, inn) * 1.25})`; el.style.zIndex = Math.round(z) + 1000; el.style.filter = `brightness(${lerp(0.45, 1, smooth((z / rr + 1) / 1.5))})`;
      bundle(960, 610, sx, sy, CAST[i % 7][2], t + i, 0.8 * clamp(inn) * (1 - leave) * clamp(1.25 - Math.abs(13 - cam) * 1.15), 1, 4, 30); });

    c.globalAlpha = 1;
    for (const g of glow) { g.clearRect(0, 0, g.canvas.width, g.canvas.height); g.drawImage($('#sharp'), 0, 0, g.canvas.width, g.canvas.height); }
    const here = Math.round(cam); $('#tint').style.background = `radial-gradient(circle at 960px 700px, ${LIGHT[here]} 0, transparent 1100px)`; $('#tint').style.opacity = (LIGHT[here] === '#fff5e8' ? 0.06 : 0.17) * (1 - 2 * Math.min(0.5, Math.abs(cam - here))) * (1 - leave) * smooth(t / 0.6);

    // Ask Revy.
    show($('#you'), t, CHAT + 0.05); $('#you').style.scale = lerp(0.7, 1, pop(t, CHAT + 0.05, 0.4)); { const k = smooth((t - at(17)) / 1.15), el = $('#revy'); el.style.opacity = smooth((t - at(17) + 0.05) / 0.12); el.style.clipPath = `inset(0 0 ${lerp(88, 0, k)}% 0 round 40px)`; }
    const sent = at(29.6); { const yes = t >= sent, b = $('#yes'); b.textContent = tx(yes ? 'Sent' : 'Yes, send it'); b.style.background = yes ? '#4be38c' : '#fff'; b.style.scale = 1 - 0.08 * press(t, sent); }

    // Ask for software: typed, sent, and off it goes to the team.
    const TEXT = tx('Build a sales CRM for my company'), go = at(35.3), away = smooth((t - go) / 0.3); $('#text').textContent = TEXT.slice(0, Math.round(clamp((t - ASK - 0.05) / 1.15) * TEXT.length));
    { const s = $('#ask').style, w = lerp(1500, 90, away), h = lerp(230, 90, away); s.width = `${w}px`; s.height = `${h}px`; s.left = `${960 - w / 2}px`; s.top = `${lerp(550, 1000, away ** 2) - h / 2}px`; s.opacity = 1 - smooth((t - go - 0.16) / 0.14); $('#typed').style.opacity = 1 - smooth((t - go) / 0.1); $('#send').style.opacity = 1 - smooth((t - go) / 0.12); $('#send').style.scale = 1 - 0.18 * press(t, go - 0.08); }

    plan.forEach((el, i) => show(el, t, PM + 0.05 + i * 0.13));
    const ok = at(39.2); { const yes = t >= ok, b = $('#approve'); b.textContent = tx(yes ? 'Approved' : 'Approve'); b.style.background = yes ? '#4be38c' : '#fff'; b.style.scale = 1 - 0.08 * press(t, ok); }
    rects.forEach((el, i) => { const k = smooth((t - DESIGN + 0.05 - i * 0.034) / 0.32); el.style.strokeDashoffset = 1 - k; el.style.strokeOpacity = k > 0 ? 1 : 0; el.style.fillOpacity = 0.3 * smooth((t - DESIGN - 0.75 - i * 0.02) / 0.25); });
    let left = Math.round(clamp((t - DEV + 0.05) / 1.25) * CODE.join('').length);
    devLines.forEach((el, i) => { const n = Math.min(left, CODE[i].length); left -= n; el.lastElementChild.innerHTML = paint(CODE[i].slice(0, n)); });

    const bug = at(48.8), fix = at(50.2), found = t >= bug, fixed = smooth((t - fix) / 0.3), scan = clamp((t - REVIEW - 0.02) / 0.55) * 3;
    reviewLines.forEach((el, i) => { el.style.top = `${lerp(66, 30, fixed) + (i + (i > 0 ? 2 * fixed : 0)) * lerp(78, 65, fixed)}px`; const b = el.firstElementChild.style; b.background = found && i === 3 ? '#8d2130' : '#b277ff'; b.opacity = found ? (i === 3 ? 1 - fixed : 0) : 0.32 * Math.max(0, 1 - Math.abs(scan - i)); });
    fixLines.forEach((el, i) => { el.style.top = `${30 + (i + 1) * 65}px`; el.style.opacity = smooth((t - fix - 0.15) / 0.2); el.firstElementChild.style.background = 'rgba(75,227,140,.25)'; });
    { const n = $('#note'), good = t >= fix + 0.15; n.style.scale = Math.max(0, pop(t, bug, 0.35)) + 0.06 * press(t, fix + 0.15); n.textContent = tx(good ? 'Fixed before you see it' : "Bug: a stage that doesn't exist"); n.style.background = good ? '#157f3d' : '#b3263a'; }
    checks.forEach((el, i) => { show(el, t, QA + 0.05 + i * BEAT * 0.75); el.firstElementChild.style.scale = Math.max(0, pop(t, QA + 0.12 + i * BEAT * 0.75, 0.35)); });

    // The real board. The task goes from hand to hand and ends with the person.
    { const hops = [57.6, 58.9, 60.2].map(at), pos = hops.reduce((s, h) => s + smooth((t - h + 0.16) / 0.36), 0), n = Math.min(3, Math.round(pos)), zoom = lerp(lerp(1.05, 1.62, smooth((t - BOARD + 0.05) / 0.6)), 2.9, smooth((t - at(61) + 0.1) / 0.55));
      const fx = lerp(lerp(760, 955, smooth((t - BOARD) / 0.6)), 1240, smooth((t - at(61) + 0.1) / 0.55)), fy = lerp(lerp(405, 300, smooth((t - BOARD) / 0.6)), 196, smooth((t - at(61) + 0.1) / 0.55)); look($('#p-board .lens'), zoom, fx, fy);
      const a = Math.floor(pos), b = Math.min(3, a + 1), k = pos - a, x = lerp(BOARD_CARDS[a][0], BOARD_CARDS[b][0], k) * S, lift = Math.sin(Math.PI * k);
      boards.forEach((el, i) => { el.style.visibility = i === n ? 'visible' : 'hidden'; });
      moves.forEach((el, i) => { el.style.visibility = i === n ? 'visible' : 'hidden'; el.style.left = `${x}px`; el.style.top = `${(BOARD_CARDS[0][1] + lift * 52) * S}px`; el.style.rotate = `${lift * 7}deg`; el.style.scale = 1 + lift * 0.12 - (i === 3 ? 0.03 * press(t, at(62.9)) : 0); el.style.zIndex = 2; }); }

    // The real app. A deal is dragged, then the reports open.
    const grab = at(66), drop = at(68), menu = at(70), drag = smooth((t - grab - 0.1) / (drop - grab - 0.12)), held = t >= grab && t < drop + 0.1, C = 1520 / 1040, zoom = 1 + 0.42 * between(t, at(64.6), at(69), 0.5), PX = 900, PY = 270;
    $('#p-crm .lens').style.transform = `translate(${-(zoom - 1) * PX}px, ${-(zoom - 1) * PY}px) scale(${zoom})`;
    $('#before').style.visibility = t < grab ? 'visible' : 'hidden'; $('#empty').style.visibility = held ? 'visible' : 'hidden'; $('#after').style.visibility = !held && t >= grab && t < menu + 0.08 ? 'visible' : 'hidden'; $('#reports').style.visibility = t >= menu + 0.08 ? 'visible' : 'hidden';
    { const d = $('#deal').style; d.visibility = held ? 'visible' : 'hidden'; d.width = `${196 * C}px`; d.left = `${lerp(204, 408, drag) * C}px`; d.top = `${(127 + Math.sin(Math.PI * drag) * 26) * C}px`; d.rotate = `${5 * Math.sin(Math.PI * drag)}deg`; }

    // Their week: every routine flips into its day.
    look(week, lerp(1.0, 1.2, smooth((t - WEEK - 0.1) / 0.9)), lerp(720, 853, smooth((t - WEEK - 0.1) / 0.9)), lerp(384, 418, smooth((t - WEEK - 0.1) / 0.9)));
    routines.forEach(({ el, x, y }) => { const w = WEEK + 0.02 + (x - 311) / 948 * 0.75 + (y - 240) / 400 * 0.3, k = pop(t, w, 0.45), wave = Math.max(0, Math.sin((t - WEEK - 1.5) * 5 - (x - 311) / 190)) * smooth((t - WEEK - 1.5) / 0.3); el.style.opacity = clamp(k * 2); el.style.transform = `perspective(700px) translateY(${lerp(-60, 0, clamp(k)) - wave * 7}px) rotateY(${lerp(150, 0, clamp(k))}deg) scale(${lerp(0.7, 1, k)})`; });

    // The hand: sends the reply, approves the plan, opens the pull request, uses the app.
    { const steps = [[YES + 0.3, sent, 1330, 742, at(31.2)], [PM + 0.35, ok, 1400, 830, at(40.2)], [at(61.4), at(62.9), 1050, 800, at(63.7)]], s = steps.find(([from, , , , to]) => t >= from && t <= to + 0.2), hand = $('#cursor').style; let hx = 1700, hy = 1040, seen = 0;
      if (s) { const [from, hit, x, y, to] = s, k = ease(t, from, hit - from - 0.05); hx = lerp(1780, x, k); hy = lerp(1060, y, k); seen = between(t, from, to, 0.14); }
      else if (t > at(64.6)) { const to = smooth((t - at(64.8)) / 0.5), m = smooth((t - at(68.6)) / 0.6), px = lerp(lerp(lerp(760, 322, to), 526, drag), 60, m) * C, py = lerp(lerp(500, 188, to) + Math.sin(Math.PI * drag) * 26, 217, m) * C; hx = 200 + px * zoom - (zoom - 1) * PX; hy = 226 + py * zoom - (zoom - 1) * PY; seen = between(t, at(64.7), at(71.5), 0.15); }
      hand.opacity = seen; hand.left = `${hx}px`; hand.top = `${hy}px`; hand.scale = 1 - 0.16 * Math.max(...[sent, ok, at(62.9), grab, menu].map((w) => press(t, w))); }

    // Everyone, the mark, and where to find it.
    cast.forEach((el, i) => { const inn = pop(t, MARK + 0.02 + i * 0.05, 0.5); el.style.left = `${castX(i)}px`; el.style.top = `${FLOOR + 4 + lerp(140, 0, clamp(inn)) - Math.max(0, Math.sin(t * Math.PI / BEAT / 2 - i * 0.7)) * 9}px`; el.style.opacity = clamp(inn); el.style.transform = `scale(${Math.max(0, inn)}) rotateY(${lerp(360, 0, ease(t, MARK + 0.02 + i * 0.05, 0.8))}deg)`; });
    show($('#name'), t, at(85.5)); show($('#free'), t, at(86.2)); show($('#link'), t, at(86.8));
  },
};
