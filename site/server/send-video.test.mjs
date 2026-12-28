// Sending a video in parts, over real HTTP: Range, HEAD, giving up midway and memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { existsSync, readdirSync, readlinkSync } from 'node:fs';
import { mkdtemp, open, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linkAsyncOuPular } from '../../ops/tests/fs-fixture.mjs';
import { enviarVideo } from './send-video.mjs';

const TEXTO = '0123456789abcdefghij';

async function subir(t, { conteudo = TEXTO, tamanho } = {}) {
  const pasta = await mkdtemp(join(tmpdir(), 'video-'));
  t.after(() => rm(pasta, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const caminho = join(pasta, 'a.mp4');
  await writeFile(caminho, conteudo);
  if (tamanho) { const f = await open(caminho, 'r+'); await f.truncate(tamanho); await f.close(); }
  const { size: bytes } = await stat(caminho), envios = [];
  const s = createServer((pedido, resposta) => {
    const envio = enviarVideo(pedido, resposta, { caminho, nome: 'a.mp4', bytes, abrir: pedido.url === '/ver' });
    envios.push(envio);
    envio.catch((e) => { resposta.statusCode = e.status ?? 500; resposta.end(); });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.closeAllConnections(); return new Promise((r) => s.close(r)); });
  return { url: `http://127.0.0.1:${s.address().port}/`, caminho, envios, pasta };
}

const comRange = (url, range, mais = {}) => fetch(url, { headers: { range, ...mais } });

test('whole file: 200 with size, type and headers; opens in the player or downloads', async (t) => {
  const { url } = await subir(t);
  const r = await fetch(url);
  assert.equal(r.status, 200);
  const h = (n) => r.headers.get(n);
  assert.deepEqual([h('content-type'), h('content-length'), h('accept-ranges'), h('x-content-type-options'), h('cache-control')], ['video/mp4', '20', 'bytes', 'nosniff', 'no-store']);
  assert.equal(h('content-disposition'), "attachment; filename*=UTF-8''a.mp4");
  assert.match(h('content-security-policy'), /default-src 'none'; sandbox/);
  assert.equal(await r.text(), TEXTO);
  const ver = await fetch(url + 'ver');
  assert.match(ver.headers.get('content-disposition'), /^inline/); await ver.text();
});

test('one range: 206 with only the asked part', async (t) => {
  const { url } = await subir(t);
  for (const [range, parte, trecho] of [
    ['bytes=0-1', '01', 'bytes 0-1/20'], ['bytes=10-', 'abcdefghij', 'bytes 10-19/20'], ['bytes=-5', 'fghij', 'bytes 15-19/20'],
    ['bytes=18-900', 'ij', 'bytes 18-19/20'], ['bytes=-900', TEXTO, 'bytes 0-19/20'],
  ]) {
    const r = await comRange(url, range);
    assert.deepEqual([r.status, r.headers.get('content-range'), r.headers.get('content-length'), await r.text()], [206, trecho, String(parte.length), parte], range);
  }
});

test('range outside the file: 416 with the size', async (t) => {
  const { url } = await subir(t);
  for (const range of ['bytes=20-', 'bytes=900-901', 'bytes=-0']) {
    const r = await comRange(url, range);
    assert.deepEqual([r.status, r.headers.get('content-range'), await r.text()], [416, 'bytes */20', ''], range);
  }
});

test('malformed, several ranges or If-Range: the whole file', async (t) => {
  const { url } = await subir(t);
  for (const [range, mais] of [['bytes=x'], ['bytes=-'], ['bytes=5-2'], ['bytes=0-1,4-5'], ['linhas=0-1'], ['bytes=0-1', { 'if-range': '"x"' }]]) {
    const r = await comRange(url, range, mais);
    assert.deepEqual([r.status, r.headers.get('content-range'), await r.text()], [200, null, TEXTO], range);
  }
});

test('HEAD: no body, with the size; an empty file does not break', async (t) => {
  const { url } = await subir(t);
  const r = await fetch(url, { method: 'HEAD', headers: { range: 'bytes=0-1' } });
  assert.deepEqual([r.status, r.headers.get('content-length'), await r.text()], [200, '20', '']);
  const vazio = await subir(t, { conteudo: '' });
  const v = await fetch(vazio.url);
  assert.deepEqual([v.status, v.headers.get('content-length'), await v.text()], [200, '0', '']);
});

test('file that left or became a symbolic link after the check: 404', async (t) => {
  const { url, caminho, pasta } = await subir(t);
  await rm(caminho);
  assert.equal((await fetch(url)).status, 404);
  await writeFile(join(pasta, 'segredo'), 'SEGREDO');
  if (!await linkAsyncOuPular(t, () => symlink(join(pasta, 'segredo'), caminho))) return;
  const r = await fetch(url);
  assert.equal(r.status, 404); assert.doesNotMatch(await r.text(), /SEGREDO/);
});

test('giving up midway in 200 MB: does not load it whole, closes the file and keeps answering', async (t) => {
  const tamanho = 200 * 1024 * 1024;
  const { url, caminho, envios } = await subir(t, { tamanho });
  const abertos = () => readdirSync('/proc/self/fd').filter((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`) === caminho; } catch { return false; } }).length;
  const antes = process.memoryUsage().arrayBuffers;
  await new Promise((ok, falha) => {
    const pedido = get(url, (r) => r.once('data', () => {
      r.pause();
      setTimeout(() => {
        try {
          assert.equal(r.headers['content-length'], String(tamanho));
          assert.ok(process.memoryUsage().arrayBuffers - antes < 50 * 1024 * 1024, 'the video was loaded whole');
          if (existsSync('/proc/self/fd')) assert.equal(abertos(), 1);
          ok();
        } catch (e) { falha(e); }
        pedido.destroy();
      }, 200);
    }));
    pedido.on('error', () => {});
  });
  await envios[0]; // giving up is not an error
  if (existsSync('/proc/self/fd')) assert.equal(abertos(), 0);
  const depois = await comRange(url, 'bytes=0-3');
  assert.deepEqual([depois.status, await depois.text()], [206, '0123']);
});
