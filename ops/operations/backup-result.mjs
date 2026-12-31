// What became of the last backup, whoever asked for it (the daily one, the button or the command), and when its destination last
// changed: estado/backup-result.json. Only dates, sizes and fixed codes: no key and no answer from the cloud service goes in.
//
//   lastRun    { at, ok, reason, cloud, cloudReason }   `cloud`: "sent", "failed" or "off"; null when the copy itself failed
//   lastGood   { at, bytes }                            the last copy that worked; a failure doesn't erase it
//   lastSent   { at, endpoint, bucket }                 the last one that reached a bucket, and which
//   running    { since, step, made }   the copy being made, "copying" or "sending"; only counts while backup-lock.mjs says there is one.
//                                      `made` { at, bytes }: the copy already saved in the folder, which is being sent
//   changedAt  when the destination last changed: the new folder starts empty, and the watchdog waits
// Times in ms. What never happened isn't there.
import { join } from "node:path";
import { ehObjeto, gravarAtomico, lerJson } from "../common/util.mjs";

const fileOf = (raiz) => join(raiz, "estado", "backup-result.json");

export function readBackupResult(raiz) {
  const saved = lerJson(fileOf(raiz));
  return ehObjeto(saved) ? saved : {};
}

// The result when no copy is running. A `running` left there with `made` is an upload that died before it could say anything (app closed,
// computer turned off, time limit): the copy is in the folder and didn't reach the bucket.
export function settled({ running, ...result }) {
  const made = running?.made;
  if (!made || result.lastRun?.at >= made.at) return result;
  return { ...result, lastRun: { at: made.at, ok: true, reason: null, cloud: "failed", cloudReason: "interrupted" }, lastGood: made };
}

const save = (raiz, result) => gravarAtomico(fileOf(raiz), JSON.stringify(result) + "\n");
const update = (raiz, news) => save(raiz, { ...readBackupResult(raiz), ...news });

// Never throws: a full disk must not turn a good backup into a failed one.
export function recordRun(raiz, { at, reason = null, bytes, cloud = null, cloudReason = null, sentTo }) {
  const ok = reason === null;
  try {
    update(raiz, {
      lastRun: { at, ok, reason, cloud, cloudReason },
      ...(ok && { lastGood: { at, bytes } }),
      ...(cloud === "sent" && { lastSent: { at, endpoint: sentTo.endpoint, bucket: sentTo.bucket } }),
    });
  } catch { /* the backup itself is what matters */ }
}

// A copy starts. Only whoever has the lock calls it, so what an earlier one left behind can be settled.
export function recordStart(raiz) {
  try { save(raiz, { ...settled(readBackupResult(raiz)), running: { since: Date.now(), step: "copying" } }); } catch { /* only the screen misses it */ }
}

export function recordRunning(raiz, running) {
  try { update(raiz, { running }); } catch { /* only the screen misses it */ }
}

export const recordChange = (raiz, at) => update(raiz, { changedAt: at });
