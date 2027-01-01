// Turning the local transcription on and off from Settings › Audio, and the chat microphone that uses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { moduloLigado } from '../../ops/common/client.mjs';
import { FILES, localTranscriptionOn, modelFolder } from '../../ops/transcription/model.mjs';
import { createLocalTranscription } from './local-transcription.mjs';
import { MAX_AUDIO_BYTES, transcrever } from './transcription.mjs';

const ON = { modulos: { localTranscription: true } };
// Files of the right size and nothing inside: the disk keeps them empty.
function pretendModel(raiz) {
  mkdirSync(modelFolder(raiz), { recursive: true });
  for (const f of FILES) { writeFileSync(join(modelFolder(raiz), f.name), ''); truncateSync(join(modelFolder(raiz), f.name), f.bytes); }
}
function workspace(t, { client = { modulos: { fila: true }, nome: 'x' }, model = false } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'local-transcription-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(raiz, 'config')); writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify(client));
  if (model) pretendModel(raiz);
  return raiz;
}
const client = (raiz) => JSON.parse(readFileSync(join(raiz, 'config', 'cliente.json'), 'utf8'));
function build(raiz, options = {}) {
  const calls = [];
  const made = createLocalTranscription({ raiz, regenerate: async () => { calls.push(['regenerate', moduloLigado('localTranscription', raiz)]); }, commit: async (files) => { calls.push(['commit', ...files]); },
    download: async (r) => { calls.push(['download']); pretendModel(r); }, attempt: async () => { calls.push(['attempt']); }, ...options });
  return Object.assign(made, { calls });
}

test('turning on downloads, tries it and only then changes the config; turning off undoes everything', async (t) => {
  const raiz = workspace(t), it = build(raiz);
  assert.equal(it.status().on, false);
  assert.equal(it.turnOn().job.step, 'downloading');
  it.turnOn(); // a second click doesn't start another
  await it.ended();
  assert.deepEqual(it.calls, [['download'], ['attempt'], ['regenerate', true], ['commit', 'config/cliente.json']]);
  assert.equal(it.status().on, true); assert.equal(it.status().job, undefined);
  assert.deepEqual(client(raiz), { modulos: { fila: true, localTranscription: true }, nome: 'x' });
  await it.turnOff();
  assert.deepEqual(it.calls.slice(4), [['regenerate', false], ['commit', 'config/cliente.json']]);
  assert.equal(existsSync(modelFolder(raiz)), false); assert.equal(it.status().on, false);
});

test('a failure says why, changes nothing and can be tried again', async (t) => {
  const failing = (code) => async () => { throw Object.assign(new Error('x'), { code }); };
  for (const [options, sentence] of [[{ download: failing('no-space') }, /espaço no disco/], [{ download: failing('mismatch') }, /diferente do esperado/], [{ attempt: failing('engine') }, /não funciona neste computador/], [{ attempt: failing('memory') }, /falta memória/],
    [{ attempt: failing('toString') }, /não funciona/], [{ regenerate: failing() }, /Não consegui salvar/]]) {
    const raiz = workspace(t), it = build(raiz, options);
    it.turnOn(); await it.ended();
    assert.match(it.status().failure, sentence); assert.equal(it.status().on, false); assert.notEqual(client(raiz).modulos.localTranscription, true);
    // What doesn't work may be a damaged file: it goes, and the next try downloads it again. Without memory the file is fine.
    if (options.attempt) assert.equal(existsSync(modelFolder(raiz)), /memória/.test(it.status().failure));
  }
});

test('cancelling in the middle stops the download and cleans up', async (t) => {
  const raiz = workspace(t);
  const it = build(raiz, { download: (r, { signal }) => { mkdirSync(modelFolder(r), { recursive: true }); return new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('cancelled')))); } });
  it.turnOn();
  const after = await it.turnOff();
  assert.deepEqual([after.on, after.job, after.failure], [false, undefined, undefined]);
  assert.equal(existsSync(modelFolder(raiz)), false); assert.deepEqual(it.calls, []);
});

test('turning off that cannot be saved keeps it on, with the model', async (t) => {
  const raiz = workspace(t, { client: ON, model: true }), it = build(raiz, { regenerate: async () => { throw new Error('invalid config'); } });
  await assert.rejects(it.turnOff(), { status: 500 });
  assert.equal(localTranscriptionOn(raiz), true);
});

test('files that do not open never turn it on: the real worker tries them', async (t) => {
  const raiz = workspace(t); // files of zeros: neither opens
  const it = createLocalTranscription({ raiz, regenerate: async () => {}, download: async (r) => pretendModel(r) });
  it.turnOn(); await it.ended();
  assert.equal(it.status().on, false); assert.ok(it.status().failure);
});

test('a click on turning on while it is being turned off starts nothing', async (t) => {
  let go; const saved = new Promise((r) => { go = r; });
  const raiz = workspace(t, { client: ON, model: true }), it = build(raiz, { regenerate: () => saved });
  const off = it.turnOff();
  assert.equal(it.turnOn().job, undefined);
  go(); await off;
  assert.equal(moduloLigado('localTranscription', raiz), false); assert.equal(existsSync(modelFolder(raiz)), false); assert.deepEqual(it.calls, [['commit', 'config/cliente.json']]);
});

