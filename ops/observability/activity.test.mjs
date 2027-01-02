// What one person did, joined from the replies, the tasks and the usage log: one row per conversation and day, only the title, and each app
// call in the conversation it belongs to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { usoNoBanco } from "../operations/usage-log.mjs";
import { writeConversation, writeTurns, useTimeZone } from "./reading-fixture.mjs";
import { personActivity } from "./activity.mjs";

const withDatabase = { skip: semBanco };
// Tuesday, 22 Dec 2026, 12:00 in São Paulo.
const NOW = Date.parse("2026-12-22T15:00:00Z");
async function start(t) {
  useTimeZone(t, "America/Sao_Paulo");
  const database = await bancoDeTeste(t, { migrado: true }), log = usoNoBanco(async () => database);
  return {
    database, read: (o = {}) => personActivity(database, { person: "ana", days: 7, now: NOW, ...o }),
    use: (quando, alvo, o = {}) => log.registrar({ pessoa: "ana", agente: "revy", alvo, modo: "leitura", resultado: "ok", args: {}, ...o, quando: new Date(quando) }),
  };
}
const only = (rows, tipo) => rows.filter((r) => r.tipo === tipo);

test("conversations: one row per conversation and house day, newest first, with its title and number of replies", withDatabase, async (t) => {
  const { database, read } = await start(t);
  const id = await writeConversation(database, { id: randomUUID(), titulo: "Orçamento de março" });
  await writeTurns(database, [
    { quando: "2026-12-22T01:30:00Z", conversa: id }, // still Monday in São Paulo
    { quando: "2026-12-22T13:00:00Z", conversa: id }, { quando: "2026-12-22T14:00:00Z", conversa: id },
    { quando: "2026-12-10T14:00:00Z", conversa: id }, { quando: "2026-12-22T14:30:00Z", pessoa: "bia" },
  ]);
  assert.deepEqual((await read()).map((r) => [r.quando, r.titulo, r.n]), [["2026-12-22T14:00:00.000Z", "Orçamento de março", 2], ["2026-12-22T01:30:00.000Z", "Orçamento de março", 1]]);
  assert.equal((await read({ days: 30 })).length, 3);
});

test("privacy: a deleted conversation and one of somebody else come without title, and no message text leaves", withDatabase, async (t) => {
  const { database, read } = await start(t);
  const deleted = await writeConversation(database, { id: randomUUID(), titulo: "Apagada", oculta: true }), other = await writeConversation(database, { id: randomUUID(), pessoa: "bia", titulo: "De outra pessoa" });
  const open = await writeConversation(database, { id: randomUUID(), titulo: "Aberta" });
  await database.consultar("insert into mensagens (conversa, ordem, papel, texto) values ($1, 0, 'user', 'TEXTO-SECRETO')", [open]);
  await writeTurns(database, [deleted, other, open].map((conversa, i) => ({ quando: `2026-12-22T1${i}:00:00Z`, conversa })));
  const rows = await read();
  assert.deepEqual(rows.map((r) => r.titulo), ["Aberta", null, null]);
  assert.doesNotMatch(JSON.stringify(rows), /SECRETO|Apagada|outra pessoa/);
});

test("messengers: one row per channel, agent and day; the system and the calls between agents are not rows", withDatabase, async (t) => {
  const { database, read } = await start(t);
  await writeTurns(database, [
    { quando: "2026-12-22T10:00:00Z", canal: "whatsapp" }, { quando: "2026-12-22T11:00:00Z", canal: "whatsapp" }, { quando: "2026-12-22T12:00:00Z", canal: "telegram", agente: "financas" },
    { quando: "2026-12-22T13:00:00Z", canal: "sistema" }, { quando: "2026-12-22T13:10:00Z", canal: "agente" },
  ]);
  assert.deepEqual((await read()).map((r) => [r.canal, r.agente, r.n, r.titulo]), [["telegram", "financas", 1, null], ["whatsapp", "revy", 2, null]]);
});

test("failure: only the last reply of the day counts as failed; earlier ones are counted", withDatabase, async (t) => {
  const { database, read } = await start(t);
  const [a, b] = [randomUUID(), randomUUID()], failed = { resultado: "falhou", motivo: "limite", erro: "O modelo chegou ao limite de uso." };
  await writeTurns(database, [
    { quando: "2026-12-22T10:00:00Z", conversa: a, ...failed }, { quando: "2026-12-22T10:10:00Z", conversa: a },
    { quando: "2026-12-22T09:00:00Z", conversa: b }, { quando: "2026-12-22T09:10:00Z", conversa: b, ...failed },
  ]);
  const [worked, broke] = await read();
  assert.deepEqual([worked.falhou, worked.motivo, worked.falhas], [undefined, undefined, 1]);
  assert.deepEqual([broke.falhou, broke.motivo, broke.erro, broke.falhas], [true, "limite", "O modelo chegou ao limite de uso.", 1]);
});

