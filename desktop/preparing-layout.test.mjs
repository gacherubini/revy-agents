// The "preparing" screen (pages/preparing.html) in Chrome: the bar and the steps follow the app's notices, to the end or to an error.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { findChrome } from "../ops/files/files.mjs";

const CHROME = findChrome(), PAGE = join(dirname(fileURLToPath(import.meta.url)), "pages", "preparing.html"), opt = { skip: !CHROME, timeout: 60_000 };
let browser;
after(() => browser?.close());

async function open(t, { still = false } = {}) {
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const p = await browser.newPage({ reducedMotion: still ? "reduce" : "no-preference" }), errors = [];
  t.after(() => p.close());
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await p.addInitScript(() => { window.asked = []; window.revy = { aoProgresso: (fn) => { window.notice = fn; }, escolherModo: (m) => window.asked.push(m), tentarDeNovo: () => window.asked.push("again") }; });
  await p.goto(`${pathToFileURL(PAGE).href}?idioma=en`);
  return { p, errors, notice: (n) => p.evaluate((x) => window.notice(x), n), steps: () => p.locator("#etapas li").evaluateAll((l) => l.map((e) => e.className)) };
}

test("the steps and the bar follow the notices, and 100% comes only at the end", opt, async (t) => {
  for (const still of [false, true]) {
    const { p, errors, notice, steps } = await open(t, { still }), bar = p.getByRole("progressbar");
    await notice({ passo: "claude", texto: "Também só na primeira vez", fracao: 0.5, teto: 0.6 });
    assert.deepEqual(await steps(), ["feito", "feito", "agora", "falta", "falta"]);
    assert.equal(await p.locator("li.agora .detalhe").innerText(), "First time only, too");
    assert.equal(await p.locator("#anuncio").innerText(), "Downloading the task engine");
    await p.waitForFunction(() => Number(document.getElementById("numero").textContent) > 20);
    assert.match(await bar.getAttribute("aria-valuetext"), /^\d+%, Downloading the task engine$/);
    await notice({ passo: "pronto", texto: "Pronto" });
    await p.waitForFunction(() => document.getElementById("numero").textContent === "100");
    assert.deepEqual([await p.locator("h1").innerText(), await p.locator("#anuncio").innerText()], ["Ready", "Ready. Opening the dashboard."]);
    assert.deepEqual(errors, []);
  }
});

test("an error stops on its step and offers to try again, and to go back when the app says so", opt, async (t) => {
  for (const voltar of [false, true]) {
    const { p, errors, notice, steps } = await open(t);
    await notice({ passo: "banco", texto: "Abrindo seus dados" });
    await notice({ erro: "o navegador não foi baixado", voltar });
    assert.equal((await steps())[3], "erro");
    assert.equal(await p.getByRole("alert").innerText(), "the browser wasn't downloaded");
    assert.equal(await p.locator("#voltar").isVisible(), voltar);
    await p.getByRole("button", { name: "Try again" }).click();
    assert.deepEqual(await p.evaluate(() => window.asked), [voltar ? "local" : "again"]);
    assert.deepEqual(errors, []);
  }
});
