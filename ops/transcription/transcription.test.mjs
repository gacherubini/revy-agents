// Audio to text on this machine, without the model (335 MB): the download, the formats, the worker's answers and its turn.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transcribeLocally } from "./local.mjs";
import { FILES, downloadModel, downloaded, localTranscriptionOn, modelFolder, removeModel } from "./model.mjs";
import { RATE, toPcm } from "./pcm.mjs";

// Half a second of a 440 Hz tone, Ogg Opus like a voice message.
const OGG = Buffer.from("T2dnUwACAAAAAAAAAADsK2Q8AAAAAJSj+SMBE09wdXNIZWFkAQE4AYA+AAAAAABPZ2dTAAAAAAAAAAAAAOwrZDwBAAAAq4156wE8T3B1c1RhZ3MMAAAATGF2ZjYzLjEuMTAxAQAAABwAAABlbmNvZGVyPUxhdmM2My4xLjEwMSBsaWJvcHVzT2dnUwAE+F4AAAAAAADsK2Q8AgAAAJI+CooaDxQQEA8SDxIPEhMQEw8QEhMPDhARDQ0NFRAIg22C0Bz97ZjljanjVWYIpxpdhTxVwBDBx0vGM/9x9IdDnQihLxDko/iBxMw9APWk4XgIoTjQdzKqXEuYChSkfOKICKE40Hcyql6QAeavXZsgCKEvEORd+8G/7tEvmIQBbtswCKE40Hcyqlaba9AVpWygCKDZbPIJxZWQHLLQSYWzkuvACKE40Hcyqla52BWunxuQCKE40Hcyql6P9TpB/rGwAAKACKFIA0bVUn3J4pn5/EXBiut6tAihONB3MqpWm2vUmDKK/tsIoUgDRtVSfFXbr8e5Ftq6YqDwCKE40HcyqlxLmAo75O5aCKE40Hcyql6P9GHP6EfMIgihLxDkhGDyzLOiiMWosV+hIAihONB3MqpcT5PACgUmD945E/AIoS8Q5F373AbDEBTHLoAIoTjQdzKqVztetnpNQAihONB3MqpeUo9DEx7d+fkIoS8Q5F37xdxC36fpcwGrgAihONB3MqpWm26SpuAIoS8Q5F373Aa3yTOACKKLhLHlsyHXwG0xgAiiwEyuYJpM5YwUJG5U7iBqx4SRwAgGTerCN68FLv9QJhjI1jA=", "base64");
const file = (name, text) => ({ name, bytes: text.length, sha256: createHash("sha256").update(text).digest("hex"), url: `https://model.example/${name}` });
const TWO = [file("speech.gguf", "the speech model"), file("voice.gguf", "voice")];
const server = (answers, asked = []) => async (url) => { asked.push(url.split("/").pop()); const a = answers[asked.at(-1)]; return a instanceof Error ? Promise.reject(a) : new Response(a ?? null, { status: a === undefined ? 404 : 200 }); };
const GOOD = { "speech.gguf": "the speech model", "voice.gguf": "voice" };
const free = async () => 1e12;
function workspace(t, client = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "transcription-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "config"));
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify(client));
  return raiz;
}
function wav(samples, { rate = RATE, channels = 1 } = {}) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF"); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2 * channels, 28); b.writeUInt16LE(2 * channels, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => b.writeInt16LE(s, 44 + i * 2));
  return b;
}

