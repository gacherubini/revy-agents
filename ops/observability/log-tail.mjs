// The end of a file of JSON lines with `quando`, without reading the whole file: crons.log grows forever and the Monitor screen only wants 30 days.
import { closeSync, openSync, readSync, statSync } from "node:fs";

const BLOCK = 256 * 1024, MAX_BYTES = 16 * 1024 * 1024;
// A line may carry the time the routine missed, days back: only a handful of old lines in a row says the start was reached.
const SAMPLE = 20;

const timeOf = (line) => { try { return Date.parse(JSON.parse(line).quando); } catch { return NaN; } };

/** The lines at the end of the file covering from `since` (ms) to now. May bring some older: the caller checks the time. */
export function linesSince(file, since, { bloco = BLOCK, maxBytes = MAX_BYTES } = {}) {
  let size;
  try { size = statSync(file).size; } catch { return []; }
  const fd = openSync(file, "r");
  try {
    let start = size, buf = Buffer.alloc(0);
    while (start > 0 && buf.length < maxBytes) {
      const n = Math.min(bloco, start), part = Buffer.alloc(n);
      start -= n;
      readSync(fd, part, 0, n, start);
      buf = Buffer.concat([part, buf]);
      // The first line may have come in half.
      const times = buf.toString("utf8").split("\n", SAMPLE + 1).slice(1).map(timeOf).filter(Number.isFinite);
      if (times.length && Math.max(...times) < since) break;
    }
    const lines = buf.toString("utf8").split("\n");
    return (start > 0 ? lines.slice(1) : lines).filter(Boolean);
  } finally { closeSync(fd); }
}
