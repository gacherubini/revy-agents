// Turning audio into text on this machine: the two model files, where they live and whether it is on. Nothing here loads a model.
// On = the module `localTranscription` and both files. The owner turns it on and off in Settings › Audio (site/server/local-transcription.mjs).
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { moduloLigado } from "../common/client.mjs";

export const MODULE = "localTranscription";
// Pinned to a commit and checked by sha256: a file changed on the other side never runs here. Licences: Apache-2.0 (speech) and MIT (voice).
const from = (repo, commit, name) => `https://huggingface.co/handy-computer/${repo}/resolve/${commit}/${name}`;
export const FILES = Object.freeze([
  // Cohere Transcribe 2 Nano: 14 languages, English and Portuguese among them, and it finds the language by itself.
  { name: "speech.gguf", bytes: 334_728_224, sha256: "96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81", url: from("cohere-transcribe-2.0-nano-gguf", "e964315c3683c5c767418452ccce0819f455ac11", "cohere-transcribe-2.0-nano-Q4_K_M.gguf") },
  // Silero VAD: says whether there is a voice. The model above makes up sentences out of silence.
  { name: "voice.gguf", bytes: 1_241_056, sha256: "0d871a800c420fdd5d1b17a3aea4296d1c39608f0ff4a9295eb76457eb1c88e6", url: from("silero-vad-v6.2-gguf", "a9b2d61c20ae4ddf3644edb34969e8185a485448", "silero-vad-v6.2-F32.gguf") },
]);
export const TOTAL_BYTES = FILES.reduce((n, f) => n + f.bytes, 0);
const SPARE_DISK_BYTES = 500 * 1024 * 1024;

export const modelFolder = (raiz) => join(raiz, "estado", "transcription");
export const downloaded = (raiz, files = FILES) => files.every((f) => { try { return statSync(join(modelFolder(raiz), f.name)).size === f.bytes; } catch { return false; } });
export const localTranscriptionOn = (raiz) => moduloLigado(MODULE, raiz) && downloaded(raiz);
// Windows keeps a file that is open: it waits a little for an audio that is going on.
export const removeModel = (raiz) => rm(modelFolder(raiz), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

const fail = (code) => Object.assign(new Error(code), { code });

/** Downloads what is missing. `onProgress(bytesSoFar)`. Errors carry `code`: no-space, download, mismatch or cancelled. */
export async function downloadModel(raiz, { files = FILES, get = fetch, signal, onProgress = () => {}, free = async (folder) => { const s = await statfs(folder); return s.bavail * s.bsize; } } = {}) {
  const folder = modelFolder(raiz);
  mkdirSync(folder, { recursive: true });
  const missing = files.filter((f) => !existsSync(join(folder, f.name)) || statSync(join(folder, f.name)).size !== f.bytes);
  let done = files.reduce((n, f) => n + f.bytes, 0) - missing.reduce((n, f) => n + f.bytes, 0);
  if (missing.length && await free(folder) < missing.reduce((n, f) => n + f.bytes, 0) + SPARE_DISK_BYTES) throw fail("no-space");
  for (const f of missing) {
    const part = join(folder, `${f.name}.part`), hash = createHash("sha256");
    let size = 0;
    try {
      const r = await get(f.url, { signal });
      if (!r.ok || !r.body) throw fail("download");
      const count = new Transform({ transform(chunk, _, next) {
        size += chunk.length;
        if (size > f.bytes) return next(fail("mismatch"));
        hash.update(chunk); done += chunk.length; onProgress(done); next(null, chunk);
      } });
      await pipeline(Readable.fromWeb(r.body), count, createWriteStream(part), { signal });
      if (size !== f.bytes || hash.digest("hex") !== f.sha256) throw fail("mismatch");
      renameSync(part, join(folder, f.name));
    } catch (e) {
      rmSync(part, { force: true });
      throw signal?.aborted ? fail("cancelled") : e.code === "mismatch" ? e : e.code === "ENOSPC" ? fail("no-space") : fail("download");
    }
  }
}
