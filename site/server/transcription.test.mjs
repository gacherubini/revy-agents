import { test } from 'node:test';
import { dirname } from "node:path";
import assert from 'node:assert/strict';
import { MAX_AUDIO_BYTES, transcrever } from './transcription.mjs';
import { arquivoPessoas } from "../../ops/common/paths.mjs";

// The sentences and the text with the transcription on: local-transcription.test.mjs.
const audio = (bytes = 2048) => Buffer.alloc(bytes, 7).toString('base64');

// Dashboard route: same protection as other write routes, and only text returns.
async function subir(t, audio) {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { criarServidor } = await import('./server.mjs');
  const raiz = mkdtempSync(join(tmpdir(), 'painel-audio-'));
  mkdirSync(dirname(arquivoPessoas(raiz)), { recursive: true });
  writeFileSync(arquivoPessoas(raiz), '{}');
  const s = criarServidor({ raiz, senha: 'x', env: {}, audio, buscar: async () => { throw new Error('sem rede no teste'); } });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => s.close(r)));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entrada = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
  const auth = { cookie: entrada.headers.get('set-cookie').split(';')[0] };
  const inicio = await (await fetch(url + '/api/agente', { headers: auth })).json();
  const post = (corpo, h = { 'x-painel-csrf': inicio.csrf }, sessao = auth) => fetch(url + '/api/agente/audio', { method: 'POST', headers: { ...sessao, 'content-type': 'application/json', ...h }, body: JSON.stringify(corpo) });
  return { inicio, post };
}

test('dashboard: audio route requires session and this dashboard CSRF', async t => {
  const chamadas = [];
  const { post } = await subir(t, { ligado: () => true, transcrever: async (d) => { chamadas.push(d); return 'texto'; } });
  const corpo = { audio: audio(), tipo: 'audio/webm' };
  assert.equal((await post(corpo, { 'x-painel-csrf': 'errado' })).status, 403);
  assert.equal((await post(corpo, undefined, {})).status, 401);
  const csrfCerto = (await subir(t, { ligado: () => true, transcrever: async () => 'x' })).inicio.csrf;
  assert.equal((await post(corpo, { 'x-painel-csrf': csrfCerto })).status, 403);
  assert.deepEqual(chamadas, []);
});

test('dashboard: returns text only, no cache, tells page if audio on', async t => {
  const chamadas = [];
  const { inicio, post } = await subir(t, { ligado: () => true, transcrever: async (d) => { chamadas.push(d); return 'quantas horas hoje'; } });
  assert.equal(inicio.audio, true);
  const r = await post({ audio: audio(), tipo: 'audio/webm' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await r.json(), { texto: 'quantas horas hoje' });
  assert.deepEqual(chamadas, [{ base64: audio(), tipo: 'audio/webm' }]);
  assert.equal((await subir(t, { ligado: () => false, transcrever: async () => '' })).inicio.audio, false);
});

test('dashboard: accepts audio bigger than other routes limit, passes transcription refusal', async t => {
  const tamanhos = [];
  const { post } = await subir(t, { ligado: () => true, transcrever: async (d) => { tamanhos.push(d.base64.length); return transcrever(d, { raiz: '/no-such-workspace' }); } });
  const r = await post({ audio: audio(600 * 1024), tipo: 'audio/webm' });
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { erro: 'A conversa por áudio ainda não foi ligada.' });
  assert.ok(tamanhos[0] > 262144);
  assert.equal((await post({ audio: audio(MAX_AUDIO_BYTES * 2), tipo: 'audio/webm' })).status, 413);
});
