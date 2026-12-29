// Does the engine of an installed app open the program of the Developer on the person's computer (ops/pipeline/link/computer.mjs)? It is given a server that does not
// know this computer: it has to load, reach it, hear no and end by itself. Used by the proofs of the installed app (mac-end-to-end.mjs, windows-update.mjs).
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** `node`: the app's, or one that runs as node. Returns the requests the server got; throws with what the program said. */
export async function developerStarts({ node, motor, env = process.env, limitMs = 60_000 }) {
  const home = mkdtempSync(join(tmpdir(), "revy-developer-")), asked = [];
  const server = createServer((q, r) => { asked.push(q.headers.authorization); r.writeHead(401, { "content-type": "application/json" }); r.end(JSON.stringify({ error: { message: "not connected" } })); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const child = spawn(node, [join(motor, "ops", "pipeline", "link", "computer.mjs")], { cwd: home, env: { ...env, ELECTRON_RUN_AS_NODE: "1", BRAIN_MOTOR: motor, BRAIN_WORKSPACE: home }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { said += d; });
  child.stdin.on("error", () => {});
  child.stdin.write(`${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, key: "a-key" })}\n`);
  const limit = setTimeout(() => child.kill("SIGKILL"), limitMs);
  try {
    await new Promise((ok, no) => { child.on("error", no); child.on("close", ok); });
    if (!asked.length || !/"status":"removed"/.test(said)) throw new Error(`the Developer's program did not start:\n${said.slice(-3000)}`);
    return asked;
  } finally {
    clearTimeout(limit); server.closeAllConnections(); server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