test("the two files are pinned to a commit and checked by sha256", () => {
  for (const f of FILES) { assert.match(f.url, /\/resolve\/[0-9a-f]{40}\//); assert.match(f.sha256, /^[0-9a-f]{64}$/); }
});

test("downloads only what is missing and counts the whole", async (t) => {
  const raiz = workspace(t), asked = [], seen = [];
  await downloadModel(raiz, { files: TWO, get: server(GOOD, asked), free, onProgress: (n) => seen.push(n) });
  assert.equal(downloaded(raiz, TWO), true);
  assert.equal(seen.at(-1), TWO[0].bytes + TWO[1].bytes);
  rmSync(join(modelFolder(raiz), "voice.gguf"));
  assert.equal(downloaded(raiz, TWO), false);
  await downloadModel(raiz, { files: TWO, get: server(GOOD, asked), free });
  assert.deepEqual(asked, ["speech.gguf", "voice.gguf", "voice.gguf"]);
  removeModel(raiz);
  assert.equal(existsSync(modelFolder(raiz)), false);
});

test("a changed file, a dropped connection, a full disk and a cancel leave nothing half done", async (t) => {
  const raiz = workspace(t), left = () => readdirSync(modelFolder(raiz));
  const refuses = (code, options) => assert.rejects(downloadModel(raiz, { files: TWO, get: server(GOOD), free, ...options }), { code });
  await refuses("mismatch", { get: server({ "speech.gguf": "the speech model".replace("speech", "spEech") }) });
  await refuses("mismatch", { get: server({ "speech.gguf": "longer than the speech model" }) });
  await refuses("mismatch", { get: server({ "speech.gguf": "short" }) });
  await refuses("download", { get: server({}) });
  await refuses("download", { get: server({ "speech.gguf": new Error("down") }) });
  await refuses("no-space", { free: async () => 100 });
  const stop = new AbortController(); stop.abort();
  await refuses("cancelled", { signal: stop.signal, get: async (_, { signal }) => { signal.throwIfAborted(); } });
  assert.deepEqual(left(), []);
});

test("on only with the module and both files", (t) => {
  assert.equal(localTranscriptionOn(workspace(t, { modulos: { localTranscription: true } })), false);
  assert.equal(localTranscriptionOn(workspace(t)), false);
});

test("WAV from the page and Ogg Opus from a voice message become 16 kHz mono; the rest is refused", async () => {
  assert.deepEqual([...await toPcm(wav([0, 16384, -32768]))], [0, 0.5, -1]);
  const tone = await toPcm(OGG);
  assert.ok(Math.abs(tone.length - RATE / 2) < RATE / 20, `${tone.length} samples`);
  let crossings = 0;
  for (let i = 1; i < tone.length; i++) if (tone[i - 1] < 0 && tone[i] >= 0) crossings++;
  assert.ok(Math.abs(crossings - 220) < 12, `${crossings} waves in half a second of 440 Hz`);
  for (const bad of [Buffer.alloc(0), Buffer.from("ID3 an mp3"), wav([1, 2], { rate: 44_100 }), wav([1, 2], { channels: 2 }), Buffer.from("RIFF0000WAVE"), Buffer.from("OggS and nothing else")]) {
    await assert.rejects(toPcm(bad), { code: "format" });
  }
});

const answering = (code) => ({ command: [process.execPath, "-e", code] });
test("what the worker answers becomes the text or a sentence for the screen", async (t) => {
  const raiz = workspace(t), says = (o) => answering(`process.stdin.resume().on("end", () => console.log(${JSON.stringify(JSON.stringify(o))}))`);
  assert.equal(await transcribeLocally(raiz, Buffer.from("x"), says({ text: "bom dia" })), "bom dia");
  assert.equal(await transcribeLocally(raiz, Buffer.from("x"), says({ text: "" })), "");
  for (const [error, status] of [["format", 415], ["long", 413], ["memory", 503], ["engine", 502], ["made up", 502]]) await assert.rejects(transcribeLocally(raiz, Buffer.from("x"), says({ error })), { status });
  await assert.rejects(transcribeLocally(raiz, Buffer.alloc(5e6), answering("process.exit(3)")), { status: 502 });
  await assert.rejects(transcribeLocally(raiz, Buffer.from("x"), { command: [join(raiz, "no-such-program")] }), { status: 502 });
  await assert.rejects(transcribeLocally(raiz, Buffer.from("x"), { ...answering("setInterval(() => {}, 1000)"), deadlineMs: 300 }), { status: 504 });
});

test("the worker gets none of the keys", async (t) => {
  process.env.GROQ_API_KEY = "fake-key"; t.after(() => delete process.env.GROQ_API_KEY);
  const seen = await transcribeLocally(workspace(t), Buffer.from("x"), answering("console.log(JSON.stringify({ text: Object.keys(process.env).join() }))"));
  assert.doesNotMatch(seen, /GROQ/);
});

test("the real worker: refuses before loading, steps over a turn left behind and gives its own back", async (t) => {
  const raiz = workspace(t), folder = modelFolder(raiz), lock = join(folder, "lock");
  mkdirSync(folder, { recursive: true });
  writeFileSync(lock, "999999999"); // whoever had it is gone
  await assert.rejects(transcribeLocally(raiz, Buffer.from("not audio")), { code: "format" });
  await assert.rejects(transcribeLocally(raiz, wav(new Array(RATE * 601).fill(0))), { code: "long" });
  assert.equal(readFileSync(lock, "utf8"), "999999999");
  await assert.rejects(transcribeLocally(raiz, wav([0, 0])), (e) => e.code === "engine" || e.code === "memory"); // there is no model here
  assert.equal(existsSync(lock), false);
  writeFileSync(lock, String(process.pid)); // someone is using it: waits
  await assert.rejects(transcribeLocally(raiz, wav([0, 0]), { deadlineMs: 1500 }), { code: "deadline" });
  assert.equal(readFileSync(lock, "utf8"), String(process.pid));
});
