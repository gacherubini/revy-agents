// `revy entrar`: who may ask, what shows on terminal and what stays on disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signIn, proofHash, normalizeCode } from "./signin.mjs";

function scene(t) {
  const pasta = mkdtempSync(join(tmpdir(), "entrar-")), linhas = []; t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const pedir = (args = [], o = {}) => { linhas.length = 0; return signIn(args, { env: {}, uid: 0, tty: true, pasta, idioma: "pt", podeCriar: async () => true, log: (l) => linhas.push(l), ...o }).then(() => linhas.join("\n")); };
  return { pasta, pedir, linhas };
}

test("only root asks: agent, running as revy, cannot, not even with fake terminal", async (t) => {
  const { pasta, pedir, linhas } = scene(t);
  for (const args of [[], ["--codigo"]]) await assert.rejects(pedir(args, { uid: 1000, env: { REVY_DOMINIO: "x.com" } }), /docker compose exec -u root revy revy entrar/);
  assert.deepEqual([linhas, readdirSync(pasta)], [[], []]);
});

test("ticket requires terminal and dashboard up; disk keeps only hash", async (t) => {
  const { pasta, pedir } = scene(t);
  await assert.rejects(pedir([], { tty: false }), /seu próprio terminal/); await assert.rejects(pedir([], { podeCriar: async () => null }), /ainda não está respondendo/);
  assert.deepEqual(readdirSync(pasta), []);
  const text = await pedir([], { env: { REVY_PORTA: "9000" } }), [, ticket] = /http:\/\/localhost:9000\/entrar\/bilhete#([\w-]{43})/.exec(text);
  assert.match(text, /60 segundos/); assert.deepEqual(readdirSync(pasta), ["bilhete"]);
  assert.equal(readFileSync(join(pasta, "bilhete"), "utf8"), `${proofHash(ticket)}\n`);
  assert.notEqual(await pedir(), text);
});

test("with internet address: ticket offers it only after account created", async (t) => {
  const { pedir } = scene(t), env = { REVY_DOMINIO: " https://Painel.Exemplo.com/ " };
  assert.doesNotMatch(await pedir([], { env }), /https:/);
  assert.match(await pedir([], { env, podeCriar: async () => false }), /https:\/\/painel\.exemplo\.com\/entrar\/bilhete#/);
});

test("code: without terminal too, since installer shows it; only with internet address and no account", async (t) => {
  const { pasta, pedir } = scene(t), env = { REVY_DOMINIO: "painel.exemplo.com" };
  const text = await pedir(["--codigo"], { env, tty: false }), [, code] = /https:\/\/painel\.exemplo\.com\/entrar\/criar#([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})$/m.exec(text);
  assert.equal(readFileSync(join(pasta, "codigo"), "utf8"), `${proofHash(normalizeCode(code))}\n`); assert.ok(text.endsWith(code));
  await assert.rejects(pedir(["--codigo"], { env, podeCriar: async () => false }), /já tem conta/); await assert.rejects(pedir(["--codigo"]), /REVY_DOMINIO/);
});

test("in English nothing comes in Portuguese", async (t) => {
  const { pedir } = scene(t), idioma = "en", env = { REVY_DOMINIO: "x.com" };
  const failures = await Promise.all([[[], { uid: 1 }], [[], { tty: false }], [[], { podeCriar: async () => null }], [["--codigo"], {}], [["--codigo"], { env, podeCriar: async () => false }]].map(([a, o]) => pedir(a, { idioma, ...o }).catch((e) => e.message)));
  for (const text of [...failures, await pedir([], { idioma }), await pedir(["--codigo"], { idioma, env })]) assert.doesNotMatch(text, /[ãçéíóú]|\b(Abra|Rode|Para|vale|conta)\b/, text);
});
