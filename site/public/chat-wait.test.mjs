import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoDaOutra, horaDaVolta, podeEsperarAte, textoDaEspera } from './chat-wait.mjs';
import en from './languages/en.mjs';

const volta = Date.UTC(2026, 11, 29, 19, 0); // 16h in São Paulo

test('the reset hour is written like the limit sentence', () => {
  assert.equal(horaDaVolta(volta, { fuso: 'America/Sao_Paulo' }), '29 dez, 16h');
  assert.equal(horaDaVolta(volta + 30 * 60_000, { fuso: 'America/Sao_Paulo' }), '29 dez, 16h30');
  assert.equal(horaDaVolta(volta, { idioma: 'en', fuso: 'America/Sao_Paulo' }), 'Dec 29, 4:00 PM');
});

test('the button shows only with a reset time still ahead', () => {
  assert.equal(podeEsperarAte({ voltaEm: volta }, volta - 1), volta);
  assert.equal(podeEsperarAte({ voltaEm: volta }, volta), null, 'the time passed');
  assert.equal(podeEsperarAte({ motivo: 'O Claude bateu o limite.' }, 0), null, 'without a reset time, no button');
  assert.equal(podeEsperarAte(null), null);
});

test('the banner says until when, and when the limit was still on', () => {
  assert.equal(textoDaEspera({}, '29 dez, 16h'), 'Esperando até 29 dez, 16h para mandar sua mensagem de novo. Uma mensagem nova cancela.');
  assert.equal(textoDaEspera({ deNovo: true }, '29 dez, 16h'), 'O limite ainda vale; espero até 29 dez, 16h. Uma mensagem nova cancela.');
  assert.match(avisoDaOutra('Contrato do aluguel'), /^A conversa Contrato do aluguel já está esperando/);
});

test('every wait text has its English', () => {
  for (const k of ['Continuar quando voltar', 'Cancelar', 'Esperar nesta', 'Agora não',
    'Esperando até {0} para mandar sua mensagem de novo. Uma mensagem nova cancela.',
    'O limite ainda vale; espero até {0}. Uma mensagem nova cancela.',
    'A conversa {0} já está esperando o limite voltar. Só uma conversa espera por vez: se esta esperar, aquela para de esperar.',
    'Outra conversa já está esperando o limite voltar. Só uma conversa espera por vez: se esta esperar, aquela para de esperar.']) assert.ok(en[k], k);
});

test('horaCurta: the short hour of the sidebar row', async () => {
  const { horaCurta } = await import('./chat-wait.mjs');
  const fuso = 'America/Sao_Paulo';
  assert.equal(horaCurta(Date.UTC(2026, 11, 29, 19, 0), { fuso }), '16h');
  assert.equal(horaCurta(Date.UTC(2026, 11, 29, 19, 30), { fuso }), '16h30');
  assert.equal(horaCurta(Date.UTC(2026, 11, 29, 19, 0), { idioma: 'en', fuso }), '4 PM');
});
