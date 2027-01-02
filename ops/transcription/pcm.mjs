// Audio bytes to the 16 kHz mono samples the model takes. Two kinds come in: the WAV the dashboard's page makes out of the recording, and the
// Ogg Opus of a voice message on Telegram or WhatsApp. Anything else would need ffmpeg: it is refused. The bytes say what it is, not the name.
import { OggOpusDecoder } from "ogg-opus-decoder";

export const RATE = 16_000;
const MAX_SAMPLES = 600 * RATE; // 10 minutes
const refused = () => Object.assign(new Error("format"), { code: "format" });
const tooLong = () => Object.assign(new Error("long"), { code: "long" });

function fromWav(b) {
  let at = 12, format = null;
  while (at + 8 <= b.length) {
    const id = b.toString("latin1", at, at + 4), size = b.readUInt32LE(at + 4), start = at + 8;
    if (id === "fmt " && start + 16 <= b.length) format = [b.readUInt16LE(start), b.readUInt16LE(start + 2), b.readUInt32LE(start + 4), b.readUInt16LE(start + 14)];
    if (id === "data") {
      if (String(format) !== String([1, 1, RATE, 16])) throw refused(); // PCM, mono, 16 kHz, 16 bits: what the page writes
      const samples = new Float32Array(Math.floor(Math.min(size, b.length - start) / 2));
      if (samples.length > MAX_SAMPLES) throw tooLong();
      for (let i = 0; i < samples.length; i++) samples[i] = b.readInt16LE(start + i * 2) / 32768;
      return samples;
    }
    at = start + size + (size % 2);
  }
  throw refused();
}

// The pages of an Ogg file, one by one. What comes after the last whole page is left out.
function* pages(b) {
  for (let at = 0; at + 27 <= b.length && b.toString("latin1", at, at + 4) === "OggS";) {
    const table = b.subarray(at + 27, at + 27 + b[at + 26]), end = at + 27 + b[at + 26] + table.reduce((n, x) => n + x, 0);
    if (end > b.length) return;
    yield b.subarray(at, end);
    at = end;
  }
}

// Page by page (at most half a minute each), stopping at the limit: a few KB can hold hours of silence, which opened whole take gigabytes.
async function fromOgg(b) {
  const decoder = new OggOpusDecoder({ sampleRate: RATE }), parts = [];
  let total = 0;
  const keep = ({ channelData, samplesDecoded }) => {
    if (!samplesDecoded) return;
    total += samplesDecoded;
    if (total > MAX_SAMPLES) throw tooLong();
    parts.push(channelData.length === 1 ? channelData[0] : Float32Array.from({ length: samplesDecoded }, (_, i) => channelData.reduce((n, c) => n + c[i], 0) / channelData.length));
  };
  try {
    await decoder.ready;
    for (const page of pages(b)) keep(await decoder.decode(page));
    keep(await decoder.flush());
  } catch (e) { throw e.code === "long" ? e : refused(); } finally { decoder.free(); }
  if (!total) throw refused();
  const whole = new Float32Array(total);
  let at = 0;
  for (const p of parts) { whole.set(p, at); at += p.length; }
  return whole;
}

/** Errors carry `code`: format or long. */
export async function toPcm(bytes) {
  const head = bytes.toString("latin1", 0, 12);
  if (head.startsWith("RIFF") && head.endsWith("WAVE")) return fromWav(bytes);
  if (head.startsWith("OggS")) return fromOgg(bytes);
  throw refused();
}
