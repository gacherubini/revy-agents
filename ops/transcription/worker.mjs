// One audio, one process: reads the audio from stdin, writes one JSON line ({ text } or { error }) and ends, giving the memory back.
// Parked, the feature costs nothing; loading takes under a second. Usage: node worker.mjs <model folder> [try]
// With `try`, both models run whatever the audio holds: it proves that they work on this machine.
import { constants, freemem, setPriority } from "node:os";
import { join } from "node:path";
import { toPcm } from "./pcm.mjs";
import { takeTurn } from "./turn.mjs";

// Measured peak: 575 MB on a short audio, 870 MB on 5 minutes. Below this the machine would start to swap, or kill something else.
const MEMORY_BYTES = 1024 * 1024 * 1024;
const fail = (code) => Object.assign(new Error(code), { code });
const [folder, trying] = process.argv.slice(2);

// Whoever asked may be killed before it can end this one: then nobody is listening, and the turn is for the next.
// (On Windows the parent's number doesn't change; the clock, longer than any caller waits, covers it.)
const parent = process.ppid;
setInterval(() => { if (process.ppid !== parent) process.exit(1); }, 1000).unref();
setTimeout(() => process.exit(1), 5 * 60_000).unref();

// macOS counts memory it would give back as taken, so there the number says nothing. On Linux this one respects the container's limit.
const lowMemory = () => process.platform === "darwin" ? false : (process.platform === "linux" ? process.availableMemory() : freemem()) < MEMORY_BYTES;

async function transcribe(pcm) {
  const { TranscribeModel } = await import("transcribe-cpp"); // after the format is known to be good: it loads native code
  const voice = await TranscribeModel.load(join(folder, "voice.gguf"), { backend: "cpu" });
  const { segments } = await voice.createVadSession().run(pcm);
  voice.dispose();
  if (!segments.length && trying !== "try") return "";
  const speech = await TranscribeModel.load(join(folder, "speech.gguf"), { backend: "cpu" });
  const { text } = await speech.transcribe(pcm);
  speech.dispose();
  return text.replace(/\s+/g, " ").trim();
}

let answer, giveBack = () => {};
process.on("exit", () => giveBack());
try {
  const parts = [];
  for await (const p of process.stdin) parts.push(p);
  try { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: it runs as usual */ }
  const pcm = await toPcm(Buffer.concat(parts));
  giveBack = await takeTurn(folder);
  if (lowMemory()) throw fail("memory");
  answer = { text: await transcribe(pcm) };
} catch (e) {
  answer = ["format", "memory", "long"].includes(e.code) ? { error: e.code } : { error: "engine", detail: String(e.message).slice(0, 300) };
}
giveBack();
process.stdout.write(JSON.stringify(answer) + "\n");
