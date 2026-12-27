import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linesSince } from "./log-tail.mjs";

test("linesSince: reads from end until covering instant, without split line, and does not stop on loose line with old time", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "fim-do-log-")); t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "x.log"), T = Date.parse("2026-12-01T00:00:00Z"), n = 5000;
  const line = (i, when = T + i * 60_000) => JSON.stringify({ quando: new Date(when).toISOString(), i, texto: "ação" });
  writeFileSync(file, Array.from({ length: n }, (_, i) => (i === 4500 ? line(i, T) : line(i))).join("\n") + "\n");
  const since = T + 4000 * 60_000, r = linesSince(file, since, { bloco: 4096 }).map((l) => JSON.parse(l));
  assert.deepEqual(r.slice(-1)[0].i, n - 1);
  assert.ok(r[0].i <= 4000 && r[0].i > 3000, `começou em ${r[0].i}`);
  assert.deepEqual(r.map((x) => x.i), Array.from({ length: n - r[0].i }, (_, i) => r[0].i + i));
  assert.equal(linesSince(file, 0, { bloco: 4096 }).length, n, "tudo");
  assert.ok(linesSince(file, 0, { bloco: 4096, maxBytes: 8192 }).length < 300, "arquivo enorme tem teto");
  assert.deepEqual(linesSince(join(folder, "nao-existe"), 0), []);
});
