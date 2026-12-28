// The Developer of a server working on this computer (ops/pipeline/link/computer.mjs of the engine): connects it, keeps its program open and says how it is.
// Knows nothing of Electron: main.mjs gives it the safe storage, the cookies and where to keep things, so it is tested with plain node.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const WAITS = [2_000, 5_000, 15_000, 60_000, 300_000], STEADY_MS = 120_000, STOP_MS = 10_000;
// Only what the door in front of the server asks for (Cloudflare Access). The person's session in Revy stays out: this program has its own key.
export const doorCookies = (cookies) => { const l = cookies.filter((c) => /^CF_/.test(c.name)); return l.length ? { cookie: l.map((c) => `${c.name}=${c.value}`).join("; ") } : {}; };

// `motor`: the folder of the engine. `prepare()`: { node, env }, with Claude Code downloaded. `store`: { read(), write(o) }, of { url, name, key, paused }, with the key already locked by
// `lock`/`unlock`. `headers()`: what the door asks for. `awake(on)`: keep the computer from sleeping. `killTree(child)`.
export function createHomeDeveloper({ folder, store, lock, unlock, motor, headers = async () => ({}), prepare, killTree, awake = () => {}, onChange = () => {}, log = () => {}, name = "", fetch: call = fetch, start: open = spawn, waits = WAITS, stopMs = STOP_MS, platform = process.platform }) {
  let child = null, status = "off", update = null, working = 0, tries = 0, timer = null, wanted = false, turn = Promise.resolve(), problem = null;
  const change = (o = {}) => {
    ({ status = status, update = update, working = working, problem = problem } = o);
    awake(status === "connected" && working > 0);
    onChange(state());
  };
  const state = () => { const c = store.read(); return { url: c?.url ?? null, name: c?.name ?? null, paused: c?.paused === true, status, update, working, problem }; };
  const tell = (p, o) => { try { p.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* it is gone */ } };
  // One thing at a time: connect, pause and close cross each other when the person clicks fast.
  const inTurn = (fn) => (turn = turn.then(fn, fn));

  async function run() {
    clearTimeout(timer);
    const c = store.read();
    if (child || !wanted || !c?.url || !c.key || c.paused) return;
    change({ status: "starting", update: null });
    let p, since = Date.now();
    try {
      const { node, env } = await prepare();
      if (!wanted || store.read()?.key !== c.key) return;
      mkdirSync(folder, { recursive: true });
      const key = unlock(c.key), extra = await headers();
      p = child = open(node, [join(motor, "ops", "pipeline", "link", "computer.mjs")], { cwd: folder, env: { ...env, BRAIN_WORKSPACE: folder }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      p.stdin.on("error", () => {});
      tell(p, { url: c.url, key, headers: extra });
    } catch (e) {
      log(`developer here: ${e.message}`);
      return again(since, e.message);
    }
    p.stderr.on("data", (d) => log(`developer here: ${String(d).trim().slice(0, 500)}`));
    createInterface({ input: p.stdout }).on("line", (l) => {
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.what === "state") change({ status: m.status, update: m.update ?? null, ...(m.status === "connected" && { problem: null }) });
      else if (m.what === "working") change({ working: m.cards });
      else if (m.what === "error") { log(`developer here: ${m.message}`); if (status !== "connected") change({ problem: m.message }); }
      else if (m.what === "ended" && m.removed) forget();
    });
    p.on("error", (e) => log(`developer here: ${e.message}`));
    p.on("close", () => { if (child === p) { child = null; again(since); } });
  }
  function forget() { wanted = false; store.write(null); change({ status: "removed", update: null, working: 0, problem: null }); }
  function again(since, why = null) {
    working = 0;
    if (!wanted) return change({ working: 0 });
    if (Date.now() - since > STEADY_MS) tries = 0;
    const wait = waits[Math.min(tries++, waits.length - 1)];
    change({ status: "away", problem: why ?? problem });
    timer = setTimeout(() => inTurn(run), wait);
    timer.unref?.();
  }
  async function halt(message = { stop: true }) {
    wanted = false; clearTimeout(timer);
    const p = child; child = null;
    if (p) {
      const over = new Promise((ok) => p.on("close", ok));
      tell(p, message);
      const late = await Promise.race([over.then(() => false), new Promise((ok) => setTimeout(ok, stopMs, true))]);
      if (late) await killTree(p);
    }
    change({ status: "off", update: null, working: 0, problem: null });
  }

  return {
    state,
    // Gives the server the ticket its owner's screen made, and keeps the key. The person already said yes, on this computer.
    connect: ({ url, ticket }) => inTurn(async () => {
      const before = store.read(), version = await linkVersion(motor);
      const r = await call(`${url}/link/connect`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { ...(await headers()), "content-type": "application/json" },
        body: JSON.stringify({ ticket, name, platform, version, ...(before?.url === url && before.key && { previous: unlock(before.key) }) }) });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d?.key) throw Object.assign(new Error(d?.erro ?? `o servidor respondeu ${r.status}`), { update: d?.update });
      await halt();
      store.write({ url, name, key: lock(d.key), paused: false });
      wanted = true; tries = 0; await run();
      return state();
    }),
    open: () => inTurn(async () => { wanted = true; tries = 0; await run(); }),
    pause: () => inTurn(async () => { const c = store.read(); if (!c) return; store.write({ ...c, paused: true }); await halt({ pause: true }); }),
    resume: () => inTurn(async () => { const c = store.read(); if (!c) return; store.write({ ...c, paused: false }); wanted = true; tries = 0; await run(); }),
    // The door renewed its sign-in.
    renew: async () => { if (child) tell(child, { headers: await headers() }); },
    // From this side: the server forgets the computer too. Without answer from there the key leaves anyway: nothing connects with it from here again.
    remove: () => inTurn(async () => {
      const c = store.read();
      await halt();
      if (c?.key) {
        const version = await linkVersion(motor).catch(() => 0);
        await call(`${c.url}/link/do`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { ...(await headers()), "content-type": "application/json", authorization: `Bearer ${unlock(c.key)}`, "x-revy-link": String(version) },
          body: JSON.stringify({ id: randomUUID(), name: "leave", args: [] }) }).catch((e) => log(`developer here: ${e.message}`));
      }
      forget();
    }),
    close: () => inTurn(() => halt()),
  };
}

// What the tray says.
export function trayLine({ status, update, working, paused }) {
  if (paused) return "Desenvolvedor: pausado neste computador";
  if (update === "computer") return "Desenvolvedor: atualize o Revy Agents deste computador";
  if (update === "server") return "Desenvolvedor: atualize o Revy do servidor";
  if (status === "signin") return "Desenvolvedor: entre de novo no servidor";
  if (status === "connected") return working === 0 ? "Desenvolvedor: ligado, sem tarefas agora" : working === 1 ? "Desenvolvedor: 1 tarefa trabalhando aqui" : `Desenvolvedor: ${working} tarefas trabalhando aqui`;
  return status === "starting" ? "Desenvolvedor: preparando" : "Desenvolvedor: sem conexão com o servidor";
}

const linkVersion = async (motor) => (await import(pathToFileURL(join(motor, "ops", "pipeline", "link", "version.mjs")).href)).LINK_VERSION;
