import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { arquivosDaSuite } from "./nightly-suite.mjs";
import { share } from "./test-parts.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const here = (name) => fileURLToPath(new URL(name, import.meta.url));

test("every file goes to exactly one part, and always to the same one", () => {
  const files = Array.from({ length: 50 }, (_, i) => `${i}.test.mjs`), times = { "3.test.mjs": 40, "7.test.mjs": 25 };
  const parts = Array.from({ length: 4 }, (_, i) => share(files, times, i + 1, 4));
  assert.deepEqual(parts.flat().sort(), [...files].sort());
  assert.deepEqual(share([...files].reverse(), times, 2, 4), parts[1], "the order the files arrive in does not matter");
});

test("the slow files are spread, so no part waits much for another", () => {
  const files = ["a", "b", "c", "d", "e", "f"], times = { a: 60, b: 50, c: 40, d: 30, e: 20, f: 10 };
  const load = [1, 2, 3].map((n) => share(files, times, n, 3).reduce((s, f) => s + times[f], 0));
  assert.deepEqual(load, [70, 70, 70]);
});

test("a new file, without a time yet, still runs", () => {
  assert.deepEqual(share(["new.test.mjs"], {}, 1, 2).concat(share(["new.test.mjs"], {}, 2, 2)), ["new.test.mjs"]);
});

test("the command lists the real suite, whole, over the parts of the workflow", () => {
  const total = /part: \[([\d, ]+)\]/.exec(readFileSync(join(ROOT, ".github/workflows/testes.yml"), "utf8"))[1].split(",").length;
  const run = (n) => { const r = spawnSync(process.execPath, [here("./test-parts.mjs"), `${n}/${total}`], { cwd: ROOT, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim().split("\n"); };
  assert.deepEqual(Array.from({ length: total }, (_, i) => run(i + 1)).flat().sort(), arquivosDaSuite(ROOT, "inteira").sort());
  assert.notEqual(spawnSync(process.execPath, [here("./test-parts.mjs"), "0/4"], { cwd: ROOT }).status, 0);
});

test("the reporter writes how long each file took", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "file-times-")); t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "slow.test.mjs"), out = join(folder, "times.txt"), env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  writeFileSync(file, 'import { test } from "node:test"; test("waits", () => new Promise((ok) => setTimeout(ok, 1100)));');
  spawnSync(process.execPath, ["--test", `--test-reporter=${here("./file-times.mjs")}`, `--test-reporter-destination=${out}`, file], { env });
  const [seconds, name] = readFileSync(out, "utf8").trim().split(" ");
  assert.ok(Number(seconds) >= 1 && Number(seconds) < 30, seconds); assert.match(name, /slow\.test\.mjs$/);
});
