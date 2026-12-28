import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstSignIn } from "./entrypoint.mjs";
import { inLanguage } from "./language.mjs";

test("in Portuguese, or without translation, line comes as it came", () => {
  assert.equal(inLanguage("pt", "agentes: prontos"), "agentes: prontos");
  assert.equal(inLanguage("en", "uma linha qualquer"), "uma linha qualquer");
});

test("in English, with values in place", () => {
  assert.equal(inLanguage("en", "agentes: prontos"), "agents: ready");
  assert.equal(inLanguage("en", "usuário: abc$1-x"), "username: abc$1-x");
  const dono = "dono", ws = mkdtempSync(join(tmpdir(), "idioma-")); mkdirSync(join(ws, "estado", "conexoes"), { recursive: true });
  for (const dominio of [null, "painel.exemplo.com"]) for (const line of firstSignIn(ws, { dono, dominio }).linhas) assert.match(inLanguage("en", line), /^(to sign in, open: http:\/\/localhost|create your account: https:\/\/painel).*(works once|good for 24 hours).*revy entrar( --codigo)?\)$/);
  rmSync(ws, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
});

// verify.sh runs in CI and shows log when something fails: what opens dashboard cannot appear in any language.
test("verify.sh hides password and entry addresses, in both languages", () => {
  const text = readFileSync(new URL("./verify.sh", import.meta.url), "utf8");
  assert.match(text, /grep -vE 'senha:\|password:\|\/entrar\/'/);
});

test("key and terminal errors, which person reads on restore, have English", () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
  const sentences = [...read("../operations/crypto.mjs").matchAll(/throw erro\("([^"]+)"\)/g), ...read("../common/terminal.mjs").matchAll(/erroComCodigo\("([^"]+)"/g)].map(([, f]) => f);
  assert.ok(sentences.length >= 5, sentences.join("\n"));
  for (const f of sentences) assert.notEqual(inLanguage("en", f), f, f);
});

// Docker log keeps first start: saying password "appears only once" is false.
test("neither log nor guides promise password shows only once", () => {
  for (const file of ["./entrypoint.mjs", "./language.mjs", "../../docs/docker.md", "../../docs/en/docker.md"]) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /só desta vez|só uma vez|only this once|shown only once/, file);
  }
});
