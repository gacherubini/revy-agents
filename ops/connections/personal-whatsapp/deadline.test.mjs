import { test } from "node:test";
import assert from "node:assert/strict";
import { comPrazo } from "./deadline.mjs";

test("comPrazo returns result, passes error and, at deadline, rejects with given error and aborts signal", async () => {
  assert.equal(await comPrazo(100, new Error("prazo"), async () => 7), 7);
  const falha = new Error("falha");
  await assert.rejects(comPrazo(100, new Error("prazo"), async () => { throw falha; }), (e) => e === falha);
  let sinal;
  const prazo = new Error("prazo");
  await assert.rejects(comPrazo(10, prazo, (s) => { sinal = s; return new Promise(() => {}); }), (e) => e === prazo);
  assert.equal(sinal.aborted, true);
});
