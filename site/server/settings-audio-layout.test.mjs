// The Audio tab of Settings in the browser, with the real server and an invented download, and the recording the chat turns into WAV.
// FOTOS=<folder> keeps screenshots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { emMemoria } from '../../ops/approval/autonomy-database.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { findChrome } from '../../ops/files/files.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { TOTAL_BYTES } from '../../ops/transcription/model.mjs';
import { RATE, toPcm } from '../../ops/transcription/pcm.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), opts = { skip: CHROME ? false : 'no Chrome on this machine' };
const PASSWORD = 'senha-da-ana-123', OFF = { on: false, bytes: TOTAL_BYTES };
let browser;
test.after(async () => { await browser?.close(); });

// `now` is what the server answers; each click takes the next state of `after`.
async function open(t, { now = OFF, after = {}, width = 1280, theme = 'dark', language = null, audio, page = '/ajustes#audio', ready = '.au-estado' } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'audio-screen-')), at = { now, asked: [] };
  for (const d of ['config', 'estado']) mkdirSync(join(raiz, d));
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ local: true, modulos: { pessoas: true }, ...(language && { idioma: language }) }));
  writeFileSync(join(raiz, '.env'), '');
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  definirSenha(raiz, 'ana', PASSWORD);
  const press = (what) => () => { at.asked.push(what); if (after[what] instanceof Error) throw after[what]; return (at.now = after[what]); };
  const s = criarServidor({ raiz, senha: 'x', env: {}, autonomia: emMemoria(), sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, transcription: { status: () => at.now, turnOn: press('on'), turnOff: press('off') }, ...(audio && { audio }), buscar: async () => { throw new Error('no network in the test'); } });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entered = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: PASSWORD }) });
  const [name, value] = entered.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block', permissions: ['microphone'] });
  t.after(async () => { await ctx.close(); s.closeAllConnections(); await new Promise((r) => s.close(r)); rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  await ctx.addCookies([{ name, value, url }]);
  await ctx.addInitScript((tm) => { try { localStorage.setItem('revy-tema', tm); } catch { /* about:blank */ } }, theme);
  const p = await ctx.newPage(); p.problems = [];
  p.on('pageerror', (x) => p.problems.push(x.message));
  await p.goto(url + page);
  await p.locator(ready).waitFor({ timeout: 8000 });
  return Object.assign(p, { at });
}
const button = (p, name) => p.getByRole('button', { name, exact: true });
const state = (p, text) => p.locator('.au-estado', { hasText: text }).waitFor({ timeout: 8000 });
const photo = async (p, name) => { if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${name}.png`) }); };
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('off, downloading, trying, on and off again, following the server by itself', opts, async (t) => {
  const p = await open(t, { after: { on: { ...OFF, job: { step: 'downloading', done: TOTAL_BYTES * 0.45 } }, off: OFF } });
  await state(p, 'Desligada. Os agentes não entendem áudio.'); await photo(p, 'audio-off');
  await button(p, 'Baixar e ligar (320,4 MB)').click();
  await state(p, 'Baixando: 45%'); await photo(p, 'audio-downloading');
  const bar = await p.locator('.aj-barra').evaluate((b) => b.firstElementChild.getBoundingClientRect().width / b.getBoundingClientRect().width);
  assert.ok(Math.abs(bar - 0.45) < 0.02, String(bar));
  assert.ok(await button(p, 'Cancelar').evaluate((b) => b === document.activeElement), 'the keyboard stays on the button');
  p.at.now = { ...OFF, job: { step: 'trying', done: TOTAL_BYTES } }; await state(p, 'Testando neste computador');
  p.at.now = { ...OFF, on: true }; await state(p, 'Ligada'); await photo(p, 'audio-on');
  await button(p, 'Desligar e apagar').click();
  await state(p, 'Desligada. Os agentes não entendem áudio.');
  assert.deepEqual(p.at.asked, ['on', 'off']); assert.deepEqual(p.problems, []);
});

test('a failure is told on the screen, in both languages', opts, async (t) => {
  const failure = 'Falta espaço no disco para baixar o modelo. Libere espaço e tente de novo.';
  const p = await open(t, { now: { ...OFF, failure }, width: 390, theme: 'light' });
  await state(p, failure); await state(p, 'Desligada. Os agentes não entendem áudio.'); await photo(p, 'audio-failure-phone');
  assert.ok(await overflow(p) <= 0);
  const en = await open(t, { now: { ...OFF, failure }, language: 'en' });
  await state(en, "There isn't enough disk space"); await state(en, "The agents don't understand audio"); await photo(en, 'audio-failure-en');
  assert.deepEqual([...p.problems, ...en.problems], []);
});

test('a refused click gives the button back', opts, async (t) => {
  const p = await open(t, { now: { ...OFF, on: true }, after: { off: Object.assign(new Error('Não consegui salvar a mudança. Tente de novo.'), { status: 500 }) } });
  await button(p, 'Desligar e apagar').click();
  await p.getByText('Não consegui salvar a mudança.').waitFor();
  assert.ok(await button(p, 'Desligar e apagar').isEnabled());
});

test('what the browser records becomes the WAV the local transcription reads', opts, async (t) => {
  const p = await open(t);
  const base64 = await p.evaluate(async () => {
    const { toWav } = await import('/audio-wav.mjs');
    const sound = new AudioContext(), tone = sound.createOscillator(), out = sound.createMediaStreamDestination();
    tone.frequency.value = 440; tone.connect(out); tone.start();
    const recorder = new MediaRecorder(out.stream, { audioBitsPerSecond: 24000 }), parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const ended = new Promise((r) => { recorder.onstop = r; });
    recorder.start(); await new Promise((r) => setTimeout(r, 1000)); recorder.stop(); await ended;
    const bytes = new Uint8Array(await (await toWav(new Blob(parts, { type: recorder.mimeType }))).arrayBuffer());
    let s = ''; for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  const pcm = await toPcm(Buffer.from(base64, 'base64')), middle = pcm.subarray(pcm.length / 4, pcm.length * 3 / 4);
  let waves = 0;
  for (let i = 1; i < middle.length; i++) if (middle[i - 1] < 0 && middle[i] >= 0) waves++;
  assert.ok(pcm.length > RATE / 2, `${pcm.length} samples`);
  assert.ok(Math.abs(waves / (middle.length / RATE) - 440) < 25, `${waves / (middle.length / RATE)} Hz`);
});

test('the chat microphone sends the recording as WAV and the text goes to the field', opts, async (t) => {
  const kinds = [];
  const transcrever = async ({ base64, tipo }) => { kinds.push(tipo); return `audio de ${(await toPcm(Buffer.from(base64, 'base64'))).length > RATE / 4 ? 'verdade' : 'nada'}`; };
  const p = await open(t, { audio: { ligado: () => true, transcrever }, page: '/conversa', ready: '#gravar:not([hidden])' });
  for (const text of ['audio de verdade', 'audio de verdade audio de verdade']) {
    await p.click('#gravar'); await p.locator('#gravar.gravando').waitFor(); await p.waitForTimeout(900); await p.click('#gravar');
    await p.waitForFunction((x) => document.getElementById('pedido').value === x, text, { timeout: 8000 });
  }
  assert.deepEqual(kinds, ['audio/wav', 'audio/wav']);
  // What a computer that closed the microphone to the app gives: a recording like any other, with no sound in it.
  await p.evaluate(() => { 
    navigator.mediaDevices.getUserMedia = async () => {
      const sound = new AudioContext(), tone = sound.createOscillator(), mute = sound.createGain(), out = sound.createMediaStreamDestination();
      mute.gain.value = 0; tone.connect(mute).connect(out); tone.start();
      return out.stream;
    };
  });
  await p.click('#gravar'); await p.locator('#gravar.gravando').waitFor(); await p.waitForTimeout(900); await p.click('#gravar');
  await p.getByText('O microfone só gravou silêncio.').waitFor({ timeout: 8000 });
  assert.equal(kinds.length, 2, 'silence is not sent to be transcribed');
  assert.deepEqual(p.problems, []);
});
