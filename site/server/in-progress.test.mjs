import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workInProgress } from './in-progress.mjs';

test('work in progress: replies by agent name and running cards by title', () => {
  const names = { desenvolvedor: { nome: 'Desenvolvedor' }, revy: { nome: 'Revy' } };
  assert.deepEqual(workInProgress({ turns: [{ agente: 'revy' }, {}], cards: [{ numero: 47, agente: 'desenvolvedor', titulo: 'Light app updates' }, { numero: 48, agente: 'sumiu' }], names }), [
    { tipo: 'resposta', quem: 'Revy', o: '' },
    { tipo: 'resposta', quem: 'Revy', o: '' },
    { tipo: 'tarefa', quem: 'Desenvolvedor', o: 'Light app updates' },
    { tipo: 'tarefa', quem: 'sumiu', o: '#48' },
  ]);
  assert.deepEqual(workInProgress({}), []);
});
