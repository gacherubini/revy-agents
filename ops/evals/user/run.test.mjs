import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import net from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkEnvironment, prepareConfig, ensureFreePort, withChildren, seedMemory, talkInOneConversation, chooseCases, buildWorkspace } from "./run.mjs";

test("refuses real and missing database", () => {
  assert.throws(() => checkEnvironment({ OPENCODE_API_KEY: "x" }), /BRAIN_DB_URL_TESTE/);
  assert.throws(() => checkEnvironment({ OPENCODE_API_KEY: "x", BRAIN_DB_URL: "a", BRAIN_DB_URL_TESTE: "a" }), /mesmo banco/);
  assert.throws(() => checkEnvironment({ BRAIN_DB_URL_TESTE: "a" }), /OPENCODE_API_KEY/);
  assert.doesNotThrow(() => checkEnvironment({ OPENCODE_API_KEY: "x", BRAIN_DB_URL: "a", BRAIN_DB_URL_TESTE: "b" }));
});

test("test config changes only port and engine paths", () => {
  const c = prepareConfig({ gateway: { port: 18789 }, plugins: { load: { paths: ["${BRAIN_MOTOR}/p"] } } }, { motor: "/m", porta: 18795 });
  assert.deepEqual(c, { gateway: { port: 18795 }, plugins: { load: { paths: ["/m/p"] } } });
});

test("busy port: error saying port, without killing anyone", async (t) => {
  const srv = net.createServer();
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => srv.close());
  const port = srv.address().port;
  await assert.rejects(ensureFreePort(port), new RegExp(String(port)));
  assert.ok(srv.listening);
});

test("midway failure ends with child dead", async () => {
  let child;
  await assert.rejects(withChildren(async (register) => {
    child = register(spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }));
    await new Promise((ok) => setTimeout(ok, 100));
    throw new Error("quebrou no meio");
  }), /quebrou no meio/);
  await new Promise((ok) => (child.exitCode !== null || child.signalCode ? ok() : child.once("exit", ok)));
  assert.ok(child.exitCode !== null || child.signalCode);
});

test("cost: costUsd when present; else parts at list price", async () => {
  const { costOf } = await import("./run.mjs");
  assert.equal(costOf({ costUsd: 0.5, usage: { cost: { input: 1 } } }), 0.5);
  assert.equal(Number(costOf({ costUsd: 0, usage: { cost: { total: 0, totalOrigin: "x", input: 0.001, output: 0.002 } } }).toFixed(6)), 0.003);
  assert.equal(costOf({}), 0);
});

test("Ctrl+C: deletes temp folder, kills children and exits 130", async (t) => {
  const { mkdtempSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const folder = mkdtempSync(join(tmpdir(), "rodar-sinal-"));
  let exitCode = null, child;
  const done = withChildren(async (register, onInterrupt) => {
    child = register(spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" }));
    onInterrupt(() => rmSync(folder, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
    await new Promise((ok) => setTimeout(ok, 150));
    process.emit("SIGINT");
    await new Promise((ok) => setTimeout(ok, 150));
  }, { sair: (code) => { exitCode = code; } });
  await done;
  assert.equal(exitCode, 130);
  assert.equal(existsSync(folder), false);
  await new Promise((ok) => (child.exitCode !== null || child.signalCode ? ok() : child.once("exit", ok)));
  assert.ok(child.exitCode !== null || child.signalCode);
});

const LINE = "- 2026-12-01: Não quer guardar como skill: resumo da Loja";

test("seedMemory creates file and undo deletes it", () => {
  const ws = mkdtempSync(join(tmpdir(), "sem-"));
  const file = join(ws, "privado", "dono", "MEMORY.md");
  const undo = seedMemory(ws, [LINE]);
  assert.ok(readFileSync(file, "utf8").includes(LINE));
  undo();
  assert.equal(existsSync(file), false);
});

test("seedMemory appends and undo returns what was", () => {
  const ws = mkdtempSync(join(tmpdir(), "sem-"));
  const file = join(ws, "privado", "dono", "MEMORY.md");
  mkdirSync(join(ws, "privado", "dono"), { recursive: true });
  writeFileSync(file, "# Memória\n\n- fato antigo\n");
  const undo = seedMemory(ws, [LINE]);
  const content = readFileSync(file, "utf8");
  assert.ok(content.startsWith("# Memória\n\n- fato antigo\n"));
  assert.ok(content.trimEnd().endsWith(LINE));
  undo();
  assert.equal(readFileSync(file, "utf8"), "# Memória\n\n- fato antigo\n");
});

test("--so accepts list and refuses nonexistent number", () => {
  const cases = [{ numero: 11 }, { numero: 12 }, { numero: 13 }, { numero: 14 }];
  assert.deepEqual(chooseCases(cases, "12,13").map((c) => c.numero), [12, 13]);
  assert.deepEqual(chooseCases(cases, "14").map((c) => c.numero), [14]);
  assert.equal(chooseCases(cases, null).length, 4);
  assert.throws(() => chooseCases(cases, "12,99"), /99/);
});

test("--modulo turns on modulos.<name> in temp workspace cliente.json", () => {
  const ws = mkdtempSync(join(tmpdir(), "mod-"));
  buildWorkspace(ws, { cache: "nenhum", estado: ws, modulo: "guardarSkill" });
  const client = JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8"));
  assert.equal(client.modulos.guardarSkill, true);
  assert.equal(client.modulos.pessoas, false);
  const ws2 = mkdtempSync(join(tmpdir(), "mod-"));
  buildWorkspace(ws2, { cache: "nenhum", estado: ws2 });
  assert.notEqual(JSON.parse(readFileSync(join(ws2, "config", "cliente.json"), "utf8")).modulos.guardarSkill, true);
});

test("talkInOneConversation sends messages in same session, in order, and returns answer texts", async () => {
  const seen = [];
  const ask = async ({ sessao, pergunta }) => { seen.push([sessao, pergunta]); return { result: { meta: { finalAssistantVisibleText: "r:" + pergunta } } }; };
  const texts = await talkInOneConversation(["a", "b"], ask, { sessao: "s1" });
  assert.deepEqual(seen, [["s1", "a"], ["s1", "b"]]);
  assert.deepEqual(texts, ["r:a", "r:b"]);
  const fromPayload = await talkInOneConversation(["x"], async () => ({ result: { payloads: [{ text: "um" }, { text: "dois" }] } }), { sessao: "s2" });
  assert.deepEqual(fromPayload, ["um\ndois"]);
});
