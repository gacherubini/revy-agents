import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversationTarget, personTarget, telegramAccountOfEntry, sendToPersonOnTelegram, sendThroughAgentBot, isMultiPersonTelegramOn } from "./telegram-people.mjs";

const temporary = [];
after(() => { for (const r of temporary) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function makeRoot({ modulos, pessoas, clienteTexto, pessoasTexto } = {}) {
  const r = mkdtempSync(join(tmpdir(), "telegram-pessoas-"));
  temporary.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  mkdirSync(join(r, "estado"), { recursive: true });
  writeFileSync(join(r, "config", "cliente.json"), clienteTexto ?? JSON.stringify({ modulos: modulos ?? {} }));
  if (pessoasTexto !== undefined) writeFileSync(join(r, "config", "pessoas.json"), pessoasTexto);
  else if (pessoas !== undefined) writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify(pessoas));
  return r;
}

const readLines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

const P = {
  dona: { dono: true, telegram: { id: 990000000001, grupo: -1009900000001, topicos: { rotinas: 2, alertas: 3 } } },
  jo: { dono: true, telegram: { id: 990000000003 } },
  lu: { telegram: { id: 990000000002 } },
  rita: {},
};
const ON = { telegramMultipessoa: true };

test("isMultiPersonTelegramOn: missing, false or crooked cliente.json give false; reads each call", () => {
  assert.equal(isMultiPersonTelegramOn(makeRoot({ modulos: {} })), false);
  assert.equal(isMultiPersonTelegramOn(makeRoot({ modulos: { telegramMultipessoa: false } })), false);
  assert.equal(isMultiPersonTelegramOn(makeRoot({ clienteTexto: "{nao" })), false);
  const r = makeRoot({ modulos: ON });
  assert.equal(isMultiPersonTelegramOn(r), true);
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: {} }));
  assert.equal(isMultiPersonTelegramOn(r), false);
});

test("personTarget off: today's rule (owner with Telegram goes to owner; rest, nothing)", () => {
  const r = makeRoot({ modulos: {}, pessoas: P });
  assert.deepEqual(["dona", "jo", "lu", "rita", "zé"].map((p) => personTarget(r, p)), [{ para: "dono" }, { para: "dono" }, null, null, null]);
});

test("personTarget on: each in own chat; bot owner by today's path", () => {
  const r = makeRoot({ modulos: ON, pessoas: P });
  assert.deepEqual(["dona", "jo", "lu", "rita"].map((p) => personTarget(r, p)),
    [{ para: "dono" }, { pessoa: "jo", chat: 990000000003 }, { pessoa: "lu", chat: 990000000002 }, null]);
});

test("conversationTarget: off always to owner; on only with registered chat", () => {
  assert.deepEqual(conversationTarget(makeRoot({ modulos: {}, pessoas: P }), "lu", "990000000002"), { para: "dono" });
  const r = makeRoot({ modulos: ON, pessoas: P });
  for (const chat of ["990000000001", "telegram:990000000001", 990000000001]) assert.deepEqual(conversationTarget(r, "dona", chat), { para: "dono" }, String(chat));
  assert.deepEqual(conversationTarget(r, "lu", "990000000002"), { pessoa: "lu", chat: 990000000002 });
  assert.deepEqual(conversationTarget(r, "lu", "telegram:990000000002"), { pessoa: "lu", chat: 990000000002 });
  assert.equal(conversationTarget(r, "lu", "telegram:"), null);
  assert.equal(conversationTarget(r, "lu", "990000000003"), null);
  assert.equal(conversationTarget(r, "rita", "990000000004"), null);
  assert.equal(conversationTarget(makeRoot({ modulos: ON, pessoasTexto: "{nao" }), "lu", "990000000002"), null);
});

test("sendToPersonOnTelegram with fake output in estado/: writes line and does not call API", async () => {
  const r = makeRoot({ modulos: ON, pessoas: P }), calls = [];
  await sendToPersonOnTelegram(r, { pessoa: "lu", chat: 990000000002 }, "oi", { ambiente: { BRAIN_TELEGRAM_SAIDA: join(r, "estado", "tg.jsonl") }, buscar: async () => calls.push(1) });
  assert.equal(calls.length, 0);
  assert.deepEqual(readLines(join(r, "estado", "tg.jsonl")).map(({ pessoa, chat, texto }) => ({ pessoa, chat, texto })), [{ pessoa: "lu", chat: 990000000002, texto: "oi" }]);
});

