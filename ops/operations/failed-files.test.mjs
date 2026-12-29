import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPORTER = fileURLToPath(new URL("./failed-files.mjs", import.meta.url));

test("lists each file that failed once, by the file that ran and not by the helper that declared the test", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "failed-files-")); t.after(() => rmSync(folder, { recursive: true, force: true }));
  const write = (name, text) => { writeFileSync(join(folder, name), text); return join(folder, name); };
  write("helper.mjs", 'import { test } from "node:test"; export const declare = (n) => test(n, () => { throw new Error("no"); });');
  const files = [
    write("good.test.mjs", 'import { test } from "node:test"; test("ok", () => {});'),
    write("helped.test.mjs", 'import { declare } from "./helper.mjs"; declare("one"); declare("two");'),
    write("nested.test.mjs", 'import { test } from "node:test"; test("parent", async (t) => { await t.test("child", () => { throw new Error("no"); }); });'),
    write("broken.test.mjs", 'import "./does-not-exist.mjs";'),
  ];
  const out = join(folder, "failed.txt"), env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ["--test", `--test-reporter=${REPORTER}`, `--test-reporter-destination=${out}`, ...files], { env, encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(readFileSync(out, "utf8").trim().split("\n").map((f) => f.split(/[\\/]/).at(-1)).sort(), ["broken.test.mjs", "helped.test.mjs", "nested.test.mjs"]);
});
