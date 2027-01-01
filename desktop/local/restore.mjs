// Restoring a backup in the app. `open` decrypts the file into a folder only the person reads, inside the app's data, and says what is in
// it: nothing of theirs changes. Does not depend on Electron.
import { spawnSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { garantirNode, matarArvore, rodarTarefa, tirarQuarentena } from "./local-mode.mjs";

// What the screen shows when the problem is this computer, and not the file or the key. The cause goes to the log.
const NOT_OPENED = "Não deu para abrir o backup. Tente de novo.";
const NOT_ERASED = "Não deu para apagar o backup aberto. Feche e abra o Revy Agents.";

// `data`: the app's data folder; `exe`: the executable becoming Node; `currentInstall()`: { owner, folder } of the installation this app
// already has, or null.
export function createRestore({ data, exe = process.execPath, resources, currentInstall, log = () => {} }) {
  // A fixed name: after a crash the next start knows what to delete.
  const folder = join(data, "restore-open");
  // One at a time. `opening`: the last open, which `stop` cuts in the middle.
  let queue = Promise.resolve(), opening = null;
  const inTurn = (work) => { const turn = queue.then(work); queue = turn.catch(() => {}); return turn; };
  function stop() {
    if (!opening) return;
    opening.discarded = true;
    if (opening.child) opening.stopped = matarArvore(opening.child);
  }

  async function erase() {
    // The retries are for a process still letting go of a file.
    const remove = () => rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    try {
      await remove().catch((e) => {
        if (process.platform === "win32") throw e;
        // A read-only folder that came in the backup doesn't let its files go.
        spawnSync("/bin/chmod", ["-R", "u+rwX", folder], { stdio: "ignore" });
        return remove();
      });
    } catch (e) {
      log(`restore: opened backup not deleted: ${e.code}`);
      throw new Error(NOT_ERASED);
    }
  }

  return {
    // { ok: true, summary } or { ok: false, code }: wrong-key-or-damaged, not-a-backup, incomplete, server-without-docker, newer-version,
    // and discarded, when `discard` or another `open` came before the end. Rejects with a fixed sentence when this computer fails.
    open({ file, key }, onProgress) {
      stop();
      const mine = opening = {};
      return inTurn(async () => {
        await erase();
        if (mine.discarded) return { ok: false, code: "discarded" };
        let answer = null, cause;
        try {
          const node = garantirNode(exe), pgRestore = join(resources.postgres, process.platform === "win32" ? "pg_restore.exe" : "pg_restore");
          tirarQuarentena({ exe, node, postgres: resources.postgres, log });
          answer = await rodarTarefa("open-backup", { motor: resources.motor, file, key, folder, pgRestore }, {
            node, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, aoProgresso: onProgress, onStart: (child) => { mine.child = child; },
          });
        } catch (e) { cause = e.message; }
        await mine.stopped;
        if (answer?.summary && !mine.discarded) {
          const install = currentInstall();
          return { ok: true, summary: { ...answer.summary, existing: install && { kind: "install", ...install } } };
        }
        await erase();
        if (mine.discarded) return { ok: false, code: "discarded" };
        log(`restore: backup not opened: ${answer?.code ?? cause}`);
        if (answer) return { ok: false, code: answer.code };
        throw new Error(NOT_OPENED);
      });
    },

    // Deletes what is open and unencrypted. Any time: also with nothing open, or in the middle of an `open`.
    discard() {
      stop();
      return inTurn(erase);
    },

    // When the app starts, before any service: what a crash left open and unencrypted goes. It never keeps the app from starting.
    async recover() {
      await inTurn(erase).catch(() => {});
      return "nothing";
    },
  };
}
