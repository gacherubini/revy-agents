import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as dormir } from "node:timers/promises";
import { openGroup, killGroup } from "./processes.mjs";

const skip = process.platform === "win32" ? "grupo de processos é do POSIX" : false;
const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await dormir(50); assert.ok(check()); };

test("exit only counts when whole tree exited: slow grandchild holds notice", { skip: skip }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "grupo-"));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const grandchild = join(folder, "neto.sh"), ready = join(folder, "pronto"), closed = join(folder, "fechou");
  writeFileSync(grandchild, `trap 'sleep 0.6; touch "${closed}"; exit 0' TERM\ntouch "${ready}"\nwhile :; do sleep 0.05; done\n`);
  const p = openGroup("bash", ["-c", `bash "${grandchild}" & wait`]);
  await until(() => existsSync(ready));
  let atNotice;
  p.once("exit", () => { atNotice = existsSync(closed); });
  await killGroup(p);
  assert.equal(atNotice, true);
  assert.notEqual(p.exitCode, null);
});

test("who ignores exit request dies at deadline", { skip: skip }, async () => {
  const p = openGroup("bash", ["-c", "trap '' TERM; while :; do sleep 0.05; done"]);
  await dormir(200);
  const before = Date.now();
  await killGroup(p, { prazoMs: 300 });
  assert.ok(Date.now() - before < 3000);
});

test("missing program says it exited, without taking down caller", { skip: skip }, async () => {
  const p = openGroup("/nao/existe", []);
  await once(p, "exit");
  assert.equal(p.exitCode, -1);
});

test("exit code reaches waiter", { skip: skip }, async () => {
  const [code] = await once(openGroup("bash", ["-c", "exit 7"]), "exit");
  assert.equal(code, 7);
});
