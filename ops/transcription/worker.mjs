// One audio, one process: reads the audio from stdin, writes one JSON line ({ text } or { error }) and ends, giving the memory back.
// Parked, the feature costs nothing; loading takes under a second. Usage: node worker.mjs <model folder>
import { closeSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { constants, freemem, setPriority } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { RATE, toPcm } from "./pcm.mjs";

// Measured peak: 575 MB on a short audio, 870 MB on 5 minutes. Below this the machine would start to swap, or kill something else.
const MEMORY_BYTES = 1024 * 1024 * 1024;
const MAX_SECONDS = 600;
const LOCK_IS_OLD_MS = 6 * 60_000;
const fail = (code) => Object.assign(new Error(code), { code });
const folder = process.argv[2], lock = join(folder, "lock");

// macOS counts memory it would give back as taken, so there the number says nothing. On Linux this one respects the container's limit.
const lowMemory = () => process.platform === "darwin" ? false : (process.platform === "linux" ? process.availableMemory() : freemem()) < MEMORY_BYTES;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
function stale() {
  try { return Date.now() - statSync(lock).mtimeMs > LOCK_IS_OLD_MS || !alive(Number(readFileSync(lock, "utf8")) || process.pid); } catch { return false; }
}
// One at a time on the whole machine: the dashboard, the gateway and the WhatsApp service each start their own.
async function takeTurn() {
  for (;;) {
    try { const f = openSync(lock, "wx"); writeSync(f, String(process.pid)); closeSync(f); return; } catch (e) { if (e.code !== "EEXIST") throw e; }
    if (stale()) rmSync(lock, { force: true }); else await sleep(200);
  }
}

async function transcribe(pcm) {
  const { TranscribeModel } = await import("transcribe-cpp"); // after the format is known to be good: it loads native code
  const voice = await TranscribeModel.load(join(folder, "voice.gguf"), { backend: "cpu" });
  const { segments } = await voice.createVadSession().run(pcm);
  voice.dispose();
  if (!segments.length) return "";
  const speech = await TranscribeModel.load(join(folder, "speech.gguf"), { backend: "cpu" });
  const { text } = await speech.transcribe(pcm);
  speech.dispose();
  return text.replace(/\s+/g, " ").trim();
}

let answer, mine = false;
try {
  const parts = [];
  for await (const p of process.stdin) parts.push(p);
  try { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: it runs as usual */ }
  const pcm = await toPcm(Buffer.concat(parts));
  if (pcm.length > MAX_SECONDS * RATE) throw fail("long");
  await takeTurn(); mine = true;
  if (lowMemory()) throw fail("memory");
  answer = { text: await transcribe(pcm) };
} catch (e) {
  answer = ["format", "memory", "long"].includes(e.code) ? { error: e.code } : { error: "engine", detail: String(e.message).slice(0, 300) };
} finally { if (mine) rmSync(lock, { force: true }); }
process.stdout.write(JSON.stringify(answer) + "\n");
