import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JANELA, abrirJanela, emendar, semRepetir } from './chat-window.mjs';

const m = (mid, texto = `m${mid}`) => ({ role: mid % 2 ? 'user' : 'assistant', texto, ...(mid != null && { mid }) });
const faixa = (de, ate) => Array.from({ length: ate - de }, (_, k) => m(de + k));
const mids = (l) => l.map((x) => x.mid ?? x.texto);

test('a conversation opens with its newest 50; a short one whole', () => {
  assert.equal(JANELA, 50);
  const longa = abrirJanela(faixa(1, 101));
  assert.deepEqual(mids(longa.mensagens), mids(faixa(51, 101)));
  assert.equal(longa.maisAntigas, true);
  assert.deepEqual(abrirJanela(faixa(1, 51)), { mensagens: faixa(1, 51), maisAntigas: false });
  // Without the cursor at the cut (messages written here, not read back yet): nothing to ask older by, so it opens whole.
  const locais = [...faixa(1, 21), ...Array.from({ length: 60 }, (_, k) => m(null, `local ${k}`))];
  assert.deepEqual(abrirJanela(locais), { mensagens: locais, maisAntigas: false });
});

test('a fresher read of the end keeps the older ones the screen loaded', () => {
  // The screen scrolled up to m1; the server's list now has m101..m200 plus a new exchange.
  const tela = faixa(1, 201), lista = faixa(101, 203);
  assert.deepEqual(mids(emendar(tela, lista)), mids(faixa(1, 203)));
});

test('the window inside the list: the list wins from where the window starts', () => {
  const lista = faixa(101, 201), tela = faixa(151, 201);
  assert.deepEqual(mids(emendar(tela, [...lista, m(201)])), mids(faixa(151, 202)));
  // Saving: the list copy keeps the older ones it had, the window's end counts.
  const mudada = [...faixa(151, 200), { ...m(200), texto: 'editada' }, { role: 'user', texto: 'nova' }];
  const salva = emendar(lista, mudada);
  assert.deepEqual(mids(salva), [...mids(faixa(101, 200)), 200, 'nova']);
  assert.equal(salva.at(-2).texto, 'editada');
});

test('messages written here without mid are replaced by the read that has them; one removed leaves', () => {
  const tela = [...faixa(1, 11), { role: 'user', texto: 'oi' }, { role: 'assistant', texto: 'olá' }];
  assert.deepEqual(mids(emendar(tela, [...faixa(5, 11), m(11, 'oi'), m(12, 'olá')])), mids([...faixa(1, 11), m(11), m(12)]));
  assert.deepEqual(mids(emendar(faixa(1, 11), faixa(1, 10).filter((x) => x.mid !== 4))), mids(faixa(1, 10).filter((x) => x.mid !== 4)));
});

test('nothing in common (no mids yet, or more than a list came): the fresher read counts', () => {
  const locais = [{ role: 'user', texto: 'a' }, { role: 'assistant', texto: 'b' }];
  assert.deepEqual(emendar(locais, faixa(1, 3)), faixa(1, 3));
  assert.deepEqual(emendar(faixa(1, 51), faixa(300, 400)), faixa(300, 400));
});

test('a page only adds the messages the screen does not have', () => {
  assert.deepEqual(mids(semRepetir(faixa(40, 60), faixa(50, 70))), mids(faixa(40, 50)));
  assert.deepEqual(semRepetir([], faixa(1, 3)), []);
});