test('the model that could not be deleted goes on the next start, and so does a download cut short', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs a folder that refuses' }, async (t) => {
  const raiz = workspace(t, { client: ON, model: true }), folder = modelFolder(raiz), it = build(raiz);
  chmodSync(folder, 0o500);
  await assert.rejects(it.turnOff(), { status: 500, message: /desligada, mas não consegui apagar/ });
  assert.equal(it.status().on, false); assert.equal(existsSync(folder), true);
  chmodSync(folder, 0o700);
  build(raiz);
  for (let i = 0; i < 50 && existsSync(folder); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(existsSync(folder), false);
  const other = workspace(t, { model: true });
  writeFileSync(join(modelFolder(other), 'speech.gguf.part'), 'half');
  build(other);
  assert.deepEqual(readdirSync(modelFolder(other)).sort(), FILES.map((f) => f.name).sort());
});

test('the microphone: only with it on, only WAV, and the text comes back clean', async (t) => {
  const raiz = workspace(t, { client: ON, model: true }), heard = [], audio = (n = 2048) => Buffer.alloc(n, 7).toString('base64');
  const say = (answer, { base64 = audio(), tipo = 'audio/wav', where = raiz } = {}) => transcrever({ base64, tipo }, { raiz: where, local: async (r, bytes) => { heard.push([r, bytes.length]); if (answer instanceof Error) throw answer; return answer; } });
  assert.equal(await say(' bom\n dia '), 'bom dia');
  assert.equal((await say('a'.repeat(9000))).length, 4000);
  assert.deepEqual(heard.splice(0), [[raiz, 2048], [raiz, 2048]]);
  await assert.rejects(say('  '), { status: 422, message: 'Não entendi o áudio. Grave de novo ou escreva.' });
  await assert.rejects(say(Object.assign(new Error('memory'), { status: 503 })), { status: 503, message: 'memory' });
  heard.length = 0;
  for (const [change, status, message] of [[{ where: workspace(t) }, 503, 'A conversa por áudio ainda não foi ligada.'], [{ tipo: 'audio/webm' }, 400, 'Formato de áudio não aceito.'], [{ tipo: null }, 400, 'Formato de áudio não aceito.'],
    [{ base64: 'não é base64!' }, 400, 'Áudio inválido.'], [{ base64: { a: 1 } }, 400, 'Áudio inválido.'], [{ base64: audio(100) }, 400, 'Áudio curto demais. Grave de novo.'], [{ base64: audio(MAX_AUDIO_BYTES + 1) }, 413, 'Áudio longo demais. Grave até 2 minutos.']]) {
    await assert.rejects(say('x', change), { status, message });
  }
  assert.deepEqual(heard, []);
});

test('routes: they ask for an owner\'s session and the page\'s token, and the page shows the microphone', async (t) => {
  const { criarServidor } = await import('./server.mjs');
  const { definirSenha } = await import('../../ops/people/password.mjs');
  const { emMemoria } = await import('../../ops/approval/autonomy-database.mjs');
  const raiz = workspace(t, { client: { modulos: { ...ON.modulos, pessoas: true } }, model: true }), asked = [];
  mkdirSync(dirname(arquivoPessoas(raiz)), { recursive: true });
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true }, bia: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-de-teste-123');
  const transcription = { status: () => ({ on: true }), turnOn: () => { asked.push('on'); return { on: true }; }, turnOff: async () => { asked.push('off'); return { on: false }; } };
  const s = criarServidor({ raiz, senha: 'x', env: {}, transcription, autonomia: emMemoria(), buscar: async () => { throw new Error('no network in the test'); } });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { s.closeAllConnections(); s.close(r); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const enter = async (usuario) => {
    const r = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha: 'senha-de-teste-123' }) });
    const cookie = r.headers.get('set-cookie').split(';')[0], agent = await (await fetch(`${url}/api/agente`, { headers: { cookie } })).json();
    return { agent, get: () => fetch(`${url}/api/transcription`, { headers: { cookie } }), post: (what, csrf = agent.csrf) => fetch(`${url}/api/transcription/${what}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: '{}' }) };
  };
  const ana = await enter('ana');
  assert.equal(ana.agent.audio, true);
  assert.deepEqual(await (await ana.get()).json(), { on: true });
  assert.equal((await ana.post('on', 'wrong')).status, 403);
  assert.deepEqual(asked, []);
  assert.equal((await ana.post('on')).status, 200); assert.equal((await ana.post('off')).status, 200);
  // Who stops being an owner loses the session with it, and without one nothing answers.
  const nobody = await fetch(`${url}/api/transcription/on`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.ok([302, 303, 401, 403].includes(nobody.status), String(nobody.status));
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: {}, bia: { dono: true } }));
  for (const r of [await ana.get(), await ana.post('on'), await ana.post('off')]) assert.ok([401, 403].includes(r.status), String(r.status));
  assert.deepEqual(asked, ['on', 'off']);
});
