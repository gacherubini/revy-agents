// "Restore a backup" (pages/restore.html) and its entry on the first screen, in Chrome, with the app's bridge as a stand-in: from the file and
// the key to the end, with the refusals, the yes, the two languages, and without a mouse.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { findChrome } from "../ops/files/files.mjs";

const CHROME = findChrome(), PAGES = join(dirname(fileURLToPath(import.meta.url)), "pages"), opt = { skip: !CHROME, timeout: 60_000 };
const KEY = `${"a".repeat(43)}=`, FILE = "openclaw-2026-12-28.tgz.gbb";
// 02:31 in São Paulo, the time zone of the page below.
const SUMMARY = { madeAt: Date.parse("2026-12-28T05:31:00Z"), bytes: 1_760_000_000, owner: "Marina Duarte", hadFullAccess: false, existing: null };
const INSTALL = { kind: "install", owner: "Beto Lima", folder: "/Users/marina/Revy" };
const STATE = "/Users/marina/.openclaw", DATABASE = "/Users/marina/Library/Application Support/Revy/banco/pg";
const DONE = { ok: true, workspace: "/Users/marina/Revy", owner: "Marina Duarte", keptCopy: null, setAside: [], backupFolder: null };
const PORTUGUESE = /[ãõçáéíóúâêô]/i;
let browser;
after(() => browser?.close());

// Each call of the page goes to `asked`, and waits for `answer(name, value)` unless `ready` has its answer.
async function open(t, { page = "restore", language = "pt", width = 1280, height = 800, resume = null } = {}) {
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: "America/Sao_Paulo" }), p = await context.newPage(), errors = [];
  t.after(() => context.close());
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await p.addInitScript(({ file, resume }) => {
    const waiting = {};
    Object.assign(window, { asked: [], ready: { chooseFile: { name: file, bytes: 5 }, cancel: undefined }, answer: (name, value) => waiting[name](value) });
    const ask = (name) => (...args) => {
      window.asked.push([name, ...args]);
      return name in window.ready ? Promise.resolve(window.ready[name]) : new Promise((ok) => { waiting[name] = ok; });
    };
    const restore = Object.fromEntries(["start", "chooseFile", "open", "confirm", "cancel", "undo", "openApp"].map((name) => [name, ask(name)]));
    window.revy = {
      aoProgresso: (fn) => { window.progress = fn; }, trocarIdioma: async () => true, escolherModo: ask("mode"), voltar: ask("leave"),
      pastaPadrao: async () => "/Users/marina/Revy", escolherPasta: ask("folder"), restore: { ...restore, resume: async () => resume },
    };
  }, { file: FILE, resume });
  await p.goto(`${pathToFileURL(join(PAGES, `${page}.html`)).href}?idioma=${language}`);
  if (page === "restore") await p.locator("h1:visible").waitFor();
  const on = (step) => p.locator(`section[data-step="${step}"]:visible`).waitFor();
  const s = {
    p, errors, on,
    title: () => p.locator("h1:visible").innerText(),
    text: () => p.locator("main").innerText(),
    visible: (selector) => p.locator(selector).isVisible(),
    asked: () => p.evaluate(() => window.asked.splice(0)),
    answer: (name, value) => p.evaluate(([n, v]) => window.answer(n, v), [name, value]),
    button: (name) => p.getByRole("button", { name, exact: true }),
    focused: () => p.evaluate(() => document.activeElement.id || document.activeElement.tagName),
    steps: () => p.locator("#steps li:visible").evaluateAll((l) => l.map((e) => e.dataset.passo)),
    submitFile: () => p.locator("#file-form [type=submit]").click(),
    // To the summary, as `summary` says.
    async opened(summary) {
      await p.locator("#choose-file").click();
      await p.locator("#key").fill(KEY);
      await s.submitFile();
      await s.answer("open", { ok: true, summary: { ...SUMMARY, ...summary } });
      await on("summary");
      await s.asked();
    },
    // From the summary to the wait, with the yes when one is needed.
    async confirmed() {
      await p.locator("#summary-go").click();
      if (await s.visible("#yes")) { await p.locator("#yes").check(); await p.locator("#replace-go").click(); }
      await on("wait");
    },
    fits: () => p.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, cut: document.querySelector("main").getBoundingClientRect().top + scrollY < 0 })),
  };
  return s;
}

