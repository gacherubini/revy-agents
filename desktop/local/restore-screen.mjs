// What the app does for the restore page (pages/restore.js, through preload.cjs): keeps the chosen file, one restore at a time, and what has
// to be off or wait while it runs. Without Electron; the restore itself is in restore.mjs.
import { statSync } from "node:fs";
import { basename } from "node:path";

// `pickFile()`: the system's window, a path or null. `quiet()`: turns off what a restore would kill. `stayed()`: refused, so the app goes on as
// it was. `goOn()`: what the app opens when nothing is left to undo. `openApp()`: opens what was restored. `showPage()`: the restore page.
// `changed()`: `busy` may have changed.
export function createRestoreScreen({ restore, pickFile, quiet, stayed, goOn, openApp, showPage, changed, progress = () => {} }) {
  // `running`: from the person's yes until they open what was restored: { summary, answer }.
  // `left`: what `restore.pending()` said when the undoing or ending now going on started.
  let file = null, summary = null, running = null, undoing = null, left = false;
  const busy = () => Boolean(running || undoing || restore.pending());
  // A rejection would reach the page inside a sentence of Electron's.
  const failed = (e) => ({ ok: false, code: "failed", text: e.message });

  async function run(request) {
    await quiet();
    const answer = await restore.restore(request, progress).catch(failed);
    if (!answer.ok) {
      running = null;
      if (!answer.stuck) stayed();
    }
    changed();
    return answer;
  }
  const undo = () => {
    if (undoing) return undoing;
    left = restore.pending();
    return (undoing = restore.recover().then((outcome) => {
      undoing = null;
      changed();
      if (outcome !== "stuck") goOn();
      return outcome;
    }));
  };

  return {
    // Nothing else may be opened or turned on.
    busy,
    // When the app starts, before any service.
    async start() {
      if (restore.pending()) showPage();
      await undo();
    },
    // What a page that has just opened shows: the restore, the undoing or the ending that is going on, or null and a clean start.
    async resume() {
      if (running) return { doing: "restoring", summary: running.summary };
      if (busy()) return { doing: (undoing ? left : restore.pending()) === "finish" ? "finishing" : "undoing" };
      file = summary = null;
      await restore.discard().catch(() => {});
      return null;
    },
    async chooseFile() {
      const path = await pickFile();
      if (!path) return null;
      file = path;
      return { name: basename(path), bytes: statSync(path).size };
    },
    async open(key) {
      if (!file || busy()) return { ok: false, code: "discarded" };
      const answer = await restore.open({ file, key }, progress).catch(failed);
      summary = answer.summary ?? null;
      return answer;
    },
    // Called again, also without a request, it answers about the one that is running.
    confirm(request) {
      if (!running) {
        running = { summary };
        changed();
        running.answer = run(request ?? {});
      }
      return running.answer;
    },
    cancel: () => restore.discard().catch(failed),
    undo: async () => (undoing || restore.pending() ? undo() : "nothing"),
    async openApp() {
      if (!(await running?.answer)?.ok) return;
      running = null;
      openApp();
    },
  };
}
