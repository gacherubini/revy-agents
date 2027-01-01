// Turning the local transcription on and off from Settings › Audio, and the chat microphone that uses it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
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

test('routes: only the owner, and the page shows the microphone', async (t) => {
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
  // Who stops being an owner loses the session with it.
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: {}, bia: { dono: true } }));
  for (const r of [await ana.get(), await ana.post('on'), await ana.post('off')]) assert.ok([401, 403].includes(r.status), String(r.status));
  assert.deepEqual(asked, ['on', 'off']);
});
