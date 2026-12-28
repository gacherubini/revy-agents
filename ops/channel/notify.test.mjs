import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { notify } from "./notify.mjs";

const pessoas = {
  gustavo: { dono: true, telegram: { id: 1, grupo: -100123, topicos: { alertas: 77 } } },
};
const environment = { TELEGRAM_BOT_TOKEN: "000:token-ficticio" };

const fetchReplying = (calls, response = { ok: true, result: { message_id: 5 } }, status = 200) =>
  async (url, options) => {
    calls.push({ url, corpo: JSON.parse(options.body) });
    return { ok: status < 400, status, json: async () => response };
  };

test("sends to alerts chat and topic with title and text", async () => {
  const calls = [];
  const r = await notify({ titulo: "Servidor", texto: "caiu; \"de novo\"\nlinha 2" }, { env: environment, pessoas, buscar: fetchReplying(calls) });
  assert.deepEqual(r, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].corpo.chat_id, -100123);
  assert.equal(calls[0].corpo.message_thread_id, 77);
  assert.equal(calls[0].corpo.text, "Servidor\n\ncaiu; \"de novo\"\nlinha 2");
});

test("without title sends text only", async () => {
  const calls = [];
  const r = await notify({ titulo: "", texto: "só isto" }, { env: environment, pessoas, buscar: fetchReplying(calls) });
  assert.equal(r.ok, true);
  assert.equal(calls[0].corpo.text, "só isto");
});

test("empty or space-only text is invalid input, without network", async () => {
  for (const texto of ["", "  \n ", undefined]) {
    const calls = [];
    const r = await notify({ titulo: "T", texto }, { env: environment, pessoas, buscar: fetchReplying(calls) });
    assert.deepEqual(r, { ok: false, erro: "entrada-invalida" });
    assert.equal(calls.length, 0);
  }
});

test("without Telegram config returns sem-telegram, without network", async () => {
  const withoutGroup = { gustavo: { dono: true, telegram: { id: 1 } } };
  const withoutTopic = { gustavo: { dono: true, telegram: { id: 1, grupo: -100123, topicos: {} } } };
  const cases = [
    { env: environment, pessoas: withoutTopic },
    { env: {}, pessoas },
    { env: environment, pessoas: {} },
    { env: environment, pessoas: withoutGroup },
  ];
  for (const testCase of cases) {
    const calls = [];
    const r = await notify({ titulo: "T", texto: "x" }, { ...testCase, buscar: fetchReplying(calls) });
    assert.deepEqual(r, { ok: false, erro: "sem-telegram" });
    assert.equal(calls.length, 0);
  }
});

test("Telegram error becomes falhou, without token", async () => {
  const calls = [];
  const r = await notify({ titulo: "T", texto: "x" }, { env: environment, pessoas, buscar: fetchReplying(calls, { ok: false, description: "Bad Request" }, 400) });
  assert.equal(r.ok, false);
  assert.equal(r.erro, "falhou");
  assert.match(r.detalhe, /Telegram 400/);
  assert.ok(!JSON.stringify(r).includes("token-ficticio"));
});

test("throwing network becomes falhou", async () => {
  const r = await notify({ titulo: "T", texto: "x" }, { env: environment, pessoas, buscar: async () => { throw new Error("boom"); } });
  assert.equal(r.ok, false);
  assert.equal(r.erro, "falhou");
  assert.match(r.detalhe, /falha de rede/);
});

test("as command, from another folder and without shell: empty text exits 1 with one stderr line", () => {
  const script = fileURLToPath(new URL("./notify.mjs", import.meta.url));
  const cwd = mkdtempSync(join(tmpdir(), "avisar-"));
  const env = { ...process.env };
  delete env.TELEGRAM_BOT_TOKEN;
  const r = spawnSync(process.execPath, [script, "Titulo", "   "], { cwd, env, encoding: "utf8" });
  assert.equal(r.status, 1);
  const lines = r.stderr.split(/\r?\n/).filter((l) => l.trim());
  assert.equal(lines.length, 1);
  assert.match(lines[0], /entrada-invalida/);
});
