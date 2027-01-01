// Audio to text on this machine, without the model (335 MB): the download, the formats, the worker's answers and its turn.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { transcribeLocally } from "./local.mjs";
import { FILES, downloadModel, downloaded, localTranscriptionOn, modelFolder, removeModel } from "./model.mjs";
import { RATE, toPcm } from "./pcm.mjs";
import { takeTurn } from "./turn.mjs";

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
  await removeModel(raiz);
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

// Packets of one byte with 120 ms of nothing each, 255 to a page: 30 seconds in about 540 bytes.
function longSilence(pageCount) {
  const crc = (b) => { let c = 0; for (const x of b) { c = (c ^ (x << 24)) >>> 0; for (let i = 0; i < 8; i++) c = (c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1) >>> 0; } return c; };
  const page = (packets, at, n, flags = 0) => {
    const b = Buffer.concat([Buffer.alloc(27), Buffer.from(packets.map((p) => p.length)), ...packets]);
    b.write("OggS"); b[5] = flags; b.writeBigUInt64LE(BigInt(at), 6); b.writeUInt32LE(1, 14); b.writeUInt32LE(n, 18); b[26] = packets.length;
    b.writeUInt32LE(crc(b), 22);
    return b;
  };
  const head = Buffer.alloc(19); head.write("OpusHead"); head[8] = 1; head[9] = 1; head.writeUInt32LE(48_000, 12);
  const silence = new Array(255).fill(Buffer.from([(3 << 3) | 1]));
  return Buffer.concat([page([head], 0, 0, 2), page([Buffer.concat([Buffer.from("OpusTags"), Buffer.alloc(8)])], 0, 1), ...Array.from({ length: pageCount }, (_, i) => page(silence, (i + 1) * 5760 * 255, i + 2))]);
}

test("a small file with hours inside is refused without opening it whole", async () => {
  assert.ok(Math.abs((await toPcm(longSilence(4))).length / RATE - 122.4) < 1);
  const file = longSilence(400); // over 3 hours, which opened whole take more than 2 GB
  assert.ok(file.length < 250_000);
  const before = process.resourceUsage().maxRSS;
  await assert.rejects(toPcm(file), { code: "long" });
  const grew = (process.resourceUsage().maxRSS - before) / 1024;
  assert.ok(grew < 250, `${Math.round(grew)} MB`);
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

test("cancelling ends the worker right away", async (t) => {
  const stop = new AbortController(), at = Date.now();
  setTimeout(() => stop.abort(), 100);
  await assert.rejects(transcribeLocally(workspace(t), Buffer.from("x"), { ...answering("setInterval(() => {}, 1000)"), signal: stop.signal }), { code: "engine" });
  assert.ok(Date.now() - at < 5000);
});

test("the turn: one at a time, even when several find the same one left behind", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "turn-")), lock = join(folder, "lock"), log = join(folder, "log");
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(lock, "999999999");
  const code = `import { takeTurn } from ${JSON.stringify(new URL("./turn.mjs", import.meta.url).href)}; import { appendFileSync } from "node:fs";
    for (let i = 0; i < 5; i++) { const back = await takeTurn(${JSON.stringify(folder)}); appendFileSync(${JSON.stringify(log)}, "in\\n"); await new Promise((r) => setTimeout(r, 20)); appendFileSync(${JSON.stringify(log)}, "out\\n"); back(); }`;
  const ended = await Promise.all([1, 2, 3].map(async () => (await once(spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: "inherit" }), "close"))[0]));
  assert.deepEqual(ended, [0, 0, 0]);
  assert.equal(readFileSync(log, "utf8"), "in\nout\n".repeat(15));
  assert.deepEqual(readdirSync(folder), ["log"]);
  // After a restart the number may be another program's: nobody has touched it for a minute.
  writeFileSync(lock, String(process.pid)); utimesSync(lock, new Date(Date.now() - 61_000), new Date(Date.now() - 61_000));
  const back = await takeTurn(folder);
  writeFileSync(lock, "1"); back(); // not ours any more: it stays
  assert.equal(readFileSync(lock, "utf8"), "1");
});

test("a worker whose caller was killed ends by itself", { skip: process.platform === "win32" && "the parent's number doesn't change on Windows" }, async (t) => {
  const raiz = workspace(t), folder = modelFolder(raiz), worker = new URL("./worker.mjs", import.meta.url).pathname;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "lock"), String(process.pid)); // it waits for its turn
  const caller = spawn(process.execPath, ["-e", `const c = require("node:child_process").spawn(process.execPath, ${JSON.stringify([worker, folder])}, { stdio: ["pipe", "ignore", "ignore"] }); c.stdin.end(Buffer.from(${JSON.stringify(wav([0, 0]).toString("base64"))}, "base64")); console.log(c.pid); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "inherit"] });
  const pid = Number(String((await once(caller.stdout, "data"))[0]));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  await new Promise((r) => setTimeout(r, 1500)); assert.equal(alive(), true);
  caller.kill("SIGKILL");
  for (let i = 0; i < 50 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(), false);
});

test("the worker gets none of the keys", async (t) => {
  process.env.FAKE_API_KEY = "fake-key"; t.after(() => delete process.env.FAKE_API_KEY);
  const seen = await transcribeLocally(workspace(t), Buffer.from("x"), answering("console.log(JSON.stringify({ text: Object.keys(process.env).join() }))"));
  assert.doesNotMatch(seen, /FAKE/);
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
