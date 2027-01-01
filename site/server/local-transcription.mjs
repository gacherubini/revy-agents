// Settings › Audio: turning audio into text on this machine. Turning it on downloads the model (once), tries it, and
// only then changes the module and the gateway's config. Everything is the owner's; the routes are in server.mjs.
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { moduloLigado } from '../../ops/common/client.mjs';
import { erro, gravarAtomico } from '../../ops/common/util.mjs';
import { transcribeLocally } from '../../ops/transcription/local.mjs';
import { MODULE, TOTAL_BYTES, downloadModel, localTranscriptionOn, modelFolder, removeModel } from '../../ops/transcription/model.mjs';

export const TRANSCRIPTION_POST_ROUTES = ['/api/transcription/on', '/api/transcription/off'];
const CLIENT = 'config/cliente.json';
const WHY = {
  'no-space': 'Falta espaço no disco para baixar o modelo. Libere espaço e tente de novo.',
  download: 'O download parou no meio. Confira a internet e tente de novo.',
  mismatch: 'O arquivo baixado veio diferente do esperado e foi apagado. Tente de novo.',
  engine: 'O modelo baixou, mas não funciona neste computador. Nada mudou.',
  memory: 'O modelo baixou, mas falta memória livre para usar. Feche algum programa e tente de novo.',
  config: 'Não consegui salvar a mudança. Tente de novo.',
  left: 'A transcrição foi desligada, mas não consegui apagar o modelo. Ele será apagado quando o Revy Agents abrir de novo.',
};
// Half a second of silence, as the page would send it: with `trying`, it proves that both models run on this machine.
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

// What a stop in the middle left behind: a download cut short, and the model of a transcription that was turned off.
function sweep(raiz) {
  const folder = modelFolder(raiz);
  let names = [], off = false;
  try { names = readdirSync(folder); } catch { return; }
  try { off = JSON.parse(readFileSync(join(raiz, CLIENT), 'utf8')).modulos?.[MODULE] === false; } catch { /* unreadable: nobody turned it off */ }
  if (off) removeModel(raiz).catch(() => {});
  else for (const n of names) if (n.endsWith('.part')) { try { rmSync(join(folder, n), { force: true }); } catch { /* the next start */ } }
}

export function createLocalTranscription({ raiz, regenerate, commit = async () => {}, download = downloadModel, attempt = (r, signal) => transcribeLocally(r, SILENCE, { deadlineMs: 60_000, trying: true, signal }) }) {
  let job = null, failure = null, turningOff = false; // job: { done, step, stop }
  sweep(raiz);

  const status = () => ({
    on: localTranscriptionOn(raiz), bytes: TOTAL_BYTES,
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
      await attempt(raiz, mine.stop.signal);
      if (mine.stop.signal.aborted) return;
      await change(true);
    } catch (e) {
      if (mine.stop.signal.aborted) return;
      failure = Object.hasOwn(WHY, e.code ?? '') ? e.code : 'engine';
      // It may be a damaged file: the next try downloads it again.
      if (failure === 'engine') await removeModel(raiz).catch(() => {});
    } finally { job = null; }
  }

  return {
    status,
    // Answers right away: the page follows it by reading the status.
    turnOn() {
      if (!job && !turningOff && !localTranscriptionOn(raiz)) { failure = null; job = { step: 'downloading', done: 0, stop: new AbortController() }; job.ended = run(job); }
      return status();
    },
    async turnOff() {
      turningOff = true;
      try {
        const going = job;
        if (going) { going.stop.abort(); await going.ended; }
        failure = null;
        if (moduloLigado(MODULE, raiz)) { try { await change(false); } catch { throw erro(500, WHY.config); } }
        try { await removeModel(raiz); } catch (e) { console.error(`local transcription: ${e.code}`); throw erro(500, WHY.left); }
        return status();
      } finally { turningOff = false; }
    },
    ended: () => job?.ended,
  };
}
