// The drawing behind the first screen: threads of light leave each agent, gather and draw the brand's "r".
// The proportions are the logo's (favicon.svg): a stem, a quarter turn of radius 190, a stroke 120 wide and a dot.
const RAIO = 190, MEIO = 60, PONTO = 70, ALTURA = 520, LARGURA = 510;
const POR_AGENTE = 34, RAIZ = 26, HASTE = 10, ARCO = 26, PASSOS = RAIZ + HASTE + ARCO;
const calmo = matchMedia("(prefers-reduced-motion: reduce)").matches;
const suave = (x) => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };
// Fixed seed: the drawing is the same on every visit.
function sorteio(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const pontos = () => ({ x: new Float32Array(PASSOS + 1), y: new Float32Array(PASSOS + 1), nx: new Float32Array(PASSOS + 1), ny: new Float32Array(PASSOS + 1) });

/** Draws on `tela` (sharp threads) and `brilhos` (small copies that CSS blurs into the glow).
 *  `botoes` are the agents' buttons: the threads start from them, in their --luz. Returns the function that lights one agent. */
export function fios({ palco, tela, brilhos, botoes, janela, acoes }) {
  const c = tela.getContext("2d"), bs = brilhos.map((x) => x.getContext("2d"));
  if (!c) return () => {};
  const sorte = sorteio(7), n = botoes.length;
  const cores = botoes.map((x) => getComputedStyle(x).getPropertyValue("--luz").trim());
  const linhas = botoes.flatMap((_, a) => Array.from({ length: POR_AGENTE }, () => {
    // Neighbours mix at the edges, so the stem reads as one ribbon and not as six stripes.
    const lugar = (a + .5 + (sorte() + sorte() - 1) * 1.05) / n * 2 - 1;
    return { a, d: Math.max(-1, Math.min(1, lugar)) * MEIO, saida: (sorte() - .5) * 2, fase: sorte() * 6.283, onda: 1.5 + sorte() * 5, freq: .06 + sorte() * .1, forca: .25 + sorte() ** 2 * .75, atraso: sorte() * .22, pulso: sorte(), passo: .05 + sorte() * .07, ...pontos() };
  }));
  // Loose threads cross the whole sky, and the stars between them come from the brand's constellation.
  const soltos = Array.from({ length: 46 }, (_, i) => ({ a: i % n, de: sorte(), ate: sorte(), sobe: sorte(), fase: sorte() * 6.283, onda: 6 + sorte() * 16, freq: .03 + sorte() * .04, forca: .1 + sorte() ** 2 * .3, atraso: sorte() * .2, pulso: sorte(), passo: .02 + sorte() * .03, ...pontos() }));
  const estrelas = Array.from({ length: 72 }, () => ({ u: sorte(), v: sorte(), r: .5 + sorte() ** 3 * 1.3, fase: sorte() * 6.283, a: Math.floor(sorte() * n) }));
  // The dot is a ball of the same threads.
  const novelo = Array.from({ length: 54 }, (_, i) => ({ a: i % n, giro: sorte() * Math.PI, abre: sorte() * Math.PI, vai: (sorte() - .5) * .3, forca: .3 + sorte() * .7 }));
  const luz = new Float32Array(n).fill(.8);
  let W = 0, H = 0, k = 1, aceso = 0, inicio = 0, antes = 0, visivel = true, quadro = 0;

  let segue = 0; // until when the roots follow the cast, whose sizes animate when the open agent changes
  function medir() {
    const p = palco.getBoundingClientRect(), j = janela.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    W = p.width; H = j.top - p.top + 2;
    tela.width = Math.round(W * dpr); tela.height = Math.round(H * dpr); tela.style.height = `${H}px`;
    brilhos.forEach((x, i) => { x.width = Math.round(W / (i ? 5 : 16)); x.height = Math.round(H / (i ? 5 : 16)); x.style.height = `${H}px`; });
    c.setTransform(dpr, 0, 0, dpr, 0, 0); tracar();
  }
  let ponto = { x: 0, y: 0, r: 0 };
  function tracar() {
    const p = palco.getBoundingClientRect();
    // On a phone the mark stands in the gap below the buttons; on a wide screen, beside the title.
    const estreito = W < 761, teto = estreito ? acoes.getBoundingClientRect().bottom - p.top + 26 : 104;
    k = Math.min((H - teto) / (ALTURA + MEIO), (estreito ? W * .8 : Math.min(W, 1240) * .42) / LARGURA);
    const direita = estreito ? (W + LARGURA * k) / 2 : Math.min(W - 30, (W + 1240) / 2);
    const haste = direita - (LARGURA - MEIO) * k, topo = H - ALTURA * k, centro = topo + RAIO * k, encontro = Math.min(H - 190 * k, H - 70);
    const raizes = botoes.map((x) => { const r = x.getBoundingClientRect(); return r.left + r.width / 2 - p.left; });
    for (const l of linhas) {
      const x0 = raizes[l.a] + l.saida * 26 * Math.max(k, .5), x1 = haste + l.d * k, alcance = H - encontro;
      for (let i = 0; i <= RAIZ; i++) {
        const t = i / RAIZ, u = 1 - t;
        l.x[i] = u * u * u * x0 + 3 * u * u * t * (x0 + (x1 - x0) * .12) + 3 * u * t * t * x1 + t * t * t * x1;
        l.y[i] = u * u * u * H + 3 * u * u * t * (H - alcance * (.62 + l.saida * .14)) + 3 * u * t * t * (H - alcance * .18) + t * t * t * encontro;
      }
      for (let i = 1; i <= HASTE; i++) { l.x[RAIZ + i] = x1; l.y[RAIZ + i] = encontro + (centro - encontro) * (i / HASTE); }
      // The stem's left side is the outer side of the turn. Each thread stops on the logo's round cap.
      const r = (RAIO - l.d) * k, ponta = Math.sqrt(Math.max(0, MEIO * MEIO - l.d * l.d)) * k, fim = Math.PI / 2 + ponta / r;
      for (let i = 1; i <= ARCO; i++) { const g = Math.min(fim * (i / ARCO), 9); const reto = Math.max(0, g - Math.PI / 2), q = g - reto; l.x[RAIZ + HASTE + i] = haste + RAIO * k - Math.cos(q) * r + reto * r; l.y[RAIZ + HASTE + i] = centro - Math.sin(q) * r; }
    }
    for (const l of soltos) {
      // From an agent, along the stem for a while, then away to the edges of the sky.
      const x0 = raizes[l.a], x1 = haste + (l.de - .5) * MEIO * 2 * k, lado = l.sobe >= .6, x3 = lado ? (l.ate < .5 ? -40 : W + 40) : W * (l.ate * 1.3 - .15), y3 = lado ? H * (l.sobe - .6) * 1.6 : -30;
      for (let i = 0; i <= PASSOS; i++) { const t = i / PASSOS, u = 1 - t; l.x[i] = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * (x1 + (x3 - x1) * .3) + t * t * t * x3; l.y[i] = u * u * u * H + 3 * u * u * t * (H * .8) + 3 * u * t * t * (H * .1 + y3 * .5) + t * t * t * y3; }
    }
    for (const l of [...linhas, ...soltos]) for (let i = 0; i <= PASSOS; i++) { const i0 = Math.max(0, i - 1), i1 = Math.min(PASSOS, i + 1), dx = l.x[i1] - l.x[i0], dy = l.y[i1] - l.y[i0], m = Math.hypot(dx, dy) || 1; l.nx[i] = -dy / m; l.ny[i] = dx / m; }
    ponto = { x: haste + (440 - 60) * k, y: topo, r: PONTO * k };
  }

  // The threads sway sideways, never along themselves.
  const oscila = (l, i, t) => Math.sin(i * l.freq * 2 + l.fase + t * .5) * l.onda * k * Math.min(1, i / 8);
  const px = (l, i, t) => l.x[i] + l.nx[i] * oscila(l, i, t), py = (l, i, t) => l.y[i] + l.ny[i] * oscila(l, i, t);
  function traco(l, de, ate, t) { c.beginPath(); c.moveTo(px(l, de, t), py(l, de, t)); for (let i = de + 1; i <= ate; i++) c.lineTo(px(l, i, t), py(l, i, t)); c.stroke(); }

  function pintar(t, abre) {
    c.clearRect(0, 0, W, H); c.globalCompositeOperation = "lighter"; c.lineCap = c.lineJoin = "round";
    const { x, y, r } = ponto, acende = suave((abre - .82) / .18);
    for (const e of estrelas) { c.globalAlpha = (.28 + .22 * Math.sin(t * .8 + e.fase)) * Math.min(1, abre * 2); c.fillStyle = "#fff"; c.beginPath(); c.arc(e.u * W, e.v * H * .92, e.r, 0, 7); c.fill(); }
    for (const l of soltos) {
      const ate = Math.round(PASSOS * suave((abre - l.atraso) / .8)); if (ate < 1) continue;
      c.strokeStyle = cores[l.a]; c.globalAlpha = l.forca * luz[l.a]; c.lineWidth = .8; traco(l, 0, ate, t);
      if (abre < 1 || l.pulso > .4) continue;
      const i = Math.floor(((t * l.passo + l.pulso * 9) % 1) * PASSOS); c.globalAlpha = .7 * luz[l.a]; c.lineWidth = 1.4; traco(l, Math.max(0, i - 3), i, t);
    }
    for (const l of linhas) {
      const ate = Math.round(PASSOS * suave((abre / .86 - l.atraso) / (1 - .22)));
      if (ate < 1) continue;
      c.strokeStyle = cores[l.a]; c.globalAlpha = l.forca * luz[l.a] * .62; c.lineWidth = .7 + l.forca * .5; traco(l, 0, ate, t);
      // Work going up: a short bright stretch runs along the thread and jumps to the dot.
      if (abre < 1 || l.pulso > .5) continue;
      const v = ((t * l.passo + l.pulso * 9) % 1) * 1.16, i = Math.floor(v * PASSOS);
      if (i < PASSOS) { c.globalAlpha = Math.min(1, luz[l.a]); c.lineWidth = 1.7; traco(l, Math.max(0, i - 3), i, t); }
      else { const q = (v - 1) / .16, xf = l.x[PASSOS], yf = l.y[PASSOS]; c.globalAlpha = luz[l.a]; c.fillStyle = cores[l.a]; c.beginPath(); c.arc(xf + (x - r * .8 - xf) * q, yf + (y - yf) * q, 1.4, 0, 7); c.fill(); }
    }
    for (const f of novelo) {
      c.strokeStyle = cores[f.a]; c.globalAlpha = f.forca * luz[f.a] * .8 * acende; c.lineWidth = 1;
      c.beginPath(); c.ellipse(x, y, r * (.85 + .15 * acende), r * Math.abs(Math.sin(f.abre + t * f.vai)), f.giro + t * .05, 0, 6.2832); c.stroke();
    }
    c.globalAlpha = 1; c.globalCompositeOperation = "source-over";
    bs.forEach((b, i) => { const { width, height } = brilhos[i]; b.clearRect(0, 0, width, height); b.drawImage(tela, 0, 0, width, height); });
  }

  function rodar(agora) {
    quadro = 0; if (!visivel || document.hidden) return;
    quadro = requestAnimationFrame(rodar);
    if (agora - antes < 30) return; // about 30 frames a second is enough for slow threads
    antes = agora; inicio ||= agora;
    if (agora < segue) tracar();
    for (let a = 0; a < n; a++) luz[a] += ((a === aceso ? 1.5 : .62) - luz[a]) * .09;
    pintar((agora - inicio) / 1000, Math.min(1, (agora - inicio) / 2400));
  }
  const parada = () => { for (let a = 0; a < n; a++) luz[a] = a === aceso ? 1.5 : .62; pintar(0, 1); };
  const seguir = () => { if (calmo) parada(); else if (!quadro) quadro = requestAnimationFrame(rodar); };

  medir(); seguir();
  new ResizeObserver(() => { medir(); if (calmo) parada(); else pintar(inicio ? (antes - inicio) / 1000 : 0, inicio ? Math.min(1, (antes - inicio) / 2400) : 0); }).observe(palco);
  new IntersectionObserver((e) => { visivel = e.at(-1).isIntersecting; if (visivel) seguir(); }).observe(tela);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) seguir(); });
  return (a) => { if (a === aceso) return; aceso = a; segue = performance.now() + 500; if (calmo) requestAnimationFrame(() => { tracar(); parada(); }); };
}
