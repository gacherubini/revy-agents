// Audio bytes to the 16 kHz mono samples the model takes. Two kinds come in: the WAV the dashboard's page makes out of the recording, and the
// Ogg Opus of a voice message on Telegram or WhatsApp. Anything else would need ffmpeg: it is refused. The bytes say what it is, not the name.
import { OggOpusDecoder } from "ogg-opus-decoder";

export const RATE = 16_000;
const refused = () => Object.assign(new Error("format"), { code: "format" });

function fromWav(b) {
  let at = 12, format = null;
  while (at + 8 <= b.length) {
    const id = b.toString("latin1", at, at + 4), size = b.readUInt32LE(at + 4), start = at + 8;
    if (id === "fmt " && start + 16 <= b.length) format = [b.readUInt16LE(start), b.readUInt16LE(start + 2), b.readUInt32LE(start + 4), b.readUInt16LE(start + 14)];
    if (id === "data") {
      if (String(format) !== String([1, 1, RATE, 16])) throw refused(); // PCM, mono, 16 kHz, 16 bits: what the page writes
      const samples = new Float32Array(Math.floor(Math.min(size, b.length - start) / 2));
      for (let i = 0; i < samples.length; i++) samples[i] = b.readInt16LE(start + i * 2) / 32768;
      return samples;
    }
    at = start + size + (size % 2);
  }
  throw refused();
}

async function fromOgg(b) {
  const decoder = new OggOpusDecoder({ sampleRate: RATE });
  try {
    await decoder.ready;
    const { channelData, samplesDecoded } = await decoder.decodeFile(b);
    if (!samplesDecoded) throw refused();
    if (channelData.length === 1) return channelData[0];
    return Float32Array.from({ length: samplesDecoded }, (_, i) => channelData.reduce((n, c) => n + c[i], 0) / channelData.length);
  } catch { throw refused(); } finally { decoder.free(); }
}

export async function toPcm(bytes) {
  const head = bytes.toString("latin1", 0, 12);
  if (head.startsWith("RIFF") && head.endsWith("WAVE")) return fromWav(bytes);
  if (head.startsWith("OggS")) return fromOgg(bytes);
  throw refused();
}