test("sendToPersonOnTelegram refuses without calling API: outside estado/, other chat, bot owner, module off", async () => {
  const calls = [], buscar = async () => calls.push(1);
  const r = makeRoot({ modulos: ON, pessoas: P });
  await assert.rejects(sendToPersonOnTelegram(r, { pessoa: "lu", chat: 990000000002 }, "x", { ambiente: { BRAIN_TELEGRAM_SAIDA: join(r, "tg.jsonl") }, buscar }), /fora de estado/);
  await assert.rejects(sendToPersonOnTelegram(r, { pessoa: "lu", chat: 990000000003 }, "x", { ambiente: { TELEGRAM_BOT_TOKEN: "t" }, buscar }), /fora do cadastro/);
  await assert.rejects(sendToPersonOnTelegram(r, { pessoa: "dona", chat: 990000000001 }, "x", { ambiente: { TELEGRAM_BOT_TOKEN: "t" }, buscar }), /fora do cadastro/);
  await assert.rejects(sendToPersonOnTelegram(makeRoot({ modulos: {}, pessoas: P }), { pessoa: "lu", chat: 990000000002 }, "x", { ambiente: { TELEGRAM_BOT_TOKEN: "t" }, buscar }), /fora do cadastro/);
  assert.equal(calls.length, 0);
});

test("real sendToPersonOnTelegram: without token throws; with token sends to person chat", async () => {
  const r = makeRoot({ modulos: ON, pessoas: P }), bodies = [];
  await assert.rejects(sendToPersonOnTelegram(r, { pessoa: "lu", chat: 990000000002 }, "x", { ambiente: {} }), /Telegram não configurado/);
  await sendToPersonOnTelegram(r, { pessoa: "lu", chat: 990000000002 }, "oi", { ambiente: { TELEGRAM_BOT_TOKEN: "t" }, buscar: async (_u, i) => { bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ result: { message_id: 1 } }) }; } });
  assert.deepEqual(bodies, [{ chat_id: 990000000002, text: "oi" }]);
});

// ---- Agents in channels: the agent bot ----

const BOT_TOKEN = "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
function rootWithBot({ modulos = { telegramAgentes: true }, env = `TELEGRAM_BOT_TOKEN_FINANCAS=${BOT_TOKEN}\n`, pessoas = { ...P, lu: { ...P.lu, agentes: ["financas"] } } } = {}) {
  const r = makeRoot({ modulos, pessoas });
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes: {
    financas: { nome: "Finanças", personagem: "revy", faz: "x", instrucoes: "", modelo: "openclaw", contas: "todas", telegram: { usuario: "financas_bot", id: 7000000001 } },
    vendas: { nome: "Vendas", personagem: "revy", faz: "x", instrucoes: "", modelo: "openclaw", contas: "todas" },
  } }));
  if (env !== null) writeFileSync(join(r, ".env"), env);
  return r;
}

test("telegramAccountOfEntry: bot account only for agent entry with bot and module on", () => {
  const r = rootWithBot();
  assert.equal(telegramAccountOfEntry(r, "lu--financas"), "agente-financas");
  assert.equal(telegramAccountOfEntry(r, "dona--financas"), "agente-financas");
  assert.equal(telegramAccountOfEntry(r, "dona"), null);
  assert.equal(telegramAccountOfEntry(r, "dona--vendas"), null);
  assert.equal(telegramAccountOfEntry(r, "dona--nenhum"), null);
  assert.equal(telegramAccountOfEntry(r, undefined), null);
  assert.equal(telegramAccountOfEntry(rootWithBot({ modulos: {} }), "lu--financas"), null);
  assert.equal(telegramAccountOfEntry(join(r, "nao-existe"), "lu--financas"), null);
});

test("telegramAccountOfEntry follows config (agentesComBot): without token, repeated bot, without access or owner without Telegram, null", () => {
  // token outside .env: config lacks account
  assert.equal(telegramAccountOfEntry(rootWithBot({ env: null }), "dona--financas"), null);
  assert.equal(telegramAccountOfEntry(rootWithBot({ env: `TELEGRAM_BOT_TOKEN_FINANCAS=\n` }), "dona--financas"), null);
  // lu without access to agent: no binding for them
  assert.equal(telegramAccountOfEntry(rootWithBot({ pessoas: P }), "lu--financas"), null);
  // owner without Telegram: config builds no agent account
  assert.equal(telegramAccountOfEntry(rootWithBot({ pessoas: { dona: { dono: true }, lu: { telegram: { id: 990000000002 }, agentes: ["financas"] } } }), "lu--financas"), null);
  // two agents with same bot: only first by id order enters
  const r = rootWithBot({ env: `TELEGRAM_BOT_TOKEN_FINANCAS=${BOT_TOKEN}\nTELEGRAM_BOT_TOKEN_VENDAS=${BOT_TOKEN}\n` });
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes: {
    financas: { nome: "Finanças", personagem: "revy", faz: "x", instrucoes: "", modelo: "openclaw", contas: "todas", telegram: { usuario: "financas_bot", id: 7000000001 } },
    vendas: { nome: "Vendas", personagem: "revy", faz: "x", instrucoes: "", modelo: "openclaw", contas: "todas", telegram: { usuario: "financas_bot", id: 7000000001 } },
  } }));
  assert.equal(telegramAccountOfEntry(r, "dona--financas"), "agente-financas");
  assert.equal(telegramAccountOfEntry(r, "dona--vendas"), null);
});