test("first screen: the entry is below the two choices, which stay the same, and nothing is cut in the smallest window", opt, async (t) => {
  for (const [language, name] of [["pt", /^Restaurar um backup/], ["en", /^Restore a backup/]]) {
    const s = await open(t, { page: "mode", language, width: 380, height: 500 }), { p } = s;
    assert.deepEqual(await p.locator("main button").evaluateAll((l) => l.map((b) => b.dataset.modo ?? b.id)), ["local", "remoto", "restore"]);
    await p.waitForFunction(() => document.activeElement?.dataset.modo === "local");
    assert.deepEqual(await s.fits(), { wide: false, cut: false });
    await p.getByRole("button", { name }).focus();
    await p.keyboard.press("Enter");
    assert.deepEqual(await s.asked(), [["start"]]);
    assert.deepEqual(s.errors, []);
  }
});

test("an empty computer, only with the keyboard: file, key, what comes back, and the end", opt, async (t) => {
  const s = await open(t), { p } = s, press = async (...keys) => { for (const key of keys) await p.keyboard.press(key); };
  assert.equal(await s.title(), "Restaurar um backup");
  assert.equal(await s.focused(), "H1");
  await press("Tab", "Tab", "Enter");
  await p.waitForFunction(() => document.activeElement.id === "key");
  assert.equal(await p.locator("#file").inputValue(), FILE);
  await p.keyboard.insertText(`  ${KEY} \n`);
  await press("Enter");
  assert.equal(await s.title(), "Abrindo o backup");
  assert.equal(await s.focused(), "wait-title");
  assert.deepEqual((await s.asked()).at(-1), ["open", KEY], "without the spaces around it");
  assert.equal(await p.getByRole("progressbar", { name: "Abrindo o backup" }).count(), 1);

  await s.answer("open", { ok: true, summary: SUMMARY });
  await s.on("summary");
  assert.deepEqual(await p.locator(".facts dd").allInnerTexts(), ["28 de dezembro de 2026, 02:31", "Backup de Marina Duarte", "1,8 GB", "Voltam os arquivos, as conversas e as chaves."]);
  assert.equal(await p.locator("#folder").inputValue(), "/Users/marina/Revy");
  assert.ok(await p.getByRole("radio", { name: /^Padrão/ }).isChecked());
  assert.match(await s.text(), /Desligue o Revy Agents do computador antigo/);
  await p.locator("#summary-go").focus();
  await press("Enter");
  assert.deepEqual(await s.asked(), [["confirm", { folder: "/Users/marina/Revy", fullAccess: false, replace: false }]]);
  assert.deepEqual(await s.steps(), ["check", "files", "chats", "place"]);
  assert.deepEqual([await s.visible("#cancel"), await s.visible(".idioma")], [false, false]);
  await p.evaluate(() => window.progress({ passo: "chats", texto: "Preparando as conversas", fracao: 0.3, teto: 0.9 }));
  assert.equal(await p.locator("#wait [role=status]").innerText(), "Preparando as conversas");

  await s.answer("confirm", DONE);
  await s.on("done");
  assert.equal(await s.title(), "Backup restaurado");
  assert.match(await s.text(), /está como em 28 de dezembro de 2026, às 02:31\./);
  assert.equal(await p.locator("#key").inputValue(), "", "the key doesn't stay on the page");
  await press("Tab", "Enter");
  assert.deepEqual(await s.asked(), [["openApp"]]);
  assert.deepEqual(s.errors, []);
});

