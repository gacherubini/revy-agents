import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faixaDoCuidado } from './chat-grant-strip.mjs';

const t = (numero, x = {}) => ({ numero, titulo: `t${numero}`, estado: 'fazendo', papeis: [{ id: 'dev', nome: 'Dev' }], acao: null, ...x });
const g = (numeros, x = {}) => ({ id: 'g1', concedidaEm: '2026-12-29T21:14:00Z', retidas: {}, pausa: null, tarefas: numeros.map((numero) => ({ numero, titulo: `t${numero}`, estado: 'fazendo' })), ...x });

test('no grant, no strip', () => {
  assert.equal(faixaDoCuidado(null, []), null);
  assert.equal(faixaDoCuidado(undefined, []), null);
});

test('the strip names the tasks, and each one says where it is', () => {
  const tarefas = [
    t(45, { estado: 'feito' }),
    t(47, { estado: 'pr-pronta', indoParaMain: true, pr: 'https://github.com/acme/x/pull/321' }),
    t(50, { papeis: [{ id: 'reviewer', nome: 'Reviewer' }] }),
  ];
  const f = faixaDoCuidado(g([45, 47, 50], { tarefas: [{ numero: 45, titulo: 'Main', estado: 'feito' }, { numero: 47, titulo: 'Fotos', estado: 'pr-pronta' }, { numero: 50, titulo: 'Conta', estado: 'fazendo' }] }), tarefas);
  assert.equal(f.titulo, 'Cuidando de #45, #47 e #50');
  assert.equal(f.curto, 'Cuidando de 3 tarefas');
  assert.equal(f.espera, false);
  assert.equal(f.sub, 'até entrarem na main e serem testadas');
  assert.deepEqual(f.itens.map((x) => [x.numero, x.titulo, x.detalhe, x.estado, x.ponto]), [
    [45, 'Main', '', 'Pronta', 'ok'],
    [47, 'Fotos', 'PR #321', 'Indo para a main', 'vai'],
    [50, 'Conta', '', 'Reviewer', ''],
  ]);
});

test('one task: its own words, no plural', () => {
  assert.equal(faixaDoCuidado(g([7]), [t(7)]).curto, 'Cuidando de 1 tarefa');
  assert.equal(faixaDoCuidado(g([7]), [t(7)]).titulo, 'Cuidando de #7');
});

test('a task the agent stopped on waits for the owner, and the strip says so', () => {
  const f = faixaDoCuidado(g([1, 2], { retidas: { 2: 'repetiu' } }), [t(1, { acao: { tipo: 'aprovar' } }), t(2)]);
  assert.equal(f.espera, true);
  assert.equal(f.sub, '1 espera você');
  assert.deepEqual(f.itens.map((x) => [x.estado, x.ponto]), [['Plano para aprovar', ''], ['Esperando você', 'warn']]);
  assert.equal(faixaDoCuidado(g([1, 2], { retidas: { 1: 'achado', 2: 'repetiu' } }), [t(1), t(2)]).sub, '2 esperam você');
});

test('a task the agent had stopped on, and the owner took on from there, no longer waits for the owner', () => {
  const where = (estado, x = {}) => { const f = faixaDoCuidado(g([1, 2], { retidas: { 1: 'repetiu' }, tarefas: [{ numero: 1, titulo: 't1', estado }, { numero: 2, titulo: 't2', estado: 'fazendo' }] }), [t(1, { estado, ...x }), t(2)]); return [f.itens[0].estado, f.itens[0].ponto, f.espera]; };
  assert.deepEqual(where('feito'), ['Pronta', 'ok', false]);
  assert.deepEqual(where('cancelado'), ['Cancelada', '', false]);
  assert.deepEqual(where('pr-pronta', { indoParaMain: true }), ['Indo para a main', 'vai', false]);
  assert.deepEqual(where('conferir', { acao: { tipo: 'conferir' } }), ['No ar, falta você conferir', 'ok', false]);
  assert.deepEqual(where('pr-pronta', { acao: { tipo: 'pr' } }), ['Esperando você', 'warn', true]);
});

test('stopped or live, a task says that, and never the last role that worked on it', () => {
  const where = (acao, x = {}) => { const [i] = faixaDoCuidado(g([1]), [t(1, { acao, ...x })]).itens; return [i.estado, i.ponto]; };
  assert.deepEqual(where({ tipo: 'retomar' }, { estado: 'travou' }), ['Travou', 'warn']);
  assert.deepEqual(where({ tipo: 'retomar', parado: true }, { estado: 'travou' }), ['Pausada', '']);
  assert.deepEqual(where({ tipo: 'decidir' }, { estado: 'travou' }), ['Esperando você', 'warn']);
  assert.deepEqual(where({ tipo: 'comentario' }, { estado: 'pr-pronta' }), ['Comentário na PR', 'warn']);
  // The chat's read may still name the role: what counts is that it is live.
  assert.deepEqual(where({ tipo: 'conferir' }, { estado: 'conferir', papeis: [{ id: 'qa', nome: 'QA' }] }), ['No ar, falta você conferir', 'ok']);
  assert.equal(faixaDoCuidado(g([1, 2, 3]), [t(1, { acao: { tipo: 'retomar' } }), t(2, { acao: { tipo: 'decidir' } }), t(3, { acao: { tipo: 'conferir' } })]).sub, '2 esperam você');
});

test('paused on the spending cap: all of it waits for the owner', () => {
  const f = faixaDoCuidado(g([1], { pausa: 'gasto' }), [t(1)]);
  assert.equal(f.espera, true);
  assert.equal(f.sub, 'pausado no limite de gasto');
});

test('a task not in the read yet (another page) still shows, by the grant', () => {
  assert.deepEqual(faixaDoCuidado(g([9]), []).itens.map((x) => [x.numero, x.titulo, x.estado]), [[9, 't9', '']]);
});
