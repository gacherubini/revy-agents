// Step by step of a reply on Monitor screen: name from closed list, start, duration and whether it worked. Content never leaves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registrarPasso } from "../agent/steps.mjs";
import { turnSteps } from "./turn-steps.mjs";

const T = Date.parse("2026-12-21T10:00:00Z");
const folder = (t) => { const p = mkdtempSync(join(tmpdir(), "passos-do-turno-")); t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); return p; };
const writeSteps = (stateFolder, session, events) => { for (const [ms, e] of events) registrarPasso(stateFolder, session, e, { agora: T + ms, segredos: [] }); };
const model = (id, offset, ms) => ({ tipo: "modelo", fase: "fim", id, desde: T + offset, ms, saida: 90 });
const step = (id, rotulo, offset, ms, extra = {}) => [[offset, { tipo: "passo", fase: "inicio", id, tool: "x", rotulo, detalhe: "SEGREDO do pedido", ...(extra.skill && { skill: extra.skill }) }], [offset + ms, { tipo: "passo", fase: "fim", id, tool: "x", rotulo, desde: T + offset, ms, ok: true, saida: "SEGREDO da saída", ...extra }]];
const turn = (sessao, extra = {}) => ({ sessao, quando: new Date(T).toISOString(), duracao: 20_000, ...extra });

test("model and tools in start order; only name, start, duration and ok", (t) => {
  const stateFolder = folder(t);
  writeSteps(stateFolder, "s1", [[0, { tipo: "inicio" }], [0, { tipo: "pensamento", texto: "SEGREDO pensado" }], [5700, model("m1", 0, 5700)], ...step("a", "Editando arquivos", 5700, 400), [6200, { tipo: "texto", texto: "SEGREDO dito" }], ...step("b", "Lendo arquivos", 6300, 100, { ok: false }), [9000, model("m2", 6500, 2500)], [9000, { tipo: "fim" }]]);
  const r = turnSteps(stateFolder, turn("s1"));
  assert.deepEqual(r, [
    { nome: "Pensando", tipo: "modelo", desde: 0, ms: 5700, ok: true },
    { nome: "Editando arquivos", tipo: "ferramenta", desde: 5700, ms: 400, ok: true },
    { nome: "Lendo arquivos", tipo: "ferramenta", desde: 6300, ms: 100, ok: false },
    { nome: "Pensando", tipo: "modelo", desde: 6500, ms: 2500, ok: true },
  ]);
  assert.doesNotMatch(JSON.stringify(r), /SEGREDO/);
});

test("failed step error only goes with `comErro`: output end, masked, up to 300 characters", (t) => {
  const stateFolder = folder(t), long = `${"começo ".repeat(200)}ghp_${"a1B2".repeat(9)}\nCannot find module 'x'`;
  writeSteps(stateFolder, "s1", [[0, { tipo: "inicio" }], ...step("a", "Rodando um comando", 10, 20, { ok: false, saida: long }), ...step("b", "Lendo arquivos", 40, 20), [90, { tipo: "fim" }]]);
  assert.deepEqual(turnSteps(stateFolder, turn("s1")).map((p) => "erro" in p), [false, false]);
  const [a, b] = turnSteps(stateFolder, turn("s1"), { comErro: true });
  assert.match(a.erro, /Cannot find module 'x'$/);
  assert.ok(a.erro.length <= 300, String(a.erro.length));
  assert.doesNotMatch(a.erro, /ghp_a1/);
  assert.equal("erro" in b, false);
});

test("name outside closed list does not go: called agent, skill and loose label become list name", (t) => {
  const stateFolder = folder(t);
  writeSteps(stateFolder, "s1", [[0, { tipo: "inicio" }], ...step("a", "Perguntei ao Jurídico", 1, 2), ...step("b", "Não consegui perguntar ao Zé", 4, 2), ...step("c", "Usando MINHA_TOOL", 7, 2), ...step("d", "Lendo arquivos", 10, 2, { skill: "folha-da-fulana" }), [90, { tipo: "fim" }]]);
  assert.deepEqual(turnSteps(stateFolder, turn("s1")).map((p) => p.nome), ["Perguntando a um agente", "Perguntando a um agente", "Trabalhando", "Seguindo um procedimento"]);
});

