import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { matarArvore } from "./tree.mjs";

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("detached: follows a running child; one that already exited is not followed, because its pid may be someone else's", { skip: process.platform === "win32" }, async (t) => {
  const script = 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { detached: true, stdio: "ignore" }); console.log(c.pid); setTimeout(() => {}, 20000)';
  const parent = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
  const loose = Number(await new Promise((ok) => parent.stdout.once("data", ok)));
  t.after(() => { for (const pid of [parent.pid, loose]) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } });
  const as = (exitCode, signalCode) => ({ pid: parent.pid, exitCode, signalCode, kill: () => {} });
  for (const exited of [as(0, null), as(null, "SIGKILL")]) matarArvore(exited, { detached: true });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(alive(loose), true);
  matarArvore(as(null, null), { detached: true });
  for (const end = Date.now() + 5000; alive(loose) && Date.now() < end;) await new Promise((r) => setTimeout(r, 20));
  assert.equal(alive(loose), false);
});
