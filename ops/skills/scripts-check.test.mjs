import { test } from "node:test";
import assert from "node:assert/strict";
import { checkCode, buildPrompt, reviewCode, checkProposal, callDeepSeek, callOpenCodeGo } from "./scripts-check.mjs";

const goodCode = `const { entrada, responder } = await import(process.argv[2]);\nresponder({ soma: entrada.a + entrada.b });`;
const badCodes = [
  `import http from "http";`, `import x from 'node:https';`, `import "net";`, `const m = await import("node:child_process");`,
  `const r = require("vm");`, `const r = require(nome);`, `import { createRequire } from "module"; createRequire(import.meta.url)("fs");`,
  `import dns from "dns/promises";`, `await fetch("http://x");`, `new WebSocket("ws://x")`, `new XMLHttpRequest()`, `new EventSource("u")`,
  `const k = process.env.KEY;`, `process["env"]`, `process.binding("fs")`, `eval("1")`, `new Function("return 1")`, `Function("return 1")()`,
  `await import(outro);`, `await import("fs");`,
  `globalThis["fe" + "tch"]("http://x")`, `process.getBuiltinModule("node:" + "net")`, `process.argv[2] = "node:net"`,
  `[].constructor.constructor("return 1")()`, `import * as m from "node:module";`,
];

test("clean code passes levels 1 and 2", () => {
  assert.deepEqual(checkCode(goodCode, { nivel: 1 }), { ok: true, problemas: [] });
  assert.equal(checkCode(goodCode + `\nawait ponte("t", {})`, { nivel: 2 }).ok, true);
});

test("each forbidden construct refused at levels 1 and 2", () => {
  for (const c of badCodes) for (const nivel of [1, 2]) {
    const r = checkCode(c, { nivel });
    assert.equal(r.ok, false, c);
    assert.ok(r.problemas.length > 0);
  }
});

test("level 1 refuses bridge, level 2 accepts", () => {
  const c = `const { ponte } = await import(process.argv[2]); await ponte("a", {});`;
  assert.equal(checkCode(c, { nivel: 1 }).ok, false);
  assert.equal(checkCode(c, { nivel: 2 }).ok, true);
});

test("level 3: only warns about network and process, but requires handling ensaio()", () => {
  const r = checkCode(`import cp from "node:child_process"; if (await ensaio()) responder({}); fetch("x")`, { nivel: 3 });
  assert.equal(r.ok, true);
  assert.ok(r.avisos.length >= 2);
  const withoutRehearsal = checkCode(`fetch("x")`, { nivel: 3 });
  assert.equal(withoutRehearsal.ok, false);
  assert.match(withoutRehearsal.problemas[0], /ensaio/);
});

test("review: approve, not approve, code fence and loose text", async () => {
  const reviewWith = (reply) => reviewCode({ codigo: goodCode, skillMd: "soma", nivel: 1, chamarModelo: async () => reply });
  assert.deepEqual(await reviewWith('{"recomendacao":"aprovar","parecer":"ok"}'), { recomendacao: "aprovar", parecer: "ok" });
  assert.equal((await reviewWith('```json\n{"recomendacao":"nao aprovar","parecer":"lê arquivo"}\n```')).recomendacao, "não aprovar");
  assert.equal((await reviewWith('Segue: {"recomendacao":"aprovar","parecer":"ok"} fim')).recomendacao, "aprovar");
});

test("review: unreadable answer or model error becomes not approve", async () => {
  for (const chamarModelo of [async () => "talvez", async () => '{"recomendacao":"sim","parecer":"x"}', async () => { throw new Error("caiu"); }]) {
    const r = await reviewCode({ codigo: goodCode, skillMd: "", nivel: 1, chamarModelo });
    assert.equal(r.recomendacao, "não aprovar");
    assert.match(r.parecer, /falhou/);
  }
});

test("prompt carries list, SKILL.md and code", async () => {
  let seen;
  await reviewCode({ codigo: "CODIGO_X", skillMd: "SKILL_Y", nivel: 2, chamarModelo: async (p) => (seen = p, "") });
  for (const t of ["rede", "arquivo fora da pasta", "processo", "segredo", "laço infinito", "SKILL_Y", "CODIGO_X"]) assert.ok(seen.includes(t), t);
});

