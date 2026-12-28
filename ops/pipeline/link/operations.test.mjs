// The card operations from another computer: what crosses the link comes out the same.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as cards from "../cards.mjs";
import { comBanco } from "../../tests/pipeline-fixture.mjs";
import { OPERATIONS, SERVER_ONLY, decode, encode, overText, remoteCards, runOperation } from "./operations.mjs";

test("every function of the cards that reads or writes the database is on one of the two lists, and goes through the link", async () => {
  const pure = ["nasceuNoChat", "lugarNaFila", "atPlace"], functions = Object.entries(cards).filter(([n, f]) => typeof f === "function" && !pure.includes(n)).map(([n]) => n);
  assert.deepEqual([...OPERATIONS, ...SERVER_ONLY].sort(), functions.sort());
  for (const name of functions) {
    const asked = [], far = { call: async (...a) => { asked.push(a); return "answer"; } };
    assert.equal(await cards[name](far, 1, "x"), "answer", name);
    assert.deepEqual(asked, [[name, [1, "x"]]]);
  }
});

test("dates, maps, missing values and objects that look like the marks cross whole", () => {
  const value = { when: new Date("2026-12-28T10:00:00.123Z"), map: new Map([[7, [{ at: new Date(0) }]]]), list: [undefined, null, 1], odd: { $date: "not one" }, deep: { $object: { $map: [] } }, text: "é\n\u2028" };
  assert.deepEqual(decode(JSON.parse(JSON.stringify(encode(value)))), value);
  assert.deepEqual(decode(encode({ a: undefined })), {});
});

comBanco("through the link the cards answer what they answer directly", async (t, banco) => {
  const far = remoteCards(overText(banco)), owner = randomUUID();
  const c = await cards.criarCard(far, { agente: "dev", pessoa: "ana", titulo: "Exportar", pedido: "exporta", conversa: randomUUID(), repo: "acme/x" });
  assert.deepEqual(c, await cards.lerCard(banco, c.numero));
  assert.ok(c.criado instanceof Date);
  assert.equal(await cards.mudar(far, c.numero, { etapa: "dev" }, { despacho: randomUUID() }), null, "not the owner of the card");
  assert.equal((await cards.mudar(far, c.numero, { despacho: owner, retomarEm: new Date("2026-12-28T10:00:00Z") })).retomarEm.toISOString(), "2026-12-28T10:00:00.000Z");
  assert.equal((await cards.mudar(far, c.numero, { retomarEm: null }, { despacho: owner })).retomarEm, null);
  await cards.evento(far, c.numero, "volta", { itens: ["a"], nothing: null });
  assert.deepEqual(await cards.eventos(far, c.numero), await cards.eventos(banco, c.numero));
});

comBanco("nothing outside the list runs, and an error keeps its message and status", async (t, banco) => {
  for (const name of ["consultar", "constructor", "__proto__", "nasceuNoChat", ...SERVER_ONLY]) await assert.rejects(runOperation(banco, name, ["select 1"]), /not an operation/, name);
  const busy = remoteCards(overText({ consultar: async () => { throw Object.assign(new Error("ocupado"), { status: 409 }); } }));
  await assert.rejects(cards.lerCard(busy, 1), (e) => e.message === "ocupado" && e.status === 409);
});
