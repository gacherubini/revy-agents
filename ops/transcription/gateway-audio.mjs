// How the gateway turns a voice message into text on this machine (tools.media in ops/agent/config.mjs): prints only the text.
// Usage: node gateway-audio.mjs <workspace> <audio file>
import { readFileSync } from "node:fs";
import { transcribeLocally } from "./local.mjs";

const [raiz, file] = process.argv.slice(2);
try {
  const text = await transcribeLocally(raiz, readFileSync(file));
  // Empty would look like a failure to the gateway's log, and the agent should know what came.
  console.log(text || "(áudio sem fala)");
} catch (e) { console.error(e.message); process.exitCode = 1; }
