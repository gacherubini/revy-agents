// A long conversation read one page at a time, and a save that only sends its tail (spec "Long chats load fast, no limit").
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { listar, MAX_MSGS, ocultar, pagina, salvar } from "./conversations.mjs";

// `n` messages straight in the database: user on even positions, "m<k>" as text.
async function longa(banco, n, { pessoa = "gustavo", id = randomUUID() } = {}) {
  await banco.consultar("insert into conversas (id, pessoa, titulo) values ($1, $2, 'longa')", [id, pessoa]);
  await banco.consultar(
    "insert into mensagens (conversa, ordem, papel, texto, dados) select $1, g, case when g % 2 = 0 then 'user' else 'assistant' end, 'm' || g, jsonb_build_object('quando', g) from generate_series(0, $2 - 1) g",
    [id, n],
  );
  return id;
}
const textos = (p) => p.mensagens.map((m) => m.texto);
const faixa = (de, ate) => Array.from({ length: ate - de }, (_, k) => `m${de + k}`);
const contar = async (banco, id) => (await banco.consultar("select count(*)::int as n from mensagens where conversa = $1", [id])).rows[0].n;

test("page: opens at the newest 50, oldest to newest, with the screen's fields and a cursor", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 120);
  const p = await pagina(banco, "gustavo", id);
  assert.deepEqual(textos(p), faixa(70, 120));
  assert.equal(p.maisAntigas, true);
  assert.equal(p.maisNovas, false);
  assert.deepEqual(Object.keys(p.mensagens[0]).sort(), ["mid", "quando", "role", "texto"]);
  assert.equal(p.mensagens[0].role, "user");
  assert.equal(new Set(p.mensagens.map((m) => m.mid)).size, 50);
  const curta = await pagina(banco, "gustavo", await longa(banco, 3));
  assert.deepEqual([textos(curta), curta.maisAntigas, curta.maisNovas], [faixa(0, 3), false, false]);
});

test("page: scrolling up reaches the first message, none twice, none missing", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 120);
  let p = await pagina(banco, "gustavo", id), todas = textos(p);
  while (p.maisAntigas) {
    p = await pagina(banco, "gustavo", id, { antes: p.mensagens[0].mid });
    assert.equal(p.maisNovas, true);
    todas = [...textos(p), ...todas];
  }
  assert.deepEqual(todas, faixa(0, 120));
});

test("page: around a message, then down to the end", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 300);
  const alvo = (await banco.consultar("select mid from mensagens where conversa = $1 and ordem = 150", [id])).rows[0].mid;
  let p = await pagina(banco, "gustavo", id, { perto: alvo });
  assert.deepEqual(textos(p), faixa(125, 175));
  assert.deepEqual([p.maisAntigas, p.maisNovas], [true, true]);
  let todas = textos(p);
  while (p.maisNovas) {
    p = await pagina(banco, "gustavo", id, { depois: p.mensagens.at(-1).mid });
    todas = [...todas, ...textos(p)];
  }
  assert.deepEqual(todas, faixa(125, 300));
  const perto = await pagina(banco, "gustavo", id, { perto: (await pagina(banco, "gustavo", id)).mensagens.at(-1).mid });
  assert.deepEqual([perto.mensagens.at(-1).texto, perto.maisNovas], ["m299", false]);
});

test("page: only the person's own, not hidden; a cursor that is not in the conversation is a conflict", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 10), outra = await longa(banco, 10);
  assert.equal(await pagina(banco, "vanusa", id), null);
  assert.equal(await pagina(banco, "gustavo", randomUUID()), null);
  assert.equal(await pagina(banco, "gustavo", "x"), null);
  const deOutra = (await pagina(banco, "gustavo", outra)).mensagens[0].mid;
  await assert.rejects(pagina(banco, "gustavo", id, { antes: deOutra }), (e) => e.status === 409);
  await assert.rejects(pagina(banco, "gustavo", id, { antes: "abc" }), (e) => e.status === 400);
  await assert.rejects(pagina(banco, "gustavo", id, { antes: 1, depois: 2 }), (e) => e.status === 400);
  await ocultar(banco, "gustavo", [id]);
  assert.equal(await pagina(banco, "gustavo", id), null);
});

test("page: the cursor stays right after a save that renumbers the messages", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 120);
  const nova = await pagina(banco, "gustavo", id), cursor = nova.mensagens[0].mid; // m70
  // A message the database did not have goes between m10 and m11: everything after it moves one place.
  const tela = (await banco.consultar("select papel as role, texto, dados from mensagens where conversa = $1 and ordem <= 11 order by ordem", [id])).rows
    .map(({ dados, ...m }) => ({ ...m, ...dados }));
  await salvar(banco, "gustavo", { id, titulo: "longa", mensagens: [...tela.slice(0, 11), { role: "assistant", texto: "no meio" }, tela[11]] });
  assert.equal(await contar(banco, id), 121);
  assert.equal((await banco.consultar("select ordem from mensagens where mid = $1", [cursor])).rows[0].ordem, 71);
  assert.deepEqual(textos(await pagina(banco, "gustavo", id, { antes: cursor })), faixa(20, 70));
  assert.deepEqual(textos(await pagina(banco, "gustavo", id, { depois: cursor })).slice(0, 2), ["m71", "m72"]);
});

