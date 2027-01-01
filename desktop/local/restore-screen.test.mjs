// What the app does for the restore page, without Electron: the restore itself is a stand-in here, and has its own tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRestoreScreen } from "./restore-screen.mjs";
import { currentInstall } from "./local-logic.mjs";

const FILE = join(mkdtempSync(join(tmpdir(), "restore-screen-")), "openclaw-2026-12-28.tgz.gbb");
writeFileSync(FILE, "12345");
const SUMMARY = { madeAt: 1, bytes: 5, owner: "Ana", existing: { kind: "install", owner: "Beto", folder: "/b" } };

function screen({ pick = FILE, pending = false, recover = ["nothing"] } = {}) {
  const asked = [], waiting = {};
  const restore = {
    pending: () => pending,
    open: async (r) => { asked.push(["open", r]); return { ok: true, summary: SUMMARY }; },
    restore: (r) => { asked.push(["restore", r]); return new Promise((ok, fail) => Object.assign(waiting, { ok, fail })); },
    discard: async () => { asked.push(["discard"]); },
    recover: async () => { const outcome = recover.shift(); pending = outcome === "stuck" && "undo"; asked.push(["recover"]); return outcome; },
  };
  const say = (name) => () => { asked.push([name]); };
  const s = createRestoreScreen({ restore, pickFile: async () => pick, quiet: async () => say("quiet")(), stayed: say("stayed"), goOn: say("goOn"), openApp: say("openApp"), showPage: say("page"), changed: () => {} });
  return { ...s, waiting, asked: () => asked.splice(0), hold: () => { pending = true; } };
}
const settled = () => new Promise((r) => setImmediate(r));

test("the page gets the file's name and size, never its path; cancelling the window changes nothing", async () => {
  const s = screen();
  assert.equal((await s.open("k")).ok, false, "no file yet");
  assert.deepEqual(await s.chooseFile(), { name: "openclaw-2026-12-28.tgz.gbb", bytes: 5 });
  assert.deepEqual(await s.open("k"), { ok: true, summary: SUMMARY });
  assert.deepEqual(s.asked(), [["open", { file: FILE, key: "k" }]], "opening turns nothing off");
  assert.equal(await screen({ pick: null }).chooseFile(), null);
});

test("one restore at a time: a page that opened again follows the one that is running, and then sees how it ended", async () => {
  const s = screen();
  await s.chooseFile(); await s.open("k"); s.asked();
  assert.equal(s.busy(), false);
  const first = s.confirm({ folder: "/x", fullAccess: true, replace: true });
  await settled();
  assert.equal(s.busy(), true);
  assert.deepEqual(await s.resume(), { doing: "restoring", summary: SUMMARY });
  const second = s.confirm();
  s.waiting.ok({ ok: true, workspace: "/b" });
  assert.deepEqual([await first, await second], [{ ok: true, workspace: "/b" }, { ok: true, workspace: "/b" }]);
  assert.deepEqual(s.asked(), [["quiet"], ["restore", { folder: "/x", fullAccess: true, replace: true }]]);
  assert.deepEqual(await s.resume(), { doing: "restoring", summary: SUMMARY }, "until the person opens Revy Agents");
  await s.openApp();
  assert.deepEqual([s.busy(), s.asked()], [false, [["openApp"]]]);
  await s.openApp();
  assert.deepEqual(s.asked(), [], "only what was restored opens");
});

test("a refusal or a surprise leaves the app as it was, and the surprise arrives as an answer", async () => {
  const s = screen();
  await s.chooseFile(); await s.open("k"); s.asked();
  const refused = s.confirm({ folder: "/x" });
  await settled();
  s.waiting.ok({ ok: false, code: "no-space" });
  assert.equal((await refused).code, "no-space");
  assert.deepEqual([s.busy(), s.asked().at(-1)], [false, ["stayed"]]);
  const broken = s.confirm({ folder: "/x" });
  await settled();
  s.waiting.fail(new Error("Não deu para abrir o backup. Tente de novo."));
  assert.deepEqual(await broken, { ok: false, code: "failed", text: "Não deu para abrir o backup. Tente de novo." });
  // Stuck: nothing may be turned on.
  s.asked();
  const stuck = s.confirm({ folder: "/x" });
  await settled();
  s.hold(); s.waiting.ok({ ok: false, code: "place-failed", stuck: true });
  await stuck;
  assert.deepEqual([s.busy(), s.asked().some(([n]) => n === "stayed")], [true, false]);
});

test("a page that opens with nothing running starts clean", async () => {
  const s = screen();
  await s.chooseFile();
  assert.equal(await s.resume(), null);
  assert.deepEqual(s.asked(), [["discard"]]);
  assert.equal((await s.open("k")).ok, false, "the file is chosen again");
});

test("starting: the app goes on once what was left is undone, with the page only when there is something to undo", async () => {
  const clean = screen();
  await clean.start();
  assert.deepEqual(clean.asked(), [["recover"], ["goOn"]]);
  const cut = screen({ pending: true, recover: ["undone"] });
  await cut.start();
  assert.deepEqual(cut.asked(), [["page"], ["recover"], ["goOn"]]);
  assert.equal(await cut.undo(), "nothing");
  assert.deepEqual(cut.asked(), [], "it goes on only once");
  const held = screen({ pending: true, recover: ["stuck", "stuck", "undone"] });
  await held.start();
  assert.deepEqual([held.busy(), await held.resume()], [true, { doing: "undoing" }]);
  assert.equal(await held.undo(), "stuck");
  assert.deepEqual(held.asked(), [["page"], ["recover"], ["recover"]], "nothing opens while a piece is held");
  assert.deepEqual(await Promise.all([held.undo(), held.undo()]), ["undone", "undone"]);
  assert.deepEqual([held.busy(), held.asked()], [false, [["recover"], ["goOn"]]]);
});

test("starting after the app died with everything in place: the page says it is ending, not going back", async () => {
  const s = screen({ pending: "finish", recover: ["stuck", "finished"] });
  await s.start();
  assert.deepEqual(await s.resume(), { doing: "undoing" }, "a piece that can't move is no longer ending");
  const ending = screen({ pending: "finish", recover: ["finished"] }), started = ending.start();
  assert.deepEqual(await ending.resume(), { doing: "finishing" });
  await started;
});

test("the installation here, also turned off: its folder and the name of its owner", () => {
  const ws = join(FILE, "..", "Revy"), here = (read, exists = () => true) => currentInstall({ modo: null, workspace: ws, dono: "ana-souza" }, { exists, read });
  assert.deepEqual(here(() => '{"ana-souza":{"nome":" Ana Souza "}}'), { owner: "Ana Souza", folder: ws });
  assert.deepEqual(here(() => "{"), { owner: "ana-souza", folder: ws });
  assert.equal(here(() => "{}", () => false), null);
  assert.equal(currentInstall({ modo: "remoto" }, { exists: () => true }), null);
});
