// "Prepare the Developer" (pages/developer.html), in Chrome: one step at a time, what is ready ticked, the download inside the screen, and an ending that says so.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { findChrome } from "../ops/files/files.mjs";

const CHROME = findChrome(), PAGE = join(dirname(fileURLToPath(import.meta.url)), "pages", "developer.html"), opt = { skip: !CHROME, timeout: 60_000 };
let browser;
after(() => browser?.close());

// `state`: what the app says of this computer. Each action waits for `finish(result)`.
async function open(t, state, { language = "pt", width = 1280, height = 820 } = {}) {
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const p = await browser.newPage({ viewport: { width, height } }), errors = [];
  t.after(() => p.close());
  p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await p.addInitScript((s) => {
    const wait = (name) => () => new Promise((ok) => { window.asked.push(name); window.finish = (r, change) => { Object.assign(window.state, change); ok(r); }; });
    Object.assign(window, { state: s, asked: [] });
    window.revy = { devEstado: async () => structuredClone(window.state), devGithub: wait("github"), devClaude: wait("claude"), devNavegador: wait("browser"), abrirPainel: () => { window.asked.push("open"); }, abrirLink: (u) => { window.asked.push(u); },
      aoCodigoDoGithub: (fn) => { window.code = fn; }, aoAndamentoDoNavegador: (fn) => { window.line = fn; } };
  }, { acesso: true, server: true, github: { logado: false, conta: null }, claude: false, navegador: false, ...state });
  await p.goto(`${pathToFileURL(PAGE).href}?idioma=${language}`);
  await p.waitForFunction(() => document.getElementById("tela").dataset.estado !== undefined);
  return { p, errors, title: () => p.locator("h1").innerText(), sub: () => p.locator("#sub").innerText(), asked: () => p.evaluate(() => window.asked),
    steps: () => p.locator("#passos > li:visible").evaluateAll((l) => l.map((e) => `${e.dataset.passo}:${e.className}`)), opened: () => p.locator(".passo:visible").count(),
    wide: () => p.evaluate(() => document.documentElement.scrollWidth > innerWidth) };
}
const GITHUB = { logado: true, conta: "ana-souza" };

test("from nothing to all set: one step open at a time, each one that ends opens the next", opt, async (t) => {
  const s = await open(t), { p } = s;
  assert.deepEqual(await s.steps(), ["github:agora", "claude:falta", "browser:falta"]); assert.equal(await s.sub(), "Faltam 3 passos."); assert.equal(await s.opened(), 1);
  await p.getByRole("button", { name: "Entrar no GitHub" }).click(); await p.evaluate(() => window.code("AB12-CD34"));
  assert.equal(await p.locator("#codigo").innerText(), "AB12-CD34");
  await p.getByRole("button", { name: "Copiar e abrir o GitHub" }).click();
  await p.evaluate((g) => window.finish({ ok: true }, { github: g }), GITHUB);
  await p.getByRole("button", { name: "Entrar no Claude" }).click(); assert.deepEqual(await s.steps(), ["github:feito", "claude:agora", "browser:falta"]);
  assert.equal(await p.locator('[data-passo="github"] .detalhe').innerText(), "ana-souza");
  await p.evaluate(() => window.finish({ ok: true }, { claude: true }));
  await p.getByRole("button", { name: "Baixar o navegador" }).click(); assert.equal(await s.sub(), "Falta 1 passo.");
  await p.evaluate(() => window.finish({ ok: true }, { navegador: true }));
  await p.getByRole("button", { name: "Começar a usar" }).waitFor();
  assert.equal(await s.title(), "Tudo pronto"); assert.equal(await s.opened(), 0); assert.deepEqual(await s.steps(), ["github:feito", "claude:feito", "browser:feito"]);
  assert.ok(await p.locator("#abrir").evaluate((e) => e === document.activeElement), "the keyboard goes to what comes next");
  await p.keyboard.press("Enter");
  assert.deepEqual(await s.asked(), ["github", "https://github.com/login/device", "claude", "browser", "open"]); assert.deepEqual(s.errors, []);
});

test("the download shows a bar that fits, never the terminal's; an error leaves the button to try again", opt, async (t) => {
  for (const [width, height] of [[1280, 820], [380, 500]]) {
    const s = await open(t, { github: GITHUB, claude: true }, { language: "en", width, height }), { p } = s;
    assert.deepEqual(await s.steps(), ["github:feito", "claude:feito", "browser:agora"]);
    await p.getByRole("button", { name: "Download the browser" }).click();
    await p.evaluate(() => { for (const l of ["Downloading Chrome for Testing 155 from https://x", `|${"■".repeat(80)}|  80% of 98.4 MiB`]) window.line(l); });
    assert.equal(await p.locator('[data-passo="browser"] .msg').innerText(), "Downloading part 1: 80% of 98 MB");
    assert.equal(await p.getByRole("progressbar").getAttribute("aria-valuenow"), "80"); assert.equal(await s.wide(), false); assert.equal(await p.locator('[data-passo="browser"] .fazer').isVisible(), false); assert.doesNotMatch(await p.locator("main").innerText(), /■|[ãçé]/);
    await p.evaluate(() => window.finish({ ok: false, erro: "Não deu para baixar: o navegador não foi baixado" }));
    assert.equal(await p.locator(".msg.erro").innerText(), "Couldn't download: the browser wasn't downloaded");
    assert.ok(await p.getByRole("button", { name: "Download the browser" }).isEnabled()); assert.deepEqual(s.errors, []);
  }
});

test("ready from the start says so; another account can be used, and going back changes nothing", opt, async (t) => {
  const s = await open(t, { github: GITHUB, claude: true, navegador: true }), { p } = s;
  assert.equal(await s.title(), "Tudo pronto"); assert.match(await s.sub(), /neste computador/);
  assert.equal(await p.evaluate(() => getComputedStyle(document.body, "::before").content), "none", "no art beside it");
  await p.getByRole("button", { name: "Trocar a conta do GitHub" }).click();
  assert.deepEqual((await s.steps())[0], "github:agora"); await p.getByRole("button", { name: "Voltar" }).click();
  await p.getByRole("button", { name: "Começar a usar" }).waitFor(); assert.deepEqual(await s.asked(), []);
});

test("a local Revy: Full access comes first, and Claude is not asked here", opt, async (t) => {
  const s = await open(t, { acesso: false, server: false, github: GITHUB, navegador: true });
  assert.deepEqual(await s.steps(), ["access:agora", "github:feito", "browser:feito"]);
  await s.p.evaluate(() => { window.state.acesso = true; dispatchEvent(new Event("focus")); });
  await s.p.getByRole("button", { name: "Começar a usar" }).waitFor(); assert.doesNotMatch(await s.sub(), /neste computador/);
});
