import { test } from 'node:test';
import assert from 'node:assert/strict';
import { respondeu } from './reply-arrived.mjs';

const u = (texto, mid) => ({ role: 'user', texto, ...(mid && { mid }) });
const a = (texto, mid) => ({ role: 'assistant', texto, ...(mid && { mid }) });
// `n` stored messages with mids from `de`, question and answer in turns.
const salvas = (n, de = 1) => Array.from({ length: n }, (_, i) => (i % 2 ? a(`r${de + i}`, de + i) : u(`p${de + i}`, de + i)));

test('the answer right after this turn\'s question counts, at the 100 ceiling too', () => {
  // The screen had the last 100 of 150 and added the question; the server now sends the last 100 of 152.
  const local = salvas(100, 51), pergunta = u('e agora?');
  local.push(pergunta);
  const banco = [...salvas(98, 53), u('e agora?', 151), a('Agora o teste.', 152)];
  assert.equal(respondeu(banco, local, pergunta)?.resposta.texto, 'Agora o teste.');
  assert.equal(respondeu(banco, local, pergunta).indice, 98);
});

test('without the answer, nothing arrived, also when the database has the same number of messages', () => {
  const local = salvas(100, 51), pergunta = u('e agora?');
  local.push(pergunta);
  assert.equal(respondeu(salvas(100, 51), local, pergunta), null);
});

test('an old answer to the same repeated text is not the reply', () => {
  const local = [...salvas(96, 1), u('ok', 97), a('Feito.', 98)], pergunta = u('ok');
  local.push(pergunta);
  assert.equal(respondeu([...salvas(96, 1), u('ok', 97), a('Feito.', 98)], local, pergunta), null);
  const banco = [...salvas(96, 1), u('ok', 97), a('Feito.', 98), u('ok', 99), a('De novo.', 100)];
  assert.equal(respondeu(banco, local, pergunta)?.resposta.texto, 'De novo.');
});

test('the question saved but unanswered (agent failed) is not answered', () => {
  const local = salvas(10), pergunta = u('roda');
  local.push(pergunta);
  assert.equal(respondeu([...salvas(10), u('roda', 11)], local, pergunta), null);
});

test('messages this screen sent before, still without mid, count: the repeated one is the second', () => {
  const local = [...salvas(4), u('ok'), a('Um.'), u('ok')], pergunta = local.at(-1);
  const banco = [...salvas(4), u('ok', 5), a('Um.', 6), u('ok', 7), a('Dois.', 8)];
  assert.equal(respondeu(banco, local, pergunta)?.resposta.texto, 'Dois.');
  assert.equal(respondeu(banco.slice(0, 7), local, pergunta), null);
});

test('a new conversation (nothing with mid yet) and a question with its own mid', () => {
  const pergunta = u('oi');
  assert.equal(respondeu([u('oi', 1), a('Olá.', 2)], [pergunta], pergunta)?.resposta.texto, 'Olá.');
  assert.equal(respondeu([u('oi', 1)], [pergunta], pergunta), null);
  const salva = u('oi', 7);
  assert.equal(respondeu([u('oi', 5), a('velha', 6), salva, a('nova', 8)], [salva], salva)?.resposta.texto, 'nova');
});

test('the question marked unanswered in a copy (another object) still counts once', () => {
  const pergunta = u('ok'), local = [...salvas(4), u('ok', 5), a('Um.', 6), { ...pergunta, naoLida: true }];
  assert.equal(respondeu([...salvas(4), u('ok', 5), a('Um.', 6)], local, pergunta), null);
  assert.equal(respondeu([...salvas(4), u('ok', 5), a('Um.', 6), u('ok', 7), a('Dois.', 8)], local, pergunta)?.resposta.texto, 'Dois.');
});

test('the text the server kept differs from the screen\'s: the question by its place after what the screen had', () => {
  const local = salvas(4), pergunta = u('[painel] faz');
  local.push(pergunta);
  assert.equal(respondeu([...salvas(4), u('faz', 5), a('Feito.', 6)], local, pergunta)?.resposta.texto, 'Feito.');
});
