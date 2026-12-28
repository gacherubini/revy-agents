// The Developer of a server working on this computer (ops/pipeline/link/computer.mjs of the engine): connects it, keeps its program open and says how it is.
// Knows nothing of Electron: main.mjs gives it the safe storage, the cookies and where to keep things, so it is tested with plain node.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";

const WAITS = [2_000, 5_000, 15_000, 60_000, 300_000], STEADY_MS = 120_000, STOP_MS = 10_000;
// Only what the door in front of the server asks for (Cloudflare Access). The person's session in Revy stays out: this program has its own key.
export const doorCookies = (cookies) => { const l = cookies.filter((c) => /^CF_/.test(c.name)); return l.length ? { cookie: l.map((c) => `${c.name}=${c.value}`).join("; ") } : {}; };

// `motor`: the folder of the engine. `prepare()`: { node, env }, with Claude Code downloaded. `store`: { read(), write(o) }, of { url, id, name, key, paused, before: [{ url, key }] }, with the keys already
// locked by `lock`/`unlock`. `headers(url)`: what the door of that server asks for. `awake(on)`: keep the computer from sleeping. `killTree(child)`.
export function createHomeDeveloper({ folder, store, lock, unlock, motor, headers = async () => ({}), prepare, killTree, awake = () => {}, onChange = () => {}, log = () => {}, name = "", fetch: call = fetch, start: open = spawn, waits = WAITS, stopMs = STOP_MS, platform = process.platform }) {
  let child = null, status = "off", update = null, working = 0, tries = 0, timer = null, wanted = false, turn = Promise.resolve(), problem = null, preparing = null, round = 0;
  const change = (o = {}) => {
    ({ status = status, update = update, working = working, problem = problem } = o);
    awake(status === "connected" && working > 0);
    onChange(state());
  };
  const state = () => { const c = now(); return { url: c?.url ?? null, name: c?.name ?? null, paused: c?.paused === true, status, update, working, problem }; };
  const tell = (p, o) => { try { p.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* it is gone */ } };
  // One thing at a time: connect, pause and close cross each other when the person clicks fast.
  const inTurn = (fn) => (turn = turn.then(fn, fn));

  // The key of now, and the ones this computer already had on each server: shown when it connects there again, it comes back as itself, with its tasks.
  const now = () => { const c = store.read(); return c?.key ? c : null; };
  const keysOf = (c) => [...(c?.before ?? []).filter((b) => b.url !== c.url || !c.key), ...(c?.key ? [{ url: c.url, key: c.key }] : [])];
  const openKey = (key) => { try { return unlock(key); } catch { return undefined; } }; // the safe of the system was reset
  // Each computer of each server has a folder of its own: the numbers of the cards start again on every server.
  const folderOf = (c) => join(folder, createHash("sha256").update(`${c.url} ${c.id}`).digest("hex").slice(0, 16));
  // One download at a time, and nobody waits for it: it takes minutes the first time.
  const ready = () => (preparing ??= (async () => prepare())().finally(() => { preparing = null; }));

  function run() {
    clearTimeout(timer);
    const c = now(), mine = ++round;
    if (child || !wanted || !c || c.paused) return;
    change({ status: "starting", update: null });
    launch(c, () => mine === round && wanted && !child);
  }
  async function launch(c, current) {
    const since = Date.now(), home = folderOf(c);
    let p;
    try {
      const { node, env } = await ready(), extra = await headers(c.url);
      if (!current()) return;
      mkdirSync(home, { recursive: true });
      const key = unlock(c.key);
      p = child = open(node, [join(motor, "ops", "pipeline", "link", "computer.mjs")], { cwd: home, env: { ...env, BRAIN_WORKSPACE: home }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      p.stdin.on("error", () => {});
      tell(p, { url: c.url, key, headers: extra });
    } catch (e) {
      log(`developer here: ${e.message}`);
      if (current()) again(since, e.message);
      return;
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
  function forget() { wanted = false; store.write({ before: keysOf(store.read()) }); change({ status: "removed", update: null, working: 0, problem: null }); }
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
    wanted = false; round++; clearTimeout(timer);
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
      const keys = keysOf(store.read()), old = keys.find((k) => k.url === url), previous = old && openKey(old.key), version = await linkVersion(motor);
      const r = await call(`${url}/link/connect`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { ...(await headers(url)), "content-type": "application/json" },
        body: JSON.stringify({ ticket, name, platform, version, ...(previous && { previous }) }) });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d?.key) throw Object.assign(new Error(d?.erro ?? `o servidor respondeu ${r.status}`), { update: d?.update });
      await halt();
      store.write({ url, id: String(d.id), name, key: lock(d.key), paused: false, before: keys.filter((k) => k.url !== url).slice(-10) });
      wanted = true; tries = 0; run();
      return state();
    }),
    open: () => inTurn(async () => { wanted = true; tries = 0; run(); }),
    pause: () => inTurn(async () => { const c = now(); if (!c) return; store.write({ ...c, paused: true }); await halt({ pause: true }); }),
    resume: () => inTurn(async () => { const c = now(); if (!c) return; store.write({ ...c, paused: false }); wanted = true; tries = 0; run(); }),
    // The door renewed its sign-in.
    renew: async () => { const p = child, c = now(); if (p && c) tell(p, { headers: await headers(c.url) }); },
    // From this side: the server forgets the computer too. Without answer from there the key leaves anyway: nothing connects with it from here again.
    remove: () => inTurn(async () => {
      const c = now();
      await halt();
      if (c) {
        const version = await linkVersion(motor).catch(() => 0);
        await call(`${c.url}/link/do`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { ...(await headers(c.url)), "content-type": "application/json", authorization: `Bearer ${unlock(c.key)}`, "x-revy-link": String(version) },
          body: JSON.stringify({ id: randomUUID(), name: "leave", args: [] }) }).catch((e) => log(`developer here: ${e.message}`));
      }
      forget();
    }),
    close: () => inTurn(() => halt()),
    // The download that was going on ended.
    settled: async () => { await preparing?.catch(() => {}); },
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
