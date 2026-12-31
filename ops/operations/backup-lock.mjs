// One backup at a time, whoever starts it: the daily one, the button or the command. The lock is SQLite's, on a file with nothing in
// it: the system lets go of it when the process ends, so a copy that died midway never holds the next ones (a process number in a file
// would, if another process got that number). `.lock.sqlite`: sqlite-copy.mjs doesn't touch files with this name.
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readBackupResult, recordRunning, recordStart, settled } from "./backup-result.mjs";

const fileOf = (raiz) => join(raiz, "estado", "backup.lock.sqlite");
const BUSY = 5;
const ANOTHER_LOOK_MS = 1000;

// The open lock, or null if someone else has it.
function take(raiz) {
  mkdirSync(dirname(fileOf(raiz)), { recursive: true });
  const db = new DatabaseSync(fileOf(raiz), { timeout: 200 }); // enough for runningBackup to finish its look
  try { db.exec("BEGIN EXCLUSIVE"); return db; } catch (e) {
    db.close();
    if (e.errcode === BUSY) return null;
    throw e;
  }
}

// Runs `fn` with the lock and returns what it returned. With another copy running: { status: "em-andamento" }, or, with `wait`, waits for it.
export async function oneBackupAtATime(raiz, fn, { wait = false, onWait } = {}) {
  let lock;
  // A disk where the lock doesn't work must not leave the person without a backup.
  const tryIt = () => { try { return take(raiz); } catch { return { close() {} }; } };
  if (!(lock = tryIt())) {
    if (!wait) return { status: "em-andamento" };
    onWait?.();
    while (!(lock = tryIt())) await new Promise((ok) => setTimeout(ok, ANOTHER_LOOK_MS));
  }
  try {
    recordStart(raiz);
    return await fn();
  } finally {
    recordRunning(raiz, undefined);
    lock.close();
  }
}

// The copy running now, in any process: { since, step }; null without one.
export function runningBackup(raiz) {
  if (!existsSync(fileOf(raiz))) return null;
  let db;
  try {
    db = new DatabaseSync(fileOf(raiz), { readOnly: true, timeout: 0 });
    db.exec("SELECT 1 FROM sqlite_master");
    return null;
  } catch (e) {
    if (e.errcode !== BUSY) return null;
    const { since, step } = readBackupResult(raiz).running ?? { since: Date.now(), step: "copying" };
    return { since, step };
  } finally { db?.close(); }
}

// What became of the last copy, also of one that died in the middle of the upload.
export function lastResult(raiz) {
  const running = runningBackup(raiz), result = readBackupResult(raiz);
  return running ? result : settled(result);
}
