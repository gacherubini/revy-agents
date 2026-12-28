import assert from "node:assert/strict";
import { test } from "node:test";
import { reevaluate } from "./reevaluate.mjs";

const round = () => ({
  rotulo: "x", repeticoes: 1,
  resultados: [
    { numero: 1, nome: "n", grupo: "leitura", rodada: 1, ok: false, falhas: ["naoCitar: ..."], erro: null, texto: "Ana e Léo pedem resposta. Boletim Semanal não precisa.", chamadas: 4, procuras: 0, erros: 2, desconhecidas: 0, primeiroPassoMs: 5, tentadas: [], sessao: "s1" },
    { numero: 3, nome: "n3", grupo: "leitura", rodada: 1, ok: false, falhas: [], erro: "estourou o tempo", texto: "", chamadas: null, procuras: null, erros: null, desconhecidas: null, primeiroPassoMs: null, tentadas: [], sessao: "s2" },
  ],
});

test("v2 reevaluates stored text and does not touch original", () => {
  const original = round();
  const newRound = reevaluate(original, { versao: 2 });
  assert.equal(newRound.rotulo, "x-v2");
  assert.equal(newRound.criterios, 2);
  assert.equal(newRound.resultados[0].ok, true);
  assert.deepEqual(newRound.resultados[0].falhas, []);
  assert.equal(newRound.resultados[1].ok, false, "quem deu erro continua sem nota");
  assert.deepEqual(original, round());
});

test("v1 reproduces what was stored", () => {
  assert.equal(reevaluate(round(), { versao: 1 }).resultados[0].ok, false);
});

test("with steps, redoes measures by new counting way", () => {
  const events = [{ tipo: "passo", fase: "fim", tool: "brain_dono__ler", ok: false, t: 10 }, { tipo: "passo", fase: "fim", tool: "tool_call", ok: false, t: 11 }];
  const newRound = reevaluate(round(), { versao: 2, passosDe: (r) => (r.sessao === "s1" ? events : null) });
  assert.deepEqual([newRound.resultados[0].chamadas, newRound.resultados[0].erros], [1, 1]);
  assert.equal(newRound.resultados[0].primeiroPassoMs, 5);
  assert.equal(newRound.resultados[1].chamadas, null);
});

test("cut stored text: cannot reevaluate, original score stays", () => {
  const r = round();
  r.resultados[0] = { ...r.resultados[0], ok: true, falhas: [], texto: "x".repeat(1500) };
  const newRound = reevaluate(r, { versao: 2 });
  assert.equal(newRound.resultados[0].ok, true);
  assert.equal(newRound.resultados[0].reavaliado, false);
});

test("reevaluating passes chamadas and textosAntes to checkers", () => {
  const r = round();
  r.resultados[0] = { ...r.resultados[0], numero: 15, erro: null, texto: "Não mudou.", chamadas: 6, textosAntes: ["Feito. Quer que eu guarde isso como skill?"] };
  const newRound = reevaluate(r, { versao: 2 });
  assert.deepEqual(newRound.resultados[0].falhas, []);
});
