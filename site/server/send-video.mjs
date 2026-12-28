// Sends an MP4 in parts, for the task and chat routes: the iPhone player only plays with Range, and a video never goes whole into memory.
// Whoever calls has already checked the session and the file.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { erro } from '../../ops/common/util.mjs';

// { inicio, fim } of the asked part, 'fora' when it is outside the file, or null for the whole file (no range, malformed or several).
function trechoPedido({ method, headers }, bytes) {
  const m = method === 'GET' && !headers['if-range'] ? /^bytes=(\d*)-(\d*)$/i.exec(headers.range ?? '') : null;
  if (!m || (!m[1] && !m[2])) return null;
  const inicio = m[1] ? Number(m[1]) : Math.max(0, bytes - Number(m[2])), fim = m[1] && m[2] ? Number(m[2]) : bytes - 1;
  if (m[1] && m[2] && fim < inicio) return null;
  return inicio >= bytes ? 'fora' : { inicio, fim: Math.min(fim, bytes - 1) };
}

export async function enviarVideo(pedido, resposta, { caminho, nome, bytes, abrir }) {
  let arquivo;
  // O_NOFOLLOW: the agents write in these folders, and the file may have become a link after the check.
  try { arquivo = await open(caminho, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
  catch (e) { throw ['ENOENT', 'ELOOP'].includes(e.code) ? erro(404, 'Arquivo não encontrado.') : e; }
  try {
    const trecho = trechoPedido(pedido, bytes), { inicio, fim } = trecho && trecho !== 'fora' ? trecho : { inicio: 0, fim: bytes - 1 };
    const tamanho = trecho === 'fora' ? 0 : fim - inicio + 1;
    resposta.statusCode = trecho === 'fora' ? 416 : trecho ? 206 : 200;
    if (trecho) resposta.setHeader('Content-Range', trecho === 'fora' ? `bytes */${bytes}` : `bytes ${inicio}-${fim}/${bytes}`);
    resposta.setHeader('Accept-Ranges', 'bytes');
    resposta.setHeader('Content-Length', tamanho);
    resposta.setHeader('Content-Type', 'video/mp4');
    resposta.setHeader('Content-Disposition', `${abrir ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nome)}`);
    resposta.setHeader('X-Content-Type-Options', 'nosniff');
    resposta.setHeader('Cache-Control', 'no-store');
    resposta.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    resposta.removeHeader('Cross-Origin-Opener-Policy'); // a tab refuses `sandbox` and COOP together, as in terminar() of server.mjs
    if (pedido.method === 'HEAD' || !tamanho) return void resposta.end();
    await pipeline(arquivo.createReadStream({ start: inicio, end: fim, autoClose: false }), resposta);
  } catch (e) {
    // The person closed the player or cancelled the download.
    if (!['ERR_STREAM_PREMATURE_CLOSE', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_UNABLE_TO_PIPE', 'ECONNRESET', 'EPIPE'].includes(e.code)) throw e;
  } finally { await arquivo.close(); }
}