test("fields: what is missing is said on the field, before opening; cancelling the system's window keeps what was there", opt, async (t) => {
  const says = {
    pt: [["Escolha o arquivo do backup.", "Cole a chave do backup."], "Essa chave tem 31 caracteres, e a do backup tem 44. Copie a chave inteira.", "Esconder"],
    en: [["Choose the backup file.", "Paste the backup key."], "That key has 31 characters, and the backup's has 44. Copy the whole key.", "Hide"],
  };
  for (const [language, [empty, short, hide]] of Object.entries(says)) {
    const s = await open(t, { language }), { p } = s, errors = () => p.locator(".erro-campo:visible").allInnerTexts();
    await s.submitFile();
    assert.deepEqual(await errors(), empty);
    assert.equal(await s.focused(), "choose-file");
    assert.equal(await p.locator("#key").getAttribute("aria-describedby"), "key-error");
    await p.locator("#choose-file").click();
    await p.locator("#key").fill(KEY.slice(0, 31));
    await s.submitFile();
    assert.deepEqual(await errors(), [short]);
    assert.equal(await s.focused(), "key");
    await p.evaluate(() => { window.ready.chooseFile = null; });
    await p.locator("#choose-file").click();
    assert.deepEqual([await p.locator("#file").inputValue(), await p.locator("#key").inputValue()], [FILE, KEY.slice(0, 31)]);
    await p.locator("#show-key").click();
    assert.deepEqual([await p.locator("#key").getAttribute("type"), await p.locator("#show-key").innerText()], ["text", hide]);
    await p.locator("#leave").click();
    assert.deepEqual((await s.asked()).filter(([name]) => name !== "chooseFile"), [["leave"]]);
    assert.deepEqual(s.errors, []);
  }
});

