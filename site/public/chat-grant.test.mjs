import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grantSummary } from './chat-grant.mjs';

const t = (numero, x = {}) => ({ numero, titulo: `t${numero}`, estado: 'fazendo', papeis: [{ id: 'dev', nome: 'Dev' }], acao: null, ...x });
const g = (numeros, x = {}) => ({ id: 'g1', concedidaEm: '2026-12-29T21:14:00Z', retidas: {}, pausa: null, tarefas: numeros.map((numero) => ({ numero, titulo: `t${numero}`, estado: 'fazendo' })), ...x });
const only = (f) => { assert.equal(f.groups.length, 1); const [i] = f.groups[0].items; return [i.group, i.state, i.detail, i.role]; };

test('no grant, no button', () => {
  assert.equal(grantSummary(null, []), null);
  assert.equal(grantSummary(undefined, []), null);
});

test('the button counts what is done and with the owner, and shows the faces at work; the list groups the tasks', () => {
  const tarefas = [
    t(45, { estado: 'feito' }),
    t(47, { estado: 'pr-pronta', etapa: 'pr', entregou: 'qa', papeis: [], indoParaMain: true, acao: { tipo: 'pr' } }),
    t(50, { papeis: [{ id: 'reviewer', nome: 'Reviewer' }], progresso: { frase: 'Lendo a mudança' } }),
    t(51, { estado: 'na-fila', papeis: [] }),
    t(52, { estado: 'conferir', etapa: 'qa', papeis: [], acao: { tipo: 'conferir' } }),
    t(53, { papeis: [{ id: 'reviewer', nome: 'Reviewer' }] }),
  ];
  const f = grantSummary(g([45, 47, 50, 51, 52, 53], { tarefas: tarefas.map(({ numero, titulo, estado }) => ({ numero, titulo, estado })) }), tarefas);
  assert.deepEqual([f.done, f.total, f.wait, f.waits], [1, 6, '1 com você', true]);
  assert.deepEqual(f.faces, ['qa', 'reviewer'], 'one face per role');
  assert.deepEqual(f.groups.map((x) => [x.name, ...x.items.map((i) => [i.number, i.state, i.detail, i.role])]), [
    ['Com você', [52, 'No ar', 'falta você conferir', 'qa']],
    ['Andando', [47, 'Indo para a main', '', 'qa'], [50, 'Reviewer', 'lendo a mudança', 'reviewer'], [53, 'Reviewer', '', 'reviewer']],
    ['Na fila', [51, 'Na fila', '', null]],
    ['Prontas', [45, 'Pronta', '', null]],
  ]);
});

test('a task the agent stopped on waits for the owner, and says why', () => {
  const f = grantSummary(g([1, 2], { retidas: { 2: 'repetiu' } }), [t(1, { acao: { tipo: 'aprovar' } }), t(2)]);
  assert.deepEqual([f.waits, f.wait], [true, '1 com você']);
  assert.deepEqual(f.groups.flatMap((x) => x.items.map((i) => [i.number, i.group, i.state, i.detail])), [[2, 'voce', 'Esperando você', 'falhou várias vezes do mesmo jeito'], [1, 'anda', 'Plano para aprovar', '']]);
  assert.equal(grantSummary(g([1, 2], { retidas: { 1: 'achado', 2: 'repetiu' } }), [t(1), t(2)]).wait, '2 com você');
});

test('a task the agent had stopped on, and the owner took on from there, no longer waits for the owner', () => {
  const where = (estado, x = {}) => only(grantSummary(g([1], { retidas: { 1: 'repetiu' }, tarefas: [{ numero: 1, titulo: 't1', estado }] }), [t(1, { estado, ...x })])).slice(0, 2);
  assert.deepEqual(where('feito'), ['pronta', 'Pronta']);
  assert.deepEqual(where('cancelado'), ['cancelada', 'Cancelada']);
  assert.deepEqual(where('pr-pronta', { indoParaMain: true }), ['anda', 'Indo para a main']);
  assert.deepEqual(where('conferir', { acao: { tipo: 'conferir' } }), ['voce', 'No ar']);
  assert.deepEqual(where('pr-pronta', { acao: { tipo: 'pr' } }), ['voce', 'Esperando você']);
});

test('stopped or live, a task is with the owner and says what happened', () => {
  const where = (acao, x = {}) => only(grantSummary(g([1]), [t(1, { acao, ...x })]));
  assert.deepEqual(where({ tipo: 'retomar' }, { estado: 'travou', motivo: 'O teste falhou' }), ['voce', 'Travou', 'O teste falhou', 'dev']);
  assert.deepEqual(where({ tipo: 'retomar', parado: true }, { estado: 'travou', motivo: 'x' }), ['voce', 'Pausada', '', 'dev']);
  assert.deepEqual(where({ tipo: 'decidir' }, { estado: 'travou', motivo: null }), ['voce', 'Esperando você', '', 'dev']);
  assert.deepEqual(where({ tipo: 'comentario' }, { estado: 'pr-pronta', etapa: 'pr', entregou: 'review', papeis: [] }), ['voce', 'Comentário na PR', '', 'reviewer']);
});

test('a canceled task leaves the count', () => {
  const f = grantSummary(g([1, 2], { tarefas: [{ numero: 1, titulo: 'a', estado: 'cancelado' }, { numero: 2, titulo: 'b', estado: 'feito' }] }), []);
  assert.deepEqual([f.done, f.total, f.wait], [1, 1, '']);
});

test('waiting for its turn to test: still moving, but its face is not at work', () => {
  const f = grantSummary(g([1]), [t(1, { espera: { tipo: 'vez', frase: 'Esperando a vez de testar: a #7 está testando' }, progresso: { frase: 'Esperando a vez de testar' } })]);
  assert.deepEqual(only(f), ['anda', 'Dev', 'esperando a vez de testar', 'dev']);
  assert.equal(f.groups[0].items[0].turn, true); assert.deepEqual(f.faces, []);
});

test('paused on the spending cap: all of it waits for the owner', () => {
  const f = grantSummary(g([1], { pausa: 'gasto' }), [t(1)]);
  assert.deepEqual([f.waits, f.wait, f.faces], [true, 'pausado no limite de gasto', []]);
});

test('a task not in the read yet (another page) still shows, by the grant', () => {
  assert.deepEqual(only(grantSummary(g([9]), [])), ['anda', '', '', null]);
});
