// The recording as the local transcription takes it: WAV, 16 kHz, mono, 16 bits. The browser already knows how to open what it recorded, so the
// server doesn't need ffmpeg. Two minutes give 3.8 MB, under the 4 MB the server takes.
export const RATE = 16_000;

export function wavOf(samples) {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); b.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, RATE, true); b.setUint32(28, RATE * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); word(36, 'data'); b.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([b], { type: 'audio/wav' });
}

// Under this nothing was recorded, not even the noise of a room: the microphone is off, or the computer doesn't let the app listen.
const SILENCE = 1e-4;

/** Rejects with `code: "silence"` when the microphone gave no sound at all. */
export async function toWav(blob) {
  // decodeAudioData resamples to the rate of the context.
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
  const mixed = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c++) { const d = sound.getChannelData(c); for (let i = 0; i < mixed.length; i++) mixed[i] += d[i] / sound.numberOfChannels; }
  if (mixed.every((x) => Math.abs(x) < SILENCE)) throw Object.assign(new Error('silence'), { code: 'silence' });
  return wavOf(mixed);
}
