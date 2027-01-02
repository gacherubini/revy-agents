// A recording from the chat microphone becomes text on this machine (ops/transcription), once the owner turns it on in Settings › Audio.
// The audio is not written to disk or log. The page sends WAV (site/public/audio-wav.mjs).
import { transcribeLocally } from '../../ops/transcription/local.mjs';
import { localTranscriptionOn } from '../../ops/transcription/model.mjs';

// 2 minutes of 16 kHz WAV take 3.8 MB.
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MIN_AUDIO_BYTES = 1024;
const MAX_TEXTO = 4000;

function recusa(mensagem, status = 400) {
  return Object.assign(new Error(mensagem), { status });
}

// `base64` and `tipo` come from the browser. Returns the text; throws an error with `status` and a sentence that may go to screen.
export async function transcrever({ base64, tipo }, { raiz, local = transcribeLocally }) {
  if (!localTranscriptionOn(raiz)) throw recusa('A conversa por áudio ainda não foi ligada.', 503);
  if (tipo !== 'audio/wav') throw recusa('Formato de áudio não aceito.');
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw recusa('Áudio inválido.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < MIN_AUDIO_BYTES) throw recusa('Áudio curto demais. Grave de novo.');
  if (bytes.length > MAX_AUDIO_BYTES) throw recusa('Áudio longo demais. Grave até 2 minutos.', 413);
  const texto = (await local(raiz, bytes)).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO);
  if (!texto) throw recusa('Não entendi o áudio. Grave de novo ou escreva.', 422);
  return texto;
}