test("call that waited the yes is not failure; tool_call envelope does not appear twice", (t) => {
  const stateFolder = folder(t);
  writeSteps(stateFolder, "s1", [[0, { tipo: "inicio" }],
    [1, { tipo: "passo", fase: "inicio", id: "env", tool: "tool_call", rotulo: "Mandando o e-mail" }], [2, { tipo: "passo", fase: "inicio", id: "a", tool: "gmail_send", rotulo: "Mandando o e-mail" }],
    [9, { tipo: "passo", fase: "fim", id: "a", tool: "gmail_send", rotulo: "Mandando o e-mail", desde: T + 2, ms: 7, ok: false, sim: "a1b2c3d4e5f60718", saida: "espere" }], [10, { tipo: "passo", fase: "fim", id: "env", tool: "tool_call", rotulo: "Mandando o e-mail", desde: T + 1, ms: 9, ok: false }],
    [90, { tipo: "fim" }]]);
  assert.deepEqual(turnSteps(stateFolder, turn("s1"), { comErro: true }), [{ nome: "Mandando o e-mail", tipo: "ferramenta", desde: 2, ms: 7, ok: true }]);
});

test("answer cut midway: what was open runs to its end, without ok", (t) => {
  const stateFolder = folder(t);
  writeSteps(stateFolder, "s1", [[0, { tipo: "inicio" }], [3000, model("m1", 0, 3000)], [3000, { tipo: "passo", fase: "inicio", id: "a", tool: "x", rotulo: "Rodando um comando" }]]);
  assert.deepEqual(turnSteps(stateFolder, turn("s1", { duracao: 120_000, resultado: "falhou" })), [
    { nome: "Pensando", tipo: "modelo", desde: 0, ms: 3000, ok: true },
    { nome: "Rodando um comando", tipo: "ferramenta", desde: 3000, ms: 117_000, ok: false },
  ]);
  writeSteps(stateFolder, "s2", [[0, { tipo: "inicio" }], [5, { tipo: "modelo", fase: "inicio", id: "m1", desde: T + 5 }]]);
  assert.deepEqual(turnSteps(stateFolder, turn("s2", { duracao: 1005, resultado: "falhou" })), [{ nome: "Pensando", tipo: "modelo", desde: 5, ms: 1000, ok: false }]);
  assert.equal(turnSteps(stateFolder, turn("s2", { duracao: 1005, resultado: "parado" }))[0].ok, true, "a pessoa parou: não é erro");
});

test("finds right answer in conversation; without it in file, or without file, null", (t) => {
  const stateFolder = folder(t), H = 3_600_000;
  writeSteps(stateFolder, "s1", [[0, { tipo: "inicio" }], ...step("a", "Lendo arquivos", 1, 2), [9000, { tipo: "fim" }], [H, { tipo: "inicio" }], ...step("b", "Editando arquivos", H + 1, 2), [H + 9000, { tipo: "fim" }]]);
  const names = (ms) => turnSteps(stateFolder, turn("s1", { quando: new Date(T + ms).toISOString() }))?.map((p) => p.nome) ?? null;
  assert.deepEqual([names(-800), names(0), names(H + 300), names(5 * H)], [["Lendo arquivos"], ["Lendo arquivos"], ["Editando arquivos"], null]);
  assert.equal(turnSteps(stateFolder, turn("nao-existe")), null);
  writeSteps(stateFolder, "s3", [[0, { tipo: "inicio" }], [900, { tipo: "texto", texto: "oi" }], [1000, { tipo: "fim" }]]);
  assert.deepEqual(turnSteps(stateFolder, turn("s3")), [], "a resposta está lá, só não teve passo");
});
