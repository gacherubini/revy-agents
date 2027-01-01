// The bar and the steps of a wait (preparing.html, restore.html), painted frame by frame. The calculation is in progress.js.
(function (raiz) {
  "use strict";
  const { criarProgresso, suavizar, porcento, textoDaFalta } = raiz.RevyProgresso;
  const clock = () => performance.now() / 1000;
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  // `box`: what holds the bar, the steps (li[data-passo], if any) and the role="status" line. `steps`: as in progress.js, the preparing ones
  // without it. `onPaint(snapshot)`: each time it paints. Returns { receive(notice), stop() }.
  raiz.RevyMedidor = function criarMedidor(box, { steps, onPaint = () => {} } = {}) {
    const count = criarProgresso({ passos: steps, inicio: clock() });
    const [bar, number, left, status] = [".trilho", ".porcento > span", ".resta", '[role="status"]'].map((s) => box.querySelector(s));
    const items = [...box.querySelectorAll("[data-passo]")];
    const nameOf = (id) => items.find((li) => li.dataset.passo === id)?.querySelector(".nome").textContent ?? "";
    let shown = 0, frame = clock(), said = null, percentShown = -1, leftAt = -Infinity, over = false;

    function paint() {
      const t = clock(), snapshot = count.andar(t), dt = t - frame;
      frame = t;
      shown = still.matches ? Math.max(shown, snapshot.valor) : suavizar(shown, snapshot.valor, dt, { tau: snapshot.fim ? 0.1 : 0.18 });

      bar.style.setProperty("--v", shown.toFixed(4));
      const percent = porcento(shown, snapshot.fim);
      if (percent !== percentShown) {
        percentShown = percent;
        number.textContent = String(percent);
        bar.setAttribute("aria-valuenow", String(percent));
        const name = nameOf(snapshot.atual);
        bar.setAttribute("aria-valuetext", `${percent}%${name && `, ${name}`}`);
      }

      for (const li of items) {
        const step = snapshot.passos.find((x) => x.id === li.dataset.passo);
        if (!step) continue;
        const current = step.estado === "agora" || step.estado === "erro";
        if (li.className !== step.estado) li.className = step.estado;
        if (current) li.setAttribute("aria-current", "step");
        else li.removeAttribute("aria-current");
        const detail = li.querySelector(".detalhe"), text = current ? RevyTextos.traduzir(step.texto) : "";
        if (detail && detail.textContent !== text) detail.textContent = text;
      }

      // The screen reader hears the step change, not each number.
      const say = nameOf(snapshot.atual);
      if (say !== said && !snapshot.erro && !snapshot.fim) status.textContent = said = say;

      // Time left changes at most every 3 s, so it does not jump around.
      if (t - leftAt >= 3 || snapshot.faltaS === null) {
        const text = RevyTextos.traduzir(textoDaFalta(snapshot.faltaS));
        if (left.textContent !== text) { left.textContent = text; leftAt = t; }
      }

      onPaint(snapshot);
      return !snapshot.erro && !(snapshot.fim && shown >= 1); // false: nothing else changes
    }

    // With reduced motion the bar does not slide: changes when news arrives and once per second.
    const follow = () => { if (!over && paint() && !still.matches) requestAnimationFrame(follow); };
    const onStill = () => { if (!still.matches) requestAnimationFrame(follow); };
    follow();
    const everySecond = setInterval(() => { if (still.matches) paint(); }, 1000);
    still.addEventListener("change", onStill);
    return {
      receive(notice) { if (!over) { count.receber(notice, clock()); paint(); } },
      stop() { over = true; clearInterval(everySecond); still.removeEventListener("change", onStill); },
    };
  };
})(globalThis);
