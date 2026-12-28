// The home program while it cannot reach the server: it still hears the app.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PROGRAM = fileURLToPath(new URL("computer.mjs", import.meta.url));
async function start(t) {
  const seen = [], server = createServer((q, r) => { seen.push(q.headers.cookie ?? ""); r.writeHead(302, { location: "https://door.example/sign-in" }); r.end(); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); t.after(() => { server.closeAllConnections(); server.close(); });
  const folder = mkdtempSync(join(tmpdir(), "home-program-")), child = spawn(process.execPath, [PROGRAM], { cwd: folder, env: { ...process.env, BRAIN_WORKSPACE: folder }, stdio: ["pipe", "pipe", "ignore"] });
  const gone = new Promise((ok) => child.on("exit", ok)); t.after(async () => { child.kill("SIGKILL"); await gone; rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  let said = ""; child.stdout.on("data", (d) => { said += d; });
  const until = async (fn) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((ok) => setTimeout(ok, 25)); } assert.fail(`never: ${fn} ${said}`); };
  child.stdin.write(`${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, key: "k", headers: { cookie: "CF_Authorization=old" } })}\n`);
  await until(() => said.includes('"signin"'));
  return { child, seen, until, tell: (o) => child.stdin.write(`${JSON.stringify(o)}\n`), ended: (ms) => Promise.race([gone.then(() => true), new Promise((ok) => setTimeout(ok, ms, false))]) };
}

test("signed in again at the door while starting: the new sign-in is used", async (t) => {
  const p = await start(t); p.tell({ headers: { cookie: "CF_Authorization=new" } });
  await p.until(() => p.seen.includes("CF_Authorization=new"));
});
test("told to stop while starting: it ends", async (t) => { const p = await start(t); p.tell({ stop: true }); assert.equal(await p.ended(5000), true); });
test("the app fell while it was starting: it ends", async (t) => { const p = await start(t); p.child.stdin.end(); assert.equal(await p.ended(5000), true); });
