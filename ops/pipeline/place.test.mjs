import test from "node:test";
import assert from "node:assert/strict";
import { GB } from "./resources.mjs";
import { cabeOutroCard, cardDaEspera, ehEspera } from "./place.mjs";

test("cabeOutroCard: asks free memory for one more card besides the reserve; busy CPU does not hold it; without measure, does not fit", () => {
  assert.equal(cabeOutroCard({ livre: 3 * GB, cpu: 0.3 }), true);
  assert.equal(cabeOutroCard({ livre: 2.9 * GB, cpu: 0.3 }), false);
  assert.equal(cabeOutroCard({ livre: 3 * GB, cpu: 0.95 }), true);
  assert.equal(cabeOutroCard({ livre: 3 * GB, cpu: null }), true);
  assert.deepEqual([2.4, 2.2].map((free) => cabeOutroCard({ livre: free * GB, mac: true })), [true, false], "a Mac asks for its own cost");
  for (const nada of [null, {}, { total: 32 * GB, nucleos: 8 }]) assert.equal(cabeOutroCard(nada), false);
});

test("wait reason says which other card", () => {
  const old = "Esperando o card 12 terminar: os dois mexem nos mesmos arquivos."; // from an app not updated yet
  assert.equal(cardDaEspera(old), 12); assert.equal(ehEspera(old), true);
  for (const m of [null, "limite da conta pessoal", "Review: achado R1 bloqueante"]) assert.equal(cardDaEspera(m), null);
});
