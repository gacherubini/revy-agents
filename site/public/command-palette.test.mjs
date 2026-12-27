import test from 'node:test';
import assert from 'node:assert/strict';
import { findPlaces } from './command-palette.mjs';

const PLACES = ['Revy', 'Finanças', 'Dev sem esteira', 'Equipe', 'Conexões', 'Mapa', 'Meu perfil', 'Memória', 'Tela'].map((name) => ({ name }));
const find = (typed) => findPlaces(PLACES, typed).map((p) => p.name);

test('go to: with nothing typed, every place in the order of the sidebar', () => {
  assert.deepEqual(find(''), PLACES.map((p) => p.name));
  assert.deepEqual(find('  '), PLACES.map((p) => p.name));
});

test('go to: accents and capitals do not matter', () => {
  assert.deepEqual(find('financas'), ['Finanças']);
  assert.deepEqual(find('CONEXÕES'), ['Conexões']);
});

test('go to: names that start with it first, then names with a word that does, then the rest', () => {
  assert.deepEqual(find('e'), ['Equipe', 'Dev sem esteira', 'Revy', 'Conexões', 'Meu perfil', 'Memória', 'Tela']);
  assert.deepEqual(find('per'), ['Meu perfil']);
});

test('go to: every word has to be there, in any order', () => {
  assert.deepEqual(find('esteira dev'), ['Dev sem esteira']);
  assert.deepEqual(find('dev mapa'), []);
});