test("sendThroughAgentBot with fake output: writes line with entry and does not call API", async () => {
  const r = rootWithBot(), calls = [];
  await sendThroughAgentBot(r, { entrada: "lu--financas", chat: "990000000002" }, "oi", { ambiente: { BRAIN_TELEGRAM_SAIDA: join(r, "estado", "tg.jsonl") }, buscar: async () => calls.push(1) });
  assert.equal(calls.length, 0);
  assert.deepEqual(readLines(join(r, "estado", "tg.jsonl")).map(({ pessoa, entrada, chat, texto }) => ({ pessoa, entrada, chat, texto })), [{ pessoa: "lu", entrada: "lu--financas", chat: 990000000002, texto: "oi" }]);
});

test("real sendThroughAgentBot: uses agent bot token, never Revy's, and error carries no token", async () => {
  const r = rootWithBot(), urls = [], bodies = [];
  const ok = async (u, i) => { urls.push(u); bodies.push(JSON.parse(i.body)); return { ok: true, json: async () => ({ result: { message_id: 1 } }) }; };
  await sendThroughAgentBot(r, { entrada: "dona--financas", chat: 990000000001 }, "oi", { ambiente: { TELEGRAM_BOT_TOKEN: "999:REVY" }, buscar: ok });
  assert.equal(urls.length, 1);
  assert.ok(urls[0].includes(`/bot${BOT_TOKEN}/`));
  assert.ok(!urls[0].includes("REVY"));
  assert.deepEqual(bodies, [{ chat_id: 990000000001, text: "oi" }]);
  const error = await sendThroughAgentBot(r, { entrada: "lu--financas", chat: 990000000002 }, "x", { ambiente: {}, buscar: async () => { throw new Error("rede caiu"); } }).catch((e) => e);
  assert.ok(error instanceof Error);
  assert.ok(!String(error.message).includes(BOT_TOKEN));
});

test("sendThroughAgentBot refuses without calling API: other chat, Revy, botless agent, module off, no token, output outside estado/", async () => {
  const calls = [], buscar = async () => { calls.push(1); return { ok: true, json: async () => ({ result: { message_id: 1 } }) }; };
  const r = rootWithBot();
  await assert.rejects(sendThroughAgentBot(r, { entrada: "lu--financas", chat: 990000000001 }, "x", { ambiente: {}, buscar }), /fora do cadastro/);
  await assert.rejects(sendThroughAgentBot(r, { entrada: "lu--financas", chat: "telegram:990000000002" }, "x", { ambiente: {}, buscar }), /fora do cadastro/);
  await assert.rejects(sendThroughAgentBot(r, { entrada: "rita--financas", chat: 990000000004 }, "x", { ambiente: {}, buscar }), /bot do agente desligado/);
  await assert.rejects(sendThroughAgentBot(r, { entrada: "lu", chat: 990000000002 }, "x", { ambiente: {}, buscar }), /bot do agente/);
  await assert.rejects(sendThroughAgentBot(r, { entrada: "lu--vendas", chat: 990000000002 }, "x", { ambiente: {}, buscar }), /bot do agente/);
  await assert.rejects(sendThroughAgentBot(rootWithBot({ modulos: {} }), { entrada: "lu--financas", chat: 990000000002 }, "x", { ambiente: {}, buscar }), /bot do agente/);
  await assert.rejects(sendThroughAgentBot(rootWithBot({ env: null }), { entrada: "lu--financas", chat: 990000000002 }, "x", { ambiente: { TELEGRAM_BOT_TOKEN: "999:REVY" }, buscar }), /bot do agente desligado/);
  await assert.rejects(sendThroughAgentBot(r, { entrada: "lu--financas", chat: 990000000002 }, "x", { ambiente: { BRAIN_TELEGRAM_SAIDA: join(r, "tg.jsonl") }, buscar }), /fora de estado/);
  assert.equal(calls.length, 0);
});