test("a backup that doesn't open says why, and the file and the key stay for another try", opt, async (t) => {
  const s = await open(t, { language: "en" }), { p } = s;
  await p.locator("#choose-file").click();
  await p.locator("#key").fill(KEY);
  for (const [answer, says] of [
    [{ code: "wrong-key-or-damaged" }, /The key isn't the one for this file, or the file is damaged/],
    [{ code: "not-a-backup" }, /This file isn't a Revy Agents backup/],
    [{ code: "incomplete" }, /This backup is incomplete/],
    [{ code: "server-without-docker" }, /from a server without Docker/],
    [{ code: "newer-version" }, /Update the app and try again/],
    [{ code: "no-space", missing: 3_310_000_000, disk: "Macintosh HD" }, /You need 3\.4 GB more on the disk Macintosh HD.*Nothing changed/],
    [{ code: "failed", text: "Não deu para abrir o backup. Tente de novo." }, /Couldn't open the backup\. Try again\./],
  ]) {
    await s.submitFile();
    await s.answer("open", { ok: false, ...answer });
    await s.on("file");
    assert.match(await p.locator('section[data-step="file"] .notice.error').innerText(), says);
    assert.doesNotMatch(await s.text(), PORTUGUESE);
    assert.equal(await s.focused(), answer.code === "wrong-key-or-damaged" ? "key" : "H1");
    assert.deepEqual([await p.locator("#file").inputValue(), await p.locator("#key").inputValue()], [FILE, KEY]);
  }
  // Cancelled: the answer that comes later is not for the screen.
  await s.submitFile();
  await p.locator("#cancel").click();
  assert.equal(await s.title(), "Restore a backup");
  assert.equal(await s.visible('section[data-step="file"] .notice.error'), false);
  await s.answer("open", { ok: true, summary: SUMMARY });
  assert.equal(await s.title(), "Restore a backup");
  assert.deepEqual((await s.asked()).at(-1), ["cancel"]);
  assert.deepEqual(s.errors, []);
});

test("summary: a Docker backup had full access and here the person chooses; the language changes dates and sizes too; going back deletes what was opened", opt, async (t) => {
  const s = await open(t), { p } = s;
  await s.opened({ hadFullAccess: true, bytes: 3_200_000, owner: null });
  assert.match(await s.text(), /No backup estava ligado o Acesso completo/);
  assert.ok(await p.getByRole("radio", { name: /^Padrão/ }).isChecked());
  await p.getByRole("radio", { name: /^Acesso completo/ }).check();
  await p.locator(".idioma label", { hasText: "English" }).click();
  const facts = (await p.locator(".facts dd").allInnerTexts()).map((x) => x.replace(/\s/g, " "));
  assert.deepEqual(facts, ["December 28, 2026, 2:31 AM", "Backup without its owner's name", "4 MB", "Files, chats and keys come back."]);
  assert.doesNotMatch(await s.text(), PORTUGUESE);
  assert.match(await s.text(), /If they use the same backup cloud/);

  await p.evaluate(() => { window.ready.folder = "/Volumes/HD/Revy"; });
  await p.locator("#choose-folder").click();
  await p.locator("#summary-go").click();
  assert.deepEqual((await s.asked()).at(-1), ["confirm", { folder: "/Volumes/HD/Revy", fullAccess: true, replace: false }]);
  for (const [code, says] of [["folder-in-use", /already has other things/], ["folder-of-another-install", /this app doesn't know/]]) {
    await s.answer("confirm", { ok: false, code, step: "check", folder: "/Volumes/HD/Revy" });
    await s.on("summary");
    assert.match(await p.locator("#folder-error").innerText(), says);
    assert.equal(await s.focused(), "choose-folder");
    assert.equal(await p.locator("#folder").getAttribute("aria-invalid"), "true");
    await p.locator("#summary-go").click();
  }
  await s.answer("confirm", { ok: false, code: "folder-in-use", step: "check" });
  await s.on("summary");
  await p.locator("#choose-folder").click();
  assert.equal(await s.visible("#folder-error"), false);
  await p.locator("#back-to-file").click();
  assert.equal(await s.title(), "Restore a backup");
  assert.deepEqual((await s.asked()).at(-1), ["cancel"]);
  assert.equal(await p.locator("#key").inputValue(), KEY);
  assert.deepEqual(s.errors, []);
});

test("an installation here: no folder to choose, and only the yes replaces it", opt, async (t) => {
  const says = {
    pt: ["Continuar", /Substituir o Revy Agents que já está aqui\?[^]*Revy Agents de Beto Lima\s+\/Users\/marina\/Revy/, "Substituir e restaurar", "Marque o sim para continuar."],
    en: ["Continue", /Replace the Revy Agents already here\?[^]*Beto Lima's Revy Agents\s+\/Users\/marina\/Revy/, "Replace and restore", "Check the yes to continue."],
  };
  for (const [language, [next, both, replace, missing]] of Object.entries(says)) {
    const s = await open(t, { language }), { p } = s;
    await s.opened({ existing: INSTALL });
    assert.equal(await s.visible("#folder"), false);
    await s.button(next).click();
    assert.match(await s.text(), both);
    assert.match(await p.locator("#copy-first").innerText(), /WhatsApp/);
    await s.button(replace).click();
    assert.equal(await p.locator("#yes-error").innerText(), missing);
    assert.equal(await s.focused(), "yes");
    assert.deepEqual(await s.asked(), []);
    await p.keyboard.press("Space");
    assert.equal(await s.visible("#yes-error"), false);
    await s.button(replace).click();
    assert.deepEqual((await s.asked()).map(([name, request]) => [name, request.replace]), [["confirm", true]]);
    assert.deepEqual(await s.steps(), ["check", "keep", "files", "chats", "place"]);
    if (language === "en") assert.doesNotMatch(await s.text(), PORTUGUESE);
    assert.deepEqual(s.errors, []);
  }
});

test("leftovers of an old one: the folder is still chosen, and the yes sets them aside; beside an installation, both are said", opt, async (t) => {
  for (const [existing, name, go] of [
    [{ kind: "leftovers", paths: [STATE, DATABASE] }, "Dados dos agentes e banco das conversas", "Pôr de lado e restaurar"],
    [{ kind: "leftovers", paths: [DATABASE] }, "Banco das conversas", "Pôr de lado e restaurar"],
    [{ ...INSTALL, paths: [STATE] }, "Dados dos agentes", "Substituir e restaurar"],
  ]) {
    const s = await open(t), { p } = s, install = existing.kind === "install";
    await s.opened({ existing });
    assert.equal(await s.visible("#folder"), !install);
    await p.locator("#summary-go").click();
    assert.equal(await p.locator("#aside").innerText(), name);
    assert.deepEqual(await p.locator("#aside-paths .path").allInnerTexts(), existing.paths);
    assert.equal(await s.visible("#goes-out-row"), install);
    assert.ok(await s.button(go).isVisible());
    assert.deepEqual(s.errors, []);
  }
});

test("a restore that stops says what happened and what is as before; trying again asks for the same", opt, async (t) => {
  const EMPTY = /Nada ficou pela metade/, SAME = /continua como antes/;
  for (const [existing, answer, pt, en, rest] of [
    [null, { code: "database-failed", step: "chats" }, /O banco de dados não ligou/, /The database didn't start/, EMPTY],
    [null, { code: "place-failed", step: "files", folder: "/x/Revy" }, /não conseguiu gravar junto da pasta \/x\/Revy/, /couldn't write beside the folder \/x\/Revy/, EMPTY],
    [INSTALL, { code: "place-failed", step: "place", folder: "/x/Revy" }, /está usando a pasta \/x\/Revy/, /is using the folder \/x\/Revy/, SAME],
    [INSTALL, { code: "copy-failed", step: "keep", reason: "folder", folder: "/x/Revy-backups" }, /gravar em \/x\/Revy-backups/, /write to \/x\/Revy-backups/, SAME],
    [INSTALL, { code: "copy-failed", step: "keep", reason: "database", folder: "/x/Revy-backups" }, /não deu para copiá-lo/, /couldn't be copied/, SAME],
    [INSTALL, { code: "copy-failed", step: "keep", reason: "files" }, /não pôde ser lido/, /couldn't be read/, SAME],
    [INSTALL, { code: "no-space", step: "chats", missing: 1_100_000_000, disk: "HD" }, /Faltam 1,1 GB no disco HD/, /need 1\.1 GB more on the disk HD/, SAME],
  ]) for (const language of ["pt", "en"]) {
    const s = await open(t, { language }), { p } = s;
    await s.opened({ existing });
    await s.confirmed();
    const asked = await s.asked();
    await s.answer("confirm", { ok: false, ...answer });
    await p.locator("#retry").waitFor();
    const text = await s.text();
    assert.equal(await s.title(), language === "pt" ? "A restauração parou" : "The restore stopped");
    assert.match(text, language === "pt" ? pt : en);
    if (language === "pt") assert.match(text, rest);
    else assert.doesNotMatch(text, PORTUGUESE);
    await p.locator("#retry").click();
    assert.deepEqual(await s.asked(), asked);
    assert.equal(await s.visible("#wait .notice"), false);
    await s.answer("confirm", { ok: false, ...answer });
    await p.locator("#back-from-error").click();
    await s.on("summary");
    assert.deepEqual(s.errors, []);
  }
});

test("no room, before anything starts, is said on the step the person was; something that changed meanwhile asks to open again", opt, async (t) => {
  for (const [existing, step] of [[null, "summary"], [INSTALL, "replace"]]) {
    const s = await open(t), { p } = s, notice = (of) => p.locator(`section[data-step="${of}"] .notice.error`).innerText();
    await s.opened({ existing });
    await s.confirmed();
    await s.answer("confirm", { ok: false, code: "no-space", step: "check", missing: 3_400_000_000, disk: "HD" });
    await s.on(step);
    assert.match(await notice(step), /Faltam 3,4 GB no disco HD[^]*Nada mudou/);
    await p.locator(`#${step}-go`).click();
    await s.answer("confirm", { ok: false, code: "needs-yes", step: "place" });
    await s.on("file");
    assert.match(await notice("file"), /Algo mudou neste computador/);
    assert.deepEqual((await s.asked()).at(-1), ["cancel"]);
    assert.deepEqual(s.errors, []);
  }
});

test("the end: with an exchange, another backup folder, both, or old data set aside", opt, async (t) => {
  const copy = "/Users/marina/Revy-backups/antes-de-restaurar-2027-01-01T115312/openclaw-2027-01-01.tgz.gbb", aside = `${STATE}-antes-de-restaurar-2027-01-01T115312`;
  const moved = { before: "/Volumes/HD Externo/Revy", now: "/Users/marina/Revy-backups" };
  for (const change of [{ keptCopy: copy }, { backupFolder: moved }, { keptCopy: copy, backupFolder: moved }, { setAside: [aside] }]) for (const language of ["pt", "en"]) {
    const s = await open(t, { language });
    await s.opened();
    await s.confirmed();
    await s.answer("confirm", { ...DONE, ...change });
    await s.on("done");
    const text = await s.text();
    assert.deepEqual([text.includes(copy), text.includes(moved.before), text.includes(aside)], [Boolean(change.keptCopy), Boolean(change.backupFolder), Boolean(change.setAside)]);
    assert.match(text, language === "pt" ? /entrar de novo no Claude e no GitHub/ : /sign in to Claude and GitHub again/);
    if (language === "en") assert.doesNotMatch(text, PORTUGUESE);
    assert.deepEqual(s.errors, []);
  }
});

test("a piece that can't go back: only trying again, here and on the next opening", opt, async (t) => {
  const s = await open(t);
  await s.opened({ existing: INSTALL });
  await s.confirmed();
  await s.answer("confirm", { ok: false, code: "place-failed", step: "place", folder: "/x", stuck: true });
  await s.p.locator("#retry").waitFor();
  assert.doesNotMatch(await s.text(), /continua como antes/);
  assert.equal(await s.visible("#back-from-error"), false);

  const next = await open(t, { language: "en", resume: { doing: "undoing" } });
  assert.equal(await next.title(), "Going back to how it was");
  await next.answer("undo", "stuck");
  await next.p.locator("#retry").waitFor();
  assert.match(await next.text(), /Nothing was deleted/);
  assert.doesNotMatch(await next.text(), PORTUGUESE);
  assert.equal(await next.visible("#back-from-error"), false);
  await next.p.locator("#retry").click();
  assert.deepEqual(await next.asked(), [["undo"], ["undo"]]);
  await next.answer("undo", "undone");
  assert.equal(await next.title(), "Going back to how it was", "the app itself goes on to another page");
  assert.deepEqual([...s.errors, ...next.errors], []);
});

test("opened again after everything was already in place, the page says it is ending, and not going back", opt, async (t) => {
  for (const [language, title] of [["pt", "Terminando a restauração"], ["en", "Finishing the restore"]]) {
    const s = await open(t, { language, resume: { doing: "finishing" } });
    assert.equal(await s.title(), title);
    assert.deepEqual(await s.asked(), [["undo"]]);
    if (language === "en") assert.doesNotMatch(await s.text(), PORTUGUESE);
    assert.deepEqual(s.errors, []);
  }
});

test("a page that opens again in the middle follows the restore, and sees its end", opt, async (t) => {
  const s = await open(t, { resume: { doing: "restoring", summary: { ...SUMMARY, existing: INSTALL } } });
  assert.equal(await s.title(), "Restaurando o backup");
  assert.deepEqual(await s.asked(), [["confirm"]]);
  await s.answer("confirm", DONE);
  await s.on("done");
  assert.match(await s.text(), /28 de dezembro de 2026/);
  assert.deepEqual(s.errors, []);
});

test("every step fits the smallest window and a phone's; on a 1280x800 one the summary shows its button, with the app's fonts", opt, async (t) => {
  for (const [width, height] of [[380, 500], [390, 844], [1280, 800]]) for (const language of ["pt", "en"]) {
    const s = await open(t, { width, height, language }), { p } = s;
    const check = async (step) => assert.deepEqual(await s.fits(), { wide: false, cut: false }, `${step} ${language} ${width}x${height}`);
    await check("file");
    await s.opened({ existing: { ...INSTALL, paths: [DATABASE] }, hadFullAccess: true });
    await check("summary");
    assert.ok(await p.evaluate(async () => { await document.fonts.ready; return document.fonts.check("700 32px Sora") && document.fonts.check("500 16px Manrope"); }));
    await p.locator("#summary-go").click();
    await check("replace");
    await p.locator("#yes").check();
    await p.locator("#replace-go").click();
    // The dot of the bar goes along with it: near the end it must not push the page sideways.
    await p.evaluate(() => window.progress({ passo: "place", texto: "", fracao: 0.9 }));
    await p.waitForFunction(() => Number(document.querySelector(".trilho").style.getPropertyValue("--v")) > 0.85);
    assert.ok(await p.evaluate(() => { const [dot, bar] = [".cabeca span", ".trilho"].map((s) => document.querySelector(s).getBoundingClientRect()); return dot.left > bar.left + bar.width * 0.8 && dot.right < bar.right + 8; }));
    await check("wait");
    await s.answer("confirm", { ...DONE, keptCopy: `/Users/${"x".repeat(80)}/a.gbb`, setAside: [DATABASE], backupFolder: { before: "/a", now: "/b" } });
    await s.on("done");
    await check("done");
    if (width < 1280) continue;
    const plain = await open(t, { language });
    await plain.opened();
    assert.ok(await plain.p.locator("#summary-go").evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight), language);
  }
});
