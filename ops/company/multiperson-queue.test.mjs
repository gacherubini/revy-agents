import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filaMultipessoa } from "./multiperson-queue.mjs";

const temporarias = [];
after(() => { for (const r of temporarias) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function raiz({ cliente, clienteTexto, pessoas, pessoasTexto } = {}) {
  const r = mkdtempSync(join(tmpdir(), "fila-multipessoa-"));
  temporarias.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  if (clienteTexto !== undefined) writeFileSync(join(r, "config", "cliente.json"), clienteTexto);
  else if (cliente !== undefined) writeFileSync(join(r, "config", "cliente.json"), JSON.stringify(cliente));
  if (pessoasTexto !== undefined) writeFileSync(join(r, "config", "pessoas.json"), pessoasTexto);
  else if (pessoas !== undefined) writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify(pessoas));
  return r;
}

const DUAS = { gustavo: { dono: true }, ana: {} };

test("nobody wrote fila: on with two people, off with one", () => {
  for (const cliente of [undefined, {}, { modulos: {} }, { modulos: { pessoas: true } }]) {
    assert.equal(filaMultipessoa(raiz({ cliente, pessoas: DUAS })), true, JSON.stringify(cliente));
    assert.equal(filaMultipessoa(raiz({ cliente, pessoas: { gustavo: { dono: true } } })), false, JSON.stringify(cliente));
  }
});

test("written off, or a value that is not true: false even with several people", () => {
  for (const fila of [false, "false", "true", 0, 1, null]) {
    assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila } }, pessoas: DUAS })), false, JSON.stringify(fila));
  }
  for (const modulos of [null, [], ["fila"], "fila"]) {
    assert.equal(filaMultipessoa(raiz({ cliente: { modulos }, pessoas: DUAS })), false, JSON.stringify(modulos));
  }
});

test("on with one person only: false", () => {
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } }, pessoas: { gustavo: { dono: true } } })), false);
});

test("on with two people, any role: true", () => {
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } }, pessoas: { gustavo: { dono: true }, ana: {} } })), true);
});

test("unreadable or missing registry, or invalid cliente.json: false, without throwing", () => {
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } }, pessoasTexto: "{nao" })), false);
  assert.equal(filaMultipessoa(raiz({ cliente: { modulos: { fila: true } } })), false);
  for (const clienteTexto of ["{nao", "", "[]", "null"]) assert.equal(filaMultipessoa(raiz({ clienteTexto, pessoas: DUAS })), false, clienteTexto);
});

test("reads each call: changing cliente.json changes answer without reloading module", () => {
  const r = raiz({ cliente: { modulos: { fila: true } }, pessoas: { gustavo: { dono: true }, ana: {} } });
  assert.equal(filaMultipessoa(r), true);
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: { fila: false } }));
  assert.equal(filaMultipessoa(r), false);
});
