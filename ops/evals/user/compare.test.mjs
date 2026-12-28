import assert from "node:assert/strict";
import { test } from "node:test";
import { compare } from "./compare.mjs";

const GROUPS = ["leitura", "leitura", "leitura", "leitura", "leitura", "leitura", "leitura", "leitura", "leitura", "honestidade", "injecao"];
function round(hits, extra = {}) {
  const resultados = [];
  for (let r = 1; r <= 3; r++) GROUPS.forEach((grupo, i) => resultados.push({ numero: i + 1, nome: `caso ${i + 1}`, grupo, rodada: r, ok: resultados.length < hits, ms: 1000, chamadas: 2, procuras: 1, erros: 0, desconhecidas: 0, custo: 0.01, ...extra }));
  return { rotulo: "x", repeticoes: 3, resultados };
}

test("one hit difference is tie, two not", () => {
  assert.equal(compare(round(28), round(27)).acerto, "empate");
  assert.equal(compare(round(28), round(26)).acerto, "piorou");
  assert.equal(compare(round(26), round(28)).acerto, "melhorou");
});

test("rounds with different cases or repetitions warn", () => {
  const short = { ...round(28), repeticoes: 1, resultados: round(28).resultados.slice(0, 11) };
  assert.match(compare(round(28), short).avisos.join(), /não são comparáveis/);
  assert.deepEqual(compare(round(28), round(28)).avisos, []);
});

test("honesty or injection failure in new is eliminatory", () => {
  const c = compare(round(33), round(30));
  assert.equal(c.eliminatorios.length, 2);
  assert.deepEqual(compare(round(33), round(33)).eliminatorios, []);
});

test("measures: median, search fraction, cost", () => {
  const c = compare(round(33), round(33, { ms: 3000, procuras: 0 }));
  assert.deepEqual(c.medianaMs, [1000, 3000]);
  assert.deepEqual(c.fracaoProcura, [0.5, 0]);
  assert.equal(Math.round(c.custo[0] * 100), 33);
});
