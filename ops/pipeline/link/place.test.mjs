// Two pipelines, one table: each side only finds its own cards.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as cards from "../cards.mjs";
import { comBanco } from "../../tests/pipeline-fixture.mjs";
import { runOperation } from "./operations.mjs";

export const computer = async (banco, name = "Mac") => (await banco.consultar("insert into developer_computers (name, platform, key_hash, link_version) values ($1, 'darwin', $2, 1) returning id", [name, randomUUID()])).rows[0].id;
const born = async (banco, place, fields) => { const c = await cards.criarCard(cards.atPlace(banco, place), { agente: "dev", pessoa: "ana", titulo: "x", pedido: "x", conversa: randomUUID(), repo: "acme/x" }); return fields ? cards.mudar(banco, c.numero, fields) : c; };
const LONG_AGO = new Date("2026-01-01T00:00:00Z"), numbers = (list) => list.map((c) => c.numero ?? c.card?.numero ?? c);

comBanco("whoever looks for cards only finds those of its place; whoever shows them finds all", async (t, banco) => {
  const mac = await computer(banco), pc = await computer(banco, "PC"), places = [null, mac, pc], mine = new Map();
  for (const p of places) {
    const waiting = await born(banco, p, { estado: "na-fila" }), stuck = await born(banco, p, { estado: "travou" }), old = await born(banco, p, { estado: "feito", fim: LONG_AGO }), cleaned = await born(banco, p, { estado: "feito", fim: LONG_AGO, limpoEm: LONG_AGO });
    assert.equal(waiting.computer, p);
    await cards.evento(banco, waiting.numero, "draft-pr", { pr: `https://github.com/acme/x/pull/${waiting.numero}` });
    await cards.evento(banco, stuck.numero, "mensagem", { id: "m1", texto: "oi" });
    mine.set(p, { waiting: waiting.numero, stuck: stuck.numero, old: old.numero, cleaned: cleaned.numero });
  }
  const every = [...mine.values()].flatMap((m) => Object.values(m)).sort((a, b) => a - b), now = new Date();
  for (const p of places) {
    const at = cards.atPlace(banco, p), m = mine.get(p);
    assert.deepEqual(numbers(await cards.listarCards(at)), Object.values(m).sort((a, b) => a - b));
    assert.deepEqual(numbers(await cards.listarCards(at, { estados: ["na-fila"], fila: true })), [m.waiting]);
    assert.deepEqual(numbers(await cards.listarCards(at, { marca: true })), Object.values(m).sort((a, b) => a - b));
    assert.deepEqual(numbers(await cards.cardsWithDraft(at)), [m.waiting]);
    assert.deepEqual(numbers(await cards.comMensagemPendente(at, ["travou"])), [m.stuck]);
    assert.equal((await cards.proximoNaFila(at, now)).numero, m.waiting);
    assert.deepEqual(numbers(await cards.vencidosParaLimpar(at, now)), [m.old]);
    assert.deepEqual(await cards.comVideosVencidos(at, now, every), p ? [m.cleaned] : [...mine.values()].map((x) => x.cleaned), "the server keeps a copy of all");
  }
  assert.deepEqual(numbers(await cards.listarCards(banco)), every);
  assert.throws(() => cards.atPlace(banco, "1' or true --"), /computer/);
});

comBanco("the timer here leaves the cards of the connected computer to it, which has a folder of its own to clean, and takes those of a removed one", async (t, banco) => {
  const mac = await computer(banco), old = { estado: "feito", fim: LONG_AGO }, now = new Date();
  const here = await born(banco, null, old), there = await born(banco, mac, old), due = async () => numbers(await cards.vencidosParaLimpar(banco, now));
  assert.deepEqual(await due(), [here.numero]);
  await banco.consultar("update developer_computers set removed = now() where id = $1", [mac]);
  assert.deepEqual(await due(), [here.numero, there.numero]);
});

comBanco("from a computer, an operation about a card of another place is refused, and the card cannot change place", async (t, banco) => {
  const mac = await computer(banco), here = await born(banco, mac), there = await born(banco, null), at = cards.atPlace(banco, mac);
  assert.equal((await runOperation(at, "lerCard", [here.numero])).numero, here.numero);
  for (const [name, ...args] of [["lerCard"], ["mudar", { titulo: "y" }], ["mudarComAntes", { titulo: "y" }], ["evento", "volta", {}], ["eventos"], ["desfazerResposta", "1"]]) {
    await assert.rejects(runOperation(at, name, [there.numero, ...args]), (e) => e.status === 404, name);
    await assert.rejects(runOperation(at, name, [String(there.numero), ...args]), (e) => e.status === 404, `${name} as text`);
  }
  await assert.rejects(cards.mudar(banco, here.numero, { computer: null }), /desconhecido/);
  assert.equal((await cards.lerCard(banco, there.numero)).titulo, "x");
});
