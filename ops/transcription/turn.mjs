// One audio at a time on the whole machine: the dashboard, the gateway and the WhatsApp service each start their own worker.
// The turn is a file with the worker's pid, touched while it works. Left behind by one that died, it is taken over.
import { closeSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const TOUCH_MS = 5_000, LEFT_BEHIND_MS = 60_000; // the age also covers a pid that means another program after a restart
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const holder = (lock) => { try { return { pid: readFileSync(lock, "utf8"), at: statSync(lock).mtimeMs }; } catch { return null; } };
// An empty pid is one being written right now.
const leftBehind = (h) => Date.now() - h.at > LEFT_BEHIND_MS || (h.pid !== "" && !alive(Number(h.pid)));

// Two may find the same one left behind: whoever moves it looks at what came, and puts it back if it was already somebody's turn.
function clear(lock, was) {
  const aside = `${lock}.${process.pid}`;
  try { renameSync(lock, aside); } catch { return; } // somebody else did it
  try { if (holder(aside)?.pid !== was.pid) linkSync(aside, lock); } catch { /* already taken again */ }
  rmSync(aside, { force: true });
}

/** Waits for the turn and answers the function that gives it back. */
export async function takeTurn(folder) {
  const lock = join(folder, "lock");
  for (;;) {
    try { const f = openSync(lock, "wx"); writeSync(f, String(process.pid)); closeSync(f); break; } catch (e) { if (e.code !== "EEXIST") throw e; }
    const h = holder(lock);
    if (h && leftBehind(h)) clear(lock, h); else await sleep(200);
  }
  const touch = setInterval(() => { try { utimesSync(lock, new Date(), new Date()); } catch { /* the folder was removed: turned off */ } }, TOUCH_MS);
  touch.unref();
  return () => { clearInterval(touch); if (holder(lock)?.pid === String(process.pid)) rmSync(lock, { force: true }); };
}
