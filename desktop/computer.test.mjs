// The app's half of the Developer on this computer, with an engine of pretend: a program that writes down what it was told.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHomeDeveloper, doorCookies, trayLine } from "./computer.mjs";

const PROGRAM = `
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
const note = (o) => appendFileSync(process.env.NOTES, JSON.stringify(o) + "\\n"), say = (o) => console.log(JSON.stringify(o));
note({ argv: process.argv.slice(2), folder: process.env.BRAIN_WORKSPACE, leaks: Object.values(process.env).some((v) => v.includes("the-key")) });
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l); note(m);
  if (m.url) { say({ what: "state", status: "connected" }); say({ what: "working", cards: 1 }); if (existsSync(process.env.NOTES + ".crash")) process.exit(1); if (existsSync(process.env.NOTES + ".removed")) { say({ what: "ended", removed: true }); process.exit(0); } }
  if ((m.pause || m.stop) && !existsSync(process.env.NOTES + ".stuck")) process.exit(0);
});`;

async function open(t, { answer = { id: "c1", key: "the-key" }, status = 200, more = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "home-app-")), motor = join(root, "motor"), notes = join(root, "notes"); t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(motor, "ops", "pipeline", "link"), { recursive: true });
  writeFileSync(join(motor, "ops", "pipeline", "link", "computer.mjs"), PROGRAM); writeFileSync(join(motor, "ops", "pipeline", "link", "version.mjs"), "export const LINK_VERSION = 7;");
  const asked = [], server = createServer(async (q, r) => { let b = ""; for await (const p of q) b += p; asked.push({ url: q.url, headers: q.headers, body: JSON.parse(b) }); r.writeHead(status, { "content-type": "application/json" }); r.end(JSON.stringify(answer)); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); t.after(() => { server.closeAllConnections(); server.close(); });
  let kept = null; const awake = [], killed = [];
  const one = createHomeDeveloper({ folder: join(root, "developer"), name: "PC de casa", platform: "win32", store: { read: () => kept, write: (o) => { kept = o; } }, lock: (k) => `locked:${Buffer.from(k).toString("hex")}`, unlock: (k) => Buffer.from(k.slice(7), "hex").toString(),
    headers: async () => ({ cookie: "CF_Authorization=door" }), motor, prepare: async () => ({ node: process.execPath, env: { ...process.env, NOTES: notes } }), killTree: async (p) => { killed.push(p.pid); p.kill("SIGKILL"); }, awake: (on) => awake.push(on), waits: [30], stopMs: 300, ...more });
  t.after(() => one.close());
  const lines = () => (existsSync(notes) ? readFileSync(notes, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const until = async (fn) => { for (let i = 0; i < 200; i++) { if (await fn()) return; await new Promise((ok) => setTimeout(ok, 20)); } assert.fail(`never: ${fn} ${JSON.stringify(one.state())}`); };
  return { one, asked, lines, until, awake, killed, notes, url: `http://127.0.0.1:${server.address().port}`, kept: () => kept };
}

test("connects with the ticket, keeps the key locked, and hands it to the program only by its input", async (t) => {
  const p = await open(t);
  await p.one.connect({ url: p.url, ticket: "T" });
  await p.until(() => p.one.state().status === "connected");
  assert.deepEqual([p.asked[0].url, p.asked[0].body, p.asked[0].headers.cookie], ["/link/connect", { ticket: "T", name: "PC de casa", platform: "win32", version: 7 }, "CF_Authorization=door"]);
  assert.equal(JSON.stringify(p.kept()).includes("the-key"), false);
  const [born, first] = p.lines();
  assert.deepEqual([born.argv, born.leaks, born.folder.includes("developer")], [[], false, true]);
  assert.deepEqual(first, { url: p.url, key: "the-key", headers: { cookie: "CF_Authorization=door" } });
  await p.until(() => p.one.state().working === 1); assert.equal(p.awake.at(-1), true);
  await p.one.renew(); await p.until(() => p.lines().length === 3); assert.deepEqual(Object.keys(p.lines()[2]), ["headers"]);
  assert.equal(JSON.stringify(p.one.state()).includes("the-key"), false);
});

test("a refused ticket changes nothing, and says the server's reason", async (t) => {
  const p = await open(t, { status: 426, answer: { erro: "Atualize o Revy.", update: "computer" } });
  await assert.rejects(p.one.connect({ url: p.url, ticket: "T" }), (e) => e.message === "Atualize o Revy." && e.update === "computer");
  assert.deepEqual([p.kept(), p.one.state().status, p.lines()], [null, "off", []]);
});

test("the program fell: opens again; paused: stays closed, also after the app opens, until resumed", async (t) => {
  const p = await open(t), born = () => p.lines().filter((l) => l.argv).length;
  writeFileSync(`${p.notes}.crash`, ""); await p.one.connect({ url: p.url, ticket: "T" });
  await p.until(() => born() >= 3); rmSync(`${p.notes}.crash`);
  const steady = async () => { const n = born(); await new Promise((ok) => setTimeout(ok, 200)); return born() === n && p.one.state().status === "connected"; };
  await p.until(steady);
  await p.one.pause(); assert.deepEqual([p.one.state().paused, p.one.state().status, p.awake.at(-1)], [true, "off", false]);
  assert.deepEqual(p.lines().at(-1), { pause: true });
  const n = born(); await p.one.open(); await new Promise((ok) => setTimeout(ok, 150)); assert.equal(born(), n);
  await p.one.resume(); await p.until(() => born() === n + 1 && p.one.state().status === "connected");
});

test("a program that does not end is ended with all it opened", async (t) => {
  const p = await open(t); await p.one.connect({ url: p.url, ticket: "T" }); await p.until(() => p.one.state().status === "connected");
  writeFileSync(`${p.notes}.stuck`, ""); await p.one.close(); assert.equal(p.killed.length, 1);
});

test("removed there or here: the key leaves this computer and nothing opens again", async (t) => {
  const p = await open(t); writeFileSync(`${p.notes}.removed`, "");
  await p.one.connect({ url: p.url, ticket: "T" }); await p.until(() => p.one.state().status === "removed");
  assert.equal(p.one.state().url, null); await new Promise((ok) => setTimeout(ok, 120)); assert.equal(p.lines().filter((l) => l.argv).length, 1);
  rmSync(`${p.notes}.removed`); await p.one.connect({ url: p.url, ticket: "T2" }); await p.until(() => p.one.state().status === "connected");
  await p.one.remove(); const last = p.asked.at(-1);
  assert.deepEqual([p.one.state().url, last.url, last.body.name, last.headers.authorization, last.headers["x-revy-link"]], [null, "/link/do", "leave", "Bearer the-key", "7"]);
});

test("the same computer connecting again shows its old key, so its tasks stay its own; to another server it does not", async (t) => {
  const p = await open(t); await p.one.connect({ url: p.url, ticket: "T" }); await p.one.connect({ url: p.url, ticket: "T2" });
  assert.equal(p.asked.at(-1).body.previous, "the-key");
  await p.one.connect({ url: p.url.replace("127.0.0.1", "localhost"), ticket: "T3" }).catch(() => {}); assert.equal(p.asked.at(-1).body.ticket === "T3" ? p.asked.at(-1).body.previous : undefined, undefined);
});

test("removed there or here and connected again: the old key goes along, so its tasks come back; each server gets only its own", async (t) => {
  const p = await open(t), q = await open(t), last = () => p.asked.filter((a) => a.url === "/link/connect").at(-1).body;
  await p.one.connect({ url: p.url, ticket: "T" }); await p.one.remove();
  assert.deepEqual([p.one.state().url, JSON.stringify(p.kept()).includes("the-key")], [null, false]);
  await p.one.connect({ url: p.url, ticket: "T2" }); assert.equal(last().previous, "the-key");
  // To another server, and back.
  await p.one.connect({ url: q.url, ticket: "T3" }); assert.equal(q.asked.at(-1).body.previous, undefined);
  await p.one.connect({ url: p.url, ticket: "T4" }); assert.equal(last().previous, "the-key");
  // Another computer took its place: the server refuses the key.
  await p.until(() => p.one.state().status === "connected"); await p.one.close(); writeFileSync(`${p.notes}.removed`, ""); await p.one.open();
  await p.until(() => p.one.state().status === "removed"); rmSync(`${p.notes}.removed`);
  await p.one.connect({ url: p.url, ticket: "T5" }); assert.equal(last().previous, "the-key");
});

test("each server has a folder of its own, and is asked for with the cookie of its own door", async (t) => {
  const doors = [], p = await open(t, { more: { headers: async (url) => { doors.push(url); return {}; } } }), q = await open(t), born = () => p.lines().filter((l) => l.argv).map((l) => l.folder);
  await p.one.connect({ url: p.url, ticket: "T" }); await p.until(() => born().length === 1); await p.one.connect({ url: p.url, ticket: "T" }); await p.until(() => born().length === 2);
  doors.length = 0; await p.one.connect({ url: q.url, ticket: "T" }); await p.until(() => born().length === 3);
  const [a, again, b] = born(); assert.equal(a, again, "the same computer of the same server"); assert.notEqual(a, b, "the numbers of the cards start again on each server");
  assert.deepEqual([...new Set(doors)], [q.url]);
});

test("connecting, pausing and closing do not wait for the download, and what was closed does not open when it ends", async (t) => {
  let ready, asked = 0; const down = new Promise((ok) => { ready = ok; });
  const p = await open(t, { more: { prepare: async () => { asked++; await down; return { node: process.execPath, env: { ...process.env, NOTES: p.notes } }; } } }), quick = async (x) => { const since = Date.now(); await x; assert.ok(Date.now() - since < 1000, `${Date.now() - since} ms`); };
  await quick(p.one.connect({ url: p.url, ticket: "T" })); assert.equal(p.one.state().status, "starting");
  await quick(p.one.pause()); await quick(p.one.resume()); assert.equal(asked, 1, "one download at a time");
  await quick(p.one.close()); ready(); await p.one.settled(); await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual([p.lines(), p.one.state().status], [[], "off"]);
  await p.one.open(); await p.until(() => p.one.state().status === "connected");
});

test("only the cookie of the door in front of the server goes along, never the session", () => {
  assert.deepEqual(doorCookies([{ name: "painel_sessao", value: "s" }, { name: "CF_Authorization", value: "a" }, { name: "CF_AppSession", value: "b" }]), { cookie: "CF_Authorization=a; CF_AppSession=b" });
  assert.deepEqual(doorCookies([{ name: "painel_sessao", value: "s" }]), {});
});

test("the tray says how it is", () => {
  const line = (o) => trayLine({ status: "connected", update: null, working: 0, paused: false, ...o });
  assert.deepEqual([line({}), line({ working: 1 }), line({ working: 3 }), line({ paused: true }), line({ status: "away" }), line({ status: "update", update: "computer" }), line({ status: "signin" })],
    ["Desenvolvedor: ligado, sem tarefas agora", "Desenvolvedor: 1 tarefa trabalhando aqui", "Desenvolvedor: 3 tarefas trabalhando aqui", "Desenvolvedor: pausado neste computador", "Desenvolvedor: sem conexão com o servidor", "Desenvolvedor: atualize o Revy Agents deste computador", "Desenvolvedor: entre de novo no servidor"]);
});
