// The server's end of the link to the person's computer. Home always opens the connection:
//   POST /link/do { id, name, args }   an operation of the cards, or one of `services`. The same `id` again gets the first answer: home repeats what it lost.
//   GET /link/next?done=1,2            what the person did on a card, waiting up to `waitMs` for something. `done`: the ones home already has.
// Proof (docs/superpowers/plans/2026-12-28-developer-on-your-computer-proof.md): answers and actions live in memory, so a server restart loses them.
import { createHash, timingSafeEqual } from "node:crypto";
import { OPERATIONS, decode, decodeError, encode, encodeError, runOperation } from "./operations.mjs";

export const hashOf = (key) => createHash("sha256").update(String(key)).digest("hex");
const MAX_BODY = 8 * 1024 * 1024, MAX_ANSWERS = 2000;
const refuse = (status, message) => Object.assign(new Error(message), { status });

async function bodyOf(request) {
  const parts = []; let size = 0;
  for await (const p of request) { if ((size += p.length) > MAX_BODY) throw refuse(413, "too large"); parts.push(p); }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

export function createLink({ banco, keyHash, services = {}, waitMs = 25_000 }) {
  let hash = keyHash, seq = 0, wake = () => {};
  const answers = new Map(), actions = new Map(), seen = { at: null };
  const allowed = (request) => {
    const given = Buffer.from(hashOf(/^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? ""), "hex");
    return hash !== null && timingSafeEqual(given, Buffer.from(hash, "hex"));
  };
  async function run(name, args) {
    if (name === "action-done") {
      const [{ seq: which, result, error }] = args, a = actions.get(which);
      if (a) { actions.delete(which); if (error) a.no(decodeError(error)); else a.ok(result); }
      return null;
    }
    if (OPERATIONS.includes(name)) return runOperation(banco, name, args);
    if (!Object.hasOwn(services, name)) throw refuse(400, `not on the list: ${name}`);
    return services[name](...args);
  }
  function answerOnce({ id, name, args }) {
    if (typeof id !== "string" || typeof name !== "string" || !Array.isArray(args)) throw refuse(400, "malformed");
    if (!answers.has(id)) {
      answers.set(id, run(name, decode(args)).then((r) => ({ result: encode(r) }), (e) => ({ error: encodeError(e) })));
      if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value);
    }
    return answers.get(id);
  }
  async function next(done, signal) {
    for (const n of done) { const a = actions.get(n); if (a) a.taken = true; }
    const waiting = () => [...actions].filter(([, a]) => !a.taken).map(([n, a]) => ({ seq: n, name: a.name, args: encode(a.args) }));
    if (!waiting().length) await new Promise((ok) => { const t = setTimeout(ok, waitMs), end = () => { clearTimeout(t); ok(); }; wake = end; signal.addEventListener("abort", end, { once: true }); });
    // Stop goes first.
    return waiting().sort((a, b) => (b.name === "parar") - (a.name === "parar") || a.seq - b.seq);
  }
  return {
    async handle(request, response) {
      const send = (status, body) => { response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify(body)); };
      try {
        if (!allowed(request)) return send(401, { error: { message: "this computer is not connected", status: 401 } });
        seen.at = Date.now();
        const url = new URL(request.url, "http://link");
        if (request.method === "POST" && url.pathname === "/link/do") return send(200, await answerOnce(await bodyOf(request)));
        if (request.method === "GET" && url.pathname === "/link/next") {
          const gone = new AbortController(); response.on("close", () => gone.abort());
          return send(200, { actions: await next((url.searchParams.get("done") ?? "").split(",").filter(Boolean).map(Number), gone.signal) });
        }
        return send(404, { error: { message: "not found", status: 404 } });
      } catch (e) { return send(e?.status ?? 400, { error: encodeError(e) }); }
    },
    // Something the person did: settles when home did it, however long it takes to come back.
    ask: (name, args) => new Promise((ok, no) => { actions.set(++seq, { name, args, ok, no, taken: false }); wake(); }),
    remove() { hash = null; wake(); },
    lastSeen: () => seen.at,
    close() { wake(); },
  };
}