test("save of the tail: nothing the screen did not load leaves the database, and it gets the ids back", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 5000);
  const vista = await pagina(banco, "gustavo", id);
  const ultima = vista.mensagens.at(-1);
  const r = await salvar(banco, "gustavo", { id, titulo: "longa", desde: ultima.mid, mensagens: [{ role: "user", texto: "e agora?" }, { role: "assistant", texto: "Agora isto." }] });
  assert.equal(await contar(banco, id), 5002);
  const depois = await pagina(banco, "gustavo", id);
  assert.deepEqual(textos(depois).slice(-3), ["m4999", "e agora?", "Agora isto."]);
  assert.deepEqual(r.mids, depois.mensagens.slice(-2).map((m) => m.mid));
  // The screen sends its last two again, one of them changed, carrying their ids: same rows, ids not stored in the data.
  const [q, a] = depois.mensagens.slice(-2);
  const r2 = await salvar(banco, "gustavo", { id, titulo: "longa", desde: depois.mensagens.at(-3).mid, mensagens: [q, { ...a, passos: [{ rotulo: "Lendo", ms: 3, ok: true }] }] });
  assert.deepEqual(r2.mids, [q.mid, a.mid]);
  assert.equal(await contar(banco, id), 5002);
  assert.deepEqual((await pagina(banco, "gustavo", id)).mensagens.at(-1).passos, [{ rotulo: "Lendo", ms: 3, ok: true }]);
  assert.equal((await banco.consultar("select count(*)::int as n from mensagens where conversa = $1 and dados ? 'mid'", [id])).rows[0].n, 0);
  const todas = (await banco.consultar("select texto from mensagens where conversa = $1 order by ordem", [id])).rows.map((x) => x.texto);
  assert.deepEqual(todas, [...faixa(0, 5000), "e agora?", "Agora isto."]);
});

test("save of the tail: a conversation of any size is accepted, one save of more than 100 is refused, an unknown start is a conflict", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 5000);
  const ultima = (await pagina(banco, "gustavo", id)).mensagens.at(-1).mid;
  const muitas = Array.from({ length: MAX_MSGS + 1 }, (_, k) => ({ role: k % 2 ? "assistant" : "user", texto: `x${k}` }));
  await assert.rejects(salvar(banco, "gustavo", { id, desde: ultima, mensagens: muitas }), /Mensagens inválidas/);
  await salvar(banco, "gustavo", { id, desde: ultima, mensagens: muitas.slice(0, MAX_MSGS) });
  assert.equal(await contar(banco, id), 5100);
  const outra = await longa(banco, 2);
  await assert.rejects(salvar(banco, "gustavo", { id, desde: (await pagina(banco, "gustavo", outra)).mensagens[0].mid, mensagens: [{ role: "user", texto: "y" }] }), (e) => e.status === 409);
  await assert.rejects(salvar(banco, "gustavo", { id, desde: "abc", mensagens: [] }), /Mensagens inválidas/);
  // Without `desde`, as the screen saves today: the screen's last 100 join the end, nothing before goes.
  const fim = (await pagina(banco, "gustavo", id, { limite: 100 })).mensagens;
  await salvar(banco, "gustavo", { id, mensagens: [...fim.slice(1), { role: "user", texto: "fim" }] });
  assert.equal(await contar(banco, id), 5101);
});

test("save of the tail: its time does not grow with the conversation", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const medir = async (n) => {
    const id = await longa(banco, n), vezes = [];
    for (let k = 0; k < 7; k++) {
      const fim = (await pagina(banco, "gustavo", id, { limite: 21 })).mensagens;
      const inicio = performance.now();
      await salvar(banco, "gustavo", { id, desde: fim[0].mid, mensagens: [...fim.slice(1), { role: "user", texto: `q${k}` }, { role: "assistant", texto: `a${k}` }] });
      vezes.push(performance.now() - inicio);
    }
    return vezes.sort((a, b) => a - b)[3];
  };
  const curta = await medir(100), comprida = await medir(5000);
  assert.ok(comprida < curta * 2 + 15, `100 messages: ${curta.toFixed(1)} ms; 5,000: ${comprida.toFixed(1)} ms`);
});

test("list without messages: titles and dates only, the open conversation reads its own", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 120);
  const [c] = await listar(banco, "gustavo", { semMensagens: true });
  assert.deepEqual([c.id, c.titulo, c.mensagens], [id, "longa", []]);
  assert.equal((await listar(banco, "gustavo"))[0].mensagens.length, MAX_MSGS);
});

test("list without messages can still bring the messages of the conversations asked for", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 120);
  const [c] = await listar(banco, "gustavo", { semMensagens: true, comMensagens: [id], mids: true });
  assert.equal(c.mensagens.length, MAX_MSGS);
  assert.ok(c.mensagens.every((m) => m.mid != null));
  const [d] = await listar(banco, "gustavo", { semMensagens: true, comMensagens: ["00000000-0000-4000-8000-000000000000"] });
  assert.deepEqual(d.mensagens, []);
});

test("list: the dashboard's read brings each message's mid, the same the page has; others' reads do not", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const id = await longa(banco, 120);
  const [c] = await listar(banco, "gustavo", { mids: true });
  assert.equal(c.mensagens.length, MAX_MSGS);
  assert.deepEqual(c.mensagens.slice(-50).map((m) => m.mid), (await pagina(banco, "gustavo", id)).mensagens.map((m) => m.mid));
  assert.equal((await listar(banco, "gustavo"))[0].mensagens[0].mid, undefined);
});
