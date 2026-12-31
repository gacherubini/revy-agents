import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bancoDeTeste, semBanco } from '../../ops/tests/database-fixture.mjs';
import { criarEsperas, esperasNoBanco, NA_HORA_OCUPADA, NAO_MANDEI, REINICIOU_NO_ENVIO } from './chat-wait.mjs';
import { esperasNaMemoria as naMemoria } from './chat-wait-fixture.mjs';

const lugares = [['memory', async () => naMemoria()], ['postgres', async (t) => esperasNoBanco(await bancoDeTeste(t, { migrado: true })), semBanco]];
const turno = (conversa, texto = 'faça o relatório') => ({ motor: 'claude-code', dono: 'ana', conversa, texto, anexos: ['planilha.csv'], modelo: 'claude-code', conta: 'pessoal', esforco: 'high', agente: null });
const limite = (voltaEm) => Object.assign(new Error('O Claude bateu o limite semanal da assinatura. Até lá, troque o modelo da conversa.'), { status: 429, ...(voltaEm !== undefined && { voltaEm }) });

function montar(guardadas, { rodar = async () => ({ mensagem: 'pronto' }) } = {}) {
  let agora = 1_000_000;
  const enviadas = [], gravadas = [], notas = [];
  const esperas = criarEsperas({
    guardadas, agora: () => agora,
    rodar: async (t) => { enviadas.push(t); return rodar(t); },
    gravar: async (t, r) => { gravadas.push([t.conversa, r.mensagem]); },
    anotar: async (t, nota) => { notas.push([t.conversa, nota]); },
  });
  return { esperas, enviadas, gravadas, notas, andar: (ms) => { agora += ms; }, agora: () => agora };
}

for (const [onde, abrir, skip] of lugares) {
  test(`${onde}: the wait keeps the same message and sends it once when the time comes`, { skip }, async (t) => {
    const m = montar(await abrir(t)), a = randomUUID();
    assert.deepEqual(await m.esperas.pedir({ pessoa: 'ana', conversa: a, retomarEm: m.agora() + 60_000, turno: turno(a) }), {});
    assert.deepEqual(await m.esperas.daConversa('ana', a), { retomarEm: m.agora() + 60_000, deNovo: false });
    await m.esperas.tique();
    assert.equal(m.enviadas.length, 0, 'before the time nothing goes');
    m.andar(60_000);
    await Promise.all([m.esperas.tique(), m.esperas.tique()]);
    assert.deepEqual(m.enviadas, [turno(a)], 'the same text and attachments, once');
    assert.deepEqual(m.gravadas, [[a, 'pronto']]);
    assert.equal(await m.esperas.daConversa('ana', a), null);
    await m.esperas.tique();
    assert.equal(m.enviadas.length, 1);
  });

  test(`${onde}: limit still on waits for the new time; without one, the wait ends with the limit sentence`, { skip }, async (t) => {
    const guardadas = await abrir(t), a = randomUUID();
    let proxima = null;
    const m = montar(guardadas, { rodar: async () => { throw limite(proxima); } });
    await m.esperas.pedir({ pessoa: 'ana', conversa: a, retomarEm: m.agora(), turno: turno(a) });
    proxima = m.agora() + 3_600_000;
    await m.esperas.tique();
    assert.deepEqual(await m.esperas.daConversa('ana', a), { retomarEm: proxima, deNovo: true });
    assert.deepEqual(m.notas, []);
    m.andar(3_600_000);
    proxima = undefined;
    await m.esperas.tique();
    assert.equal(await m.esperas.daConversa('ana', a), null);
    assert.deepEqual(m.notas, [[a, limite().message]]);
    assert.equal(m.enviadas.length, 2);
  });

  test(`${onde}: a send cut by a restart is never sent again and the chat says so`, { skip }, async (t) => {
    const guardadas = await abrir(t), a = randomUUID(), b = randomUUID();
    // The first dashboard takes the wait and dies before finishing.
    const morreu = montar(guardadas, { rodar: () => new Promise(() => {}) });
    await morreu.esperas.pedir({ pessoa: 'ana', conversa: a, retomarEm: morreu.agora(), turno: turno(a) });
    morreu.esperas.tique();
    await new Promise((ok) => setTimeout(ok, 50));
    await guardadas.pedir({ pessoa: 'bia', conversa: b, retomarEm: morreu.agora() - 1, turno: { ...turno(b), dono: 'bia' } });
    const nova = montar(guardadas);
    await nova.esperas.recuperar();
    assert.deepEqual(nova.notas, [[a, REINICIOU_NO_ENVIO]]);
    await nova.esperas.tique();
    assert.deepEqual(nova.enviadas.map((x) => x.conversa), [b], 'the one still waiting goes on the first tick');
  });

  test(`${onde}: one waiting chat per person; asking again in another needs replacing`, { skip }, async (t) => {
    const m = montar(await abrir(t)), a = randomUUID(), b = randomUUID(), c = randomUUID();
    await m.esperas.pedir({ pessoa: 'ana', conversa: a, retomarEm: 5, turno: turno(a) });
    assert.deepEqual(await m.esperas.pedir({ pessoa: 'ana', conversa: b, retomarEm: 7, turno: turno(b) }), { outra: { conversa: a, retomarEm: 5 } });
    assert.equal(await m.esperas.daConversa('ana', b), null);
    assert.deepEqual(await m.esperas.pedir({ pessoa: 'ana', conversa: b, retomarEm: 7, turno: turno(b), substituir: true }), { deixou: a });
    assert.equal(await m.esperas.daConversa('ana', a), null);
    assert.deepEqual(await m.esperas.pedir({ pessoa: 'bia', conversa: c, retomarEm: 9, turno: turno(c) }), {}, 'another person waits on her own');
    await m.esperas.cancelar('bia', b);
    assert.notEqual(await m.esperas.daConversa('ana', b), null, 'another person does not cancel it');
    await m.esperas.cancelar('ana', b);
    assert.equal(await m.esperas.daConversa('ana', b), null);
  });
}

test('busy chat or another failure at the time ends the wait with a note and nothing sent blind', async () => {
  const a = randomUUID(), b = randomUUID();
  const falhas = { [a]: Object.assign(new Error('Esta conversa ainda está respondendo.'), { status: 503, codigo: 'chat-busy' }), [b]: Object.assign(new Error('Conta do Claude desconhecida.'), { status: 400 }) };
  const m = montar(naMemoria(), { rodar: async (t) => { throw falhas[t.conversa]; } });
  await m.esperas.pedir({ pessoa: 'ana', conversa: a, retomarEm: 0, turno: turno(a) });
  await m.esperas.tique();
  await m.esperas.pedir({ pessoa: 'ana', conversa: b, retomarEm: 0, turno: turno(b) });
  await m.esperas.tique();
  assert.deepEqual(m.notas, [[a, NA_HORA_OCUPADA], [b, NAO_MANDEI('Conta do Claude desconhecida.')]]);
  assert.equal(await m.esperas.daConversa('ana', a), null);
  assert.equal(await m.esperas.daConversa('ana', b), null);
});

test('a reset time that already passed waits at least a minute before trying again', async () => {
  const a = randomUUID();
  const m = montar(naMemoria(), { rodar: async () => { throw limite(0); } });
  await m.esperas.pedir({ pessoa: 'ana', conversa: a, retomarEm: 0, turno: turno(a) });
  await m.esperas.tique();
  assert.equal((await m.esperas.daConversa('ana', a)).retomarEm, m.agora() + 60_000);
});