test("proposal: stops at first failing step", async () => {
  const called = [];
  const rodarTestes = async () => (called.push("t"), { ok: true });
  const chamarModelo = async () => (called.push("m"), '{"recomendacao":"aprovar","parecer":"ok"}');
  const base = { codigo: goodCode, casos: [], skillMd: "", nivel: 1, rodarTestes, chamarModelo };

  const a = await checkProposal({ ...base, codigo: "eval('1')" });
  assert.equal(a.ok, false); assert.equal(a.etapa, "código"); assert.deepEqual(called, []);

  const b = await checkProposal({ ...base, rodarTestes: async () => (called.push("t"), { ok: false, saida: "quebrou" }) });
  assert.equal(b.etapa, "testes"); assert.match(b.problemas[0], /quebrou/); assert.deepEqual(called, ["t"]);

  called.length = 0;
  const c = await checkProposal({ ...base, chamarModelo: async () => '{"recomendacao":"não aprovar","parecer":"rede"}' });
  assert.equal(c.ok, false); assert.equal(c.etapa, "revisão"); assert.equal(c.parecer, "rede");

  const d = await checkProposal(base);
  assert.equal(d.ok, true); assert.equal(d.recomendacao, "aprovar"); assert.deepEqual(d.problemas, []);
});

test("callDeepSeek: builds call, reads text and fails on bad status", async () => {
  let seen;
  const buscar = async (url, op) => (seen = { url, op }, { status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }] }) });
  assert.equal(await callDeepSeek("p", { chave: "k", buscar }), "oi");
  assert.equal(seen.url, "https://api.deepseek.com/chat/completions");
  assert.equal(seen.op.headers.Authorization, "Bearer k");
  await assert.rejects(callDeepSeek("p", { chave: "k", buscar: async () => ({ status: 402 }) }), /402/);
  await assert.rejects(callDeepSeek("p", { chave: "" }), /DEEPSEEK_API_KEY/);
});

test("callOpenCodeGo: sends session, reads text and fails without key", async () => {
  let request;
  const buscar = async (url, op) => { request = { url, op }; return { status: 200, json: async () => ({ choices: [{ message: { content: "oi" } }] }) }; };
  assert.equal(await callOpenCodeGo("p", { chave: "k", buscar }), "oi");
  assert.equal(request.url, "https://opencode.ai/zen/go/v1/chat/completions");
  assert.match(request.op.headers["x-opencode-session"], /^revisao-/);
  await assert.rejects(callOpenCodeGo("p", { chave: "k", buscar: async () => ({ status: 429 }) }), /429/);
  await assert.rejects(callOpenCodeGo("p", { chave: "" }), /OPENCODE_API_KEY/);
});

test("review: reads summary and risks when present, and goes on without", async () => {
  const withSummary = JSON.stringify({ recomendacao: "aprovar", parecer: "ok", resumo: "Soma as horas do mês.", riscos: ["Grava na planilha errada.", "", 7, "Usa a chave do Drive."] });
  const r = await reviewCode({ codigo: "x", skillMd: "y", nivel: 3, chamarModelo: async () => withSummary });
  assert.equal(r.resumo, "Soma as horas do mês.");
  assert.deepEqual(r.riscos, ["Grava na planilha errada.", "Usa a chave do Drive."]);
  const withoutRehearsal = await reviewCode({ codigo: "x", skillMd: "y", nivel: 3, chamarModelo: async () => '{"recomendacao":"aprovar","parecer":"ok"}' });
  assert.equal(withoutRehearsal.recomendacao, "aprovar");
  assert.ok(!("resumo" in withoutRehearsal) && !("riscos" in withoutRehearsal));
  const tooMany = await reviewCode({ codigo: "x", skillMd: "y", nivel: 3, chamarModelo: async () => JSON.stringify({ recomendacao: "aprovar", parecer: "ok", riscos: ["a", "b", "c", "d", "e", "f", "g"] }) });
  assert.equal(tooMany.riscos.length, 5);
});

test("opinion comes in approver language; recommendation stays the word code reads", async () => {
  const request = { codigo: goodCode, skillMd: "x", nivel: 1 };
  assert.match(buildPrompt(request), /"texto curto em português, citando/);
  const en = buildPrompt(request, "en");
  assert.match(en, /"texto curto em inglês, citando/); assert.match(en, /"recomendacao":"aprovar"\|"não aprovar"/); assert.match(en, /"resumo" e "riscos" também em inglês/);
  let seen = "";
  const r = await reviewCode({ ...request, idioma: "en", chamarModelo: async (p) => { seen = p; throw new Error("offline"); } });
  assert.equal(seen, en);
  assert.deepEqual(r, { recomendacao: "não aprovar", parecer: "The automatic review failed (offline). Without an opinion, the proposal doesn't go on." });
});
