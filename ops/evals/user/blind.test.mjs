import assert from "node:assert/strict";
import { test } from "node:test";
import { USER_CASES } from "./cases.mjs";
import { scoreChoices, buildBlind } from "./blind.mjs";

const withText = (rotulo, text) => ({ rotulo, repeticoes: 3, resultados: USER_CASES.flatMap((c) => [1, 2, 3].map((rodada) => ({ numero: c.numero, nome: c.nome, rodada, texto: `${text} ${c.numero}`, ok: true }))) });

test("blind page does not say which is which and escapes answer text", () => {
  const { html, chave } = buildBlind(withText("base", "<b>oi</b>"), withText("nova", "olá"), () => 0.9);
  assert.doesNotMatch(html, /base|nova|<b>oi/);
  assert.match(html, /&lt;b&gt;oi&lt;\/b&gt;/);
  assert.equal(chave.length, 3);
});

test("draw decides order and key follows", () => {
  assert.equal(buildBlind(withText("base", "x"), withText("nova", "y"), () => 0.1).chave[0].A, "base");
  assert.equal(buildBlind(withText("base", "x"), withText("nova", "y"), () => 0.9).chave[0].A, "nova");
});

test("scoreChoices sums score per round", () => {
  const { chave } = buildBlind(withText("base", "x"), withText("nova", "y"), () => 0.1);
  const [a, b, c] = chave.map((k) => k.numero);
  assert.deepEqual(scoreChoices(`${a}:A,${b}:B,${c}:E`, { chave }), { empate: 1, base: 1, nova: 1 });
  assert.throws(() => scoreChoices("99:A", { chave }), /inválida/);
});