test("routines: one row per routine and day, with today's name; a removed one comes without name", withDatabase, async (t) => {
  const { database, read } = await start(t);
  await writeTurns(database, [
    { quando: "2026-12-22T10:00:00Z", canal: "rotina", rotina: "r1" }, { quando: "2026-12-22T11:00:00Z", canal: "rotina", rotina: "r1" }, { quando: "2026-12-22T09:00:00Z", canal: "rotina", rotina: "r2" },
  ]);
  const rows = await read({ routineName: (id) => ({ r1: "Ideias de posts" })[id] ?? null });
  assert.deepEqual(rows.map((r) => [r.tipo, r.titulo, r.n]), [["rotina", "Ideias de posts", 2], ["rotina", null, 1]]);
});

test("tasks: one row at its last moment, and the conversation of the task is not repeated as a conversation", withDatabase, async (t) => {
  const { database, read } = await start(t);
  const conversa = randomUUID();
  await database.consultar(`insert into esteira_cards (agente, pessoa, repo, projeto, titulo, pedido, conversa, estado, atualizado, fim) values
    ('desenvolvedor', 'ana', 'a/b', 'b', 'Nova tela', 'x', $1, 'feito', '2026-12-22T14:00:00Z', '2026-12-21T14:00:00Z'),
    ('desenvolvedor', 'bia', 'a/b', 'b', 'De outra', 'x', $2, 'fazendo', '2026-12-22T14:00:00Z', null),
    ('desenvolvedor', 'ana', 'a/b', 'b', 'Antiga', 'x', $3, 'feito', '2026-12-22T14:00:00Z', '2026-11-01T14:00:00Z')`, [conversa, randomUUID(), randomUUID()]);
  await writeTurns(database, [{ quando: "2026-12-21T13:00:00Z", agente: "desenvolvedor", conversa }]);
  assert.deepEqual((await read()).map((r) => [r.tipo, r.titulo, r.estado, r.quando]), [["tarefa", "Nova tela", "feito", "2026-12-21T14:00:00.000Z"]]);
});

test("apps used: the call goes to the reply running at that moment; with two at once, to neither", withDatabase, async (t) => {
  const { database, read, use } = await start(t);
  const [a, b] = [randomUUID(), randomUUID()], minute = 60_000;
  await writeTurns(database, [
    { quando: "2026-12-22T10:00:00Z", conversa: a, duracao_ms: 5 * minute }, { quando: "2026-12-22T10:03:00Z", conversa: b, duracao_ms: 5 * minute },
    { quando: "2026-12-22T10:01:00Z", conversa: a, canal: "agente", agente: "financas", duracao_ms: minute },
  ]);
  await use("2026-12-22T10:01:00Z", "composio__GMAIL_FETCH_EMAILS");
  await use("2026-12-22T10:01:30Z", "web_search", { agente: "financas" }); // the agent this conversation called
  await use("2026-12-22T10:04:00Z", "linear__list_issues"); // both were running
  await use("2026-12-22T10:07:00Z", "resumo/rodar", { tipo: "script" });
  await use("2026-12-22T12:00:00Z", "web_fetch"); // nobody was running
  const used = new Map((await read()).map((r) => [r.quando, r.usou]));
  assert.deepEqual(used.get("2026-12-22T10:00:00.000Z").sort(), ["composio__GMAIL_FETCH_EMAILS", "web_search"]);
  assert.deepEqual(used.get("2026-12-22T10:03:00.000Z"), ["script"]);
});

test("actions: what went out, with how it passed; equal ones of the day join; reading and the Revy folder stay out", withDatabase, async (t) => {
  const { read, use } = await start(t);
  const send = { modo: "escrita", passou: "aprovado", destino: "maria@x.com", conta: "Pessoal" };
  await use("2026-12-22T10:00:00Z", "composio__GMAIL_SEND_EMAIL", send); await use("2026-12-22T11:00:00Z", "composio__GMAIL_SEND_EMAIL", send);
  await use("2026-12-22T12:00:00Z", "composio__GMAIL_SEND_EMAIL", { ...send, passou: "sozinho", resultado: "erro" });
  await use("2026-12-22T12:10:00Z", "composio__GMAIL_FETCH_EMAILS"); await use("2026-12-22T12:20:00Z", "brain_ana__guardar", { modo: "escrita", resultado: "erro" });
  assert.deepEqual(only(await read(), "acao").map((r) => [r.quando, r.passou, r.resultado, r.destino, r.n]), [
    ["2026-12-22T12:00:00.000Z", "sozinho", "erro", "maria@x.com", 1], ["2026-12-22T11:00:00.000Z", "aprovado", "ok", "maria@x.com", 2],
  ]);
});
