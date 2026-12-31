import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { acharBash } from "../operations/service.mjs";
import { definirVariaveis, definirVariavel, lerVariaveis } from "./env-file.mjs";

const pasta = () => mkdtempSync(join(tmpdir(), "env-"));
const COM = "# chaves\nA=1\nTS_TOKEN_ANA=velho\nB=2\n";

test("changes only the right line, keeps comment and others", () => {
  const r = pasta();
  try {
    writeFileSync(join(r, ".env"), COM);
    definirVariavel(r, "TS_TOKEN_ANA", "novo");
    assert.equal(readFileSync(join(r, ".env"), "utf8"), "# chaves\nA=1\nTS_TOKEN_ANA=novo\nB=2\n");
    assert.ok(!existsSync(join(r, ".env.tmp")));
  } finally { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); }
});

test("null removes line; without line goes at end; without file creates", () => {
  const r = pasta();
  try {
    writeFileSync(join(r, ".env"), COM);
    definirVariavel(r, "TS_TOKEN_ANA", null);
    assert.equal(readFileSync(join(r, ".env"), "utf8"), "# chaves\nA=1\nB=2\n");
    definirVariavel(r, "NOVA", "x");
    assert.equal(readFileSync(join(r, ".env"), "utf8"), "# chaves\nA=1\nB=2\nNOVA=x\n");
    rmSync(join(r, ".env"));
    definirVariavel(r, "TS_TOKEN_ANA", null);
    assert.ok(!existsSync(join(r, ".env")));
    definirVariavel(r, "X", "1");
    assert.equal(readFileSync(join(r, ".env"), "utf8"), "X=1\n");
    if (process.platform !== "win32") assert.equal(statSync(join(r, ".env")).mode & 0o777, 0o600);
  } finally { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); }
});

test("refuses name outside [A-Z_][A-Z0-9_]* and value with line break", () => {
  const r = pasta();
  try {
    for (const nome of ["ts", "1A", "A-B", "A=B", ""]) assert.throws(() => definirVariavel(r, nome, "x"), /nome de variável/, nome);
    assert.throws(() => definirVariavel(r, "A", "x\ny"), /quebra de linha/);
    assert.throws(() => definirVariavel(r, "A", "x\ry"), /quebra de linha/);
    assert.ok(!existsSync(join(r, ".env")));
  } finally { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); }
});

test("lerVariaveis reads name=value, strips outer quotes and ignores comment; without file returns {}", () => {
  const raiz = mkdtempSync(join(tmpdir(), "env-ler-"));
  assert.deepEqual(lerVariaveis(raiz), {});
  writeFileSync(join(raiz, ".env"), "# c\nA=1\nexport B=\"dois\"\nA=3\nVAZIA=\n");
  assert.deepEqual(lerVariaveis(raiz), { A: "1", B: "dois", VAZIA: "" });
});

// The three that read the workspace .env: the project's reader, Node (--env-file) and the bash that starts the gateway.
function readByAll(raiz, nome) {
  const file = join(raiz, ".env");
  const bash = execFileSync(acharBash(), ["-c", 'set -euo pipefail; set -a; . "$1"; printf %s "${!2}"', "_", file.split("\\").join("/"), nome], { encoding: "utf8", cwd: raiz });
  return [lerVariaveis(raiz)[nome], parseEnv(readFileSync(file, "utf8"))[nome], bash];
}

test("a value with space, accent or shell characters is read the same by the project, Node and bash, and runs nothing", () => {
  const r = pasta();
  try {
    for (const value of ["/Volumes/My Drive/Cópias", "/a&b;c|d", "/x$HOME/(1)", "/x$(touch ran)`touch ran`", "~/x", "/a #b", 'say "hi"', "/Users/O'Brien/My Drive", "C:\\Users\\Ana\\Cópias", "'quoted'", "/x!*?[a]", " spaces ", "https://s3.example/a?b=1&c=2", "a+b/c==", "/a?b=1"]) {
      definirVariavel(r, "BACKUP_DESTINO", value);
      assert.deepEqual(readByAll(r, "BACKUP_DESTINO"), [value, value, value], value);
    }
    assert.equal(existsSync(join(r, "ran")), false);
  } finally { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); }
});

test("a value no quoting can hold is refused with a clear message, and the file stays as it was", () => {
  const r = pasta();
  try {
    writeFileSync(join(r, ".env"), COM);
    for (const value of ["it's $5", "O'Brien\\x", "'\"", "a'`", "a\0b", "a\u2028b"]) assert.throws(() => definirVariaveis(r, { A: "9", B: value }), { code: "unsafe-value", variable: "B" }, value);
    assert.equal(readFileSync(join(r, ".env"), "utf8"), COM);
  } finally { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); }
});

test("several variables go in one write: replaces, removes and adds", () => {
  const r = pasta();
  try {
    writeFileSync(join(r, ".env"), COM);
    definirVariaveis(r, { A: "9", TS_TOKEN_ANA: null, C: "3", ABSENT: null });
    assert.equal(readFileSync(join(r, ".env"), "utf8"), "# chaves\nA=9\nB=2\nC=3\n");
  } finally { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); }
});
