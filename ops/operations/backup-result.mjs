// What became of the last backup, whoever asked for it (the daily one, the button or the command), and when its destination last
// changed: estado/backup-result.json. Only dates, sizes and fixed codes: no key and no answer from the cloud service goes in.
//
//   lastRun    { at, ok, reason, cloud, cloudReason }   `cloud`: "sent", "failed" or "off"; null when the copy itself failed
//   lastGood   { at, bytes }                            the last copy that worked; a failure doesn't erase it
//   lastSent   { at, endpoint, bucket }                 the last one that reached a bucket, and which
//   running    { since, step }   the copy being made, "copying" or "sending"; only counts while backup-lock.mjs says there is one
//   changedAt  when the destination last changed: the new folder starts empty, and the watchdog waits
// Times in ms. What never happened isn't there.
import { join } from "node:path";
import { ehObjeto, gravarAtomico, lerJson } from "../common/util.mjs";

const fileOf = (raiz) => join(raiz, "estado", "backup-result.json");

export function readBackupResult(raiz) {
  const saved = lerJson(fileOf(raiz));
  return ehObjeto(saved) ? saved : {};
}

const update = (raiz, news) => gravarAtomico(fileOf(raiz), JSON.stringify({ ...readBackupResult(raiz), ...news }) + "\n");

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

export function recordRunning(raiz, running) {
  try { update(raiz, { running }); } catch { /* only the screen misses it */ }
}

export const recordChange = (raiz, at) => update(raiz, { changedAt: at });
