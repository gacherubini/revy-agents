// Settings › Audio: turning audio into text on this machine instead of sending it to Groq. Turning it on downloads the model (once), tries it, and
// only then changes the module and the gateway's config. Everything is the owner's; the routes are in server.mjs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { moduloLigado } from '../../ops/common/client.mjs';
import { erro, gravarAtomico } from '../../ops/common/util.mjs';
import { transcribeLocally } from '../../ops/transcription/local.mjs';
import { MODULE, TOTAL_BYTES, downloadModel, downloaded, localTranscriptionOn, removeModel } from '../../ops/transcription/model.mjs';

export const TRANSCRIPTION_POST_ROUTES = ['/api/transcription/on', '/api/transcription/off'];
const CLIENT = 'config/cliente.json';
const WHY = {
  'no-space': 'Falta espaço no disco para baixar o modelo. Libere espaço e tente de novo.',
  download: 'O download parou no meio. Confira a internet e tente de novo.',
  mismatch: 'O arquivo baixado veio diferente do esperado e foi apagado. Tente de novo.',
  engine: 'O modelo baixou, mas não funciona neste computador. Nada mudou.',
  memory: 'O modelo baixou, mas falta memória livre para usar. Feche algum programa e tente de novo.',
  config: 'Não consegui salvar a mudança. Tente de novo.',
};
// Half a second of silence, as the page would send it: proves the engine opens on this machine.
const SILENCE = (() => {
  const b = Buffer.alloc(44 + 16_000);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 16_000, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16_000, 24); b.writeUInt32LE(32_000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(16_000, 40);
  return b;
})();

function setModule(raiz, on) {
  const file = join(raiz, CLIENT);
  let client = {};
  try { client = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!client || typeof client !== 'object' || Array.isArray(client)) throw new Error('config/cliente.json is not an object');
  gravarAtomico(file, JSON.stringify({ ...client, modulos: { ...client.modulos, [MODULE]: on } }, null, 2) + '\n');
}

export function createLocalTranscription({ raiz, regenerate, commit = async () => {}, groq = () => false, download = downloadModel, attempt = (r) => transcribeLocally(r, SILENCE, { deadlineMs: 60_000 }) }) {
  let job = null, failure = null; // job: { done, step, stop }

  const status = () => ({
    on: localTranscriptionOn(raiz), bytes: TOTAL_BYTES, groq: groq(),
    ...(job && { job: { step: job.step, done: job.done } }), ...(failure && { failure: WHY[failure] }),
  });

  async function change(on) {
    const before = moduloLigado(MODULE, raiz);
    try { setModule(raiz, on); await regenerate(); } catch (e) {
      console.error(`local transcription: ${e?.code ?? e?.message}`);
      try { setModule(raiz, before); } catch { /* the file was already unreadable */ }
      throw Object.assign(new Error('config'), { code: 'config' });
    }
    await Promise.resolve(commit([CLIENT])).catch(() => {}); // the sync takes it later
  }

  async function run(mine) {
    try {
      await download(raiz, { signal: mine.stop.signal, onProgress: (n) => { mine.done = n; } });
      mine.step = 'trying';
      await attempt(raiz);
      if (mine.stop.signal.aborted) return;
      await change(true);
    } catch (e) { if (!mine.stop.signal.aborted) failure = Object.hasOwn(WHY, e.code ?? '') ? e.code : 'engine'; } finally { job = null; }
  }

  return {
    status,
    // Answers right away: the page follows it by reading the status.
    turnOn() {
      if (!job && !localTranscriptionOn(raiz)) { failure = null; job = { step: 'downloading', done: 0, stop: new AbortController() }; job.ended = run(job); }
      return status();
    },
    async turnOff() {
      const going = job;
      if (going) { going.stop.abort(); await going.ended; }
      failure = null;
      if (moduloLigado(MODULE, raiz)) { try { await change(false); } catch { throw erro(500, WHY.config); } }
      if (downloaded(raiz) || going) removeModel(raiz);
      return status();
    },
    ended: () => job?.ended,
  };
}
