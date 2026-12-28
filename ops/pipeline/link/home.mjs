// The home end of the link (server.mjs has the messages). `banco` stands for the database in the pipeline that runs here. What cannot be delivered waits and
// goes again, with the same `id`, until the server answers or refuses this computer.
import { randomUUID } from "node:crypto";
import { decode, decodeError, encode, encodeError, remoteCards } from "./operations.mjs";

// The server is updating or the network fell: worth asking again. Anything else is an answer.
const PASSES = (status) => status === 429 || status >= 500;

export function connectHome({ url, key, fetch: get = fetch, onAction, headers = {}, retryMs = (n) => Math.min(30_000, 500 * 2 ** n), onTime = () => {} }) {
  const end = new AbortController(), state = { refused: false, retries: 0, lastAnswer: null };
  const pause = (ms) => new Promise((ok) => { const done = () => { clearTimeout(t); end.signal.removeEventListener("abort", done); ok(); }, t = setTimeout(done, ms); end.signal.addEventListener("abort", done, { once: true }); });
  async function request(path, options = {}) {
    for (let n = 0; ; n++) {
      if (end.signal.aborted) throw Object.assign(new Error("the link is closed"), { status: 503 });
      try {
        const r = await get(`${url}${path}`, { ...options, signal: AbortSignal.any([end.signal, AbortSignal.timeout(60_000)]), redirect: "manual", headers: { ...headers, authorization: `Bearer ${key}`, "content-type": "application/json" } });
        // Text that is not ours is a page in the way (a sign-in one, an error of the proxy).
        const text = await r.text(); let body = null;
        try { body = JSON.parse(text); } catch { /* not an answer */ }
        if (body && !PASSES(r.status)) {
          state.lastAnswer = Date.now();
          if (r.status === 401) state.refused = true;
          if (r.status !== 200) throw Object.assign(decodeError(body.error ?? { message: `HTTP ${r.status}` }), { status: r.status, answered: true });
          return body;
        }
      } catch (e) { if (e?.answered) throw e; }
      state.retries++;
      await pause(retryMs(n));
    }
  }
  async function ask(name, args) {
    const began = performance.now(), body = JSON.stringify({ id: randomUUID(), name, args: encode(args) });
    const { result, error } = await request("/link/do", { method: "POST", body });
    onTime(name, performance.now() - began);
    if (error) throw decodeError(error);
    return decode(result);
  }
  // Each action runs once, even if the server sends it again because the answer was lost.
  const taken = new Set();
  async function listen() {
    let done = [];
    while (!end.signal.aborted && !state.refused) {
      const body = await request(`/link/next?done=${done.join(",")}`).catch(() => null);
      if (!body) break;
      done = body.actions.map((a) => a.seq);
      for (const { seq, name, args } of body.actions) {
        if (taken.has(seq)) continue;
        taken.add(seq);
        // Not waited for: a long one must not hold the Stop that comes after it.
        const doing = (async () => onAction(name, decode(args)))();
        doing.then((result) => ask("action-done", [{ seq, result }]), (e) => ask("action-done", [{ seq, error: encodeError(e) }])).catch(() => {});
      }
    }
  }
  const listening = onAction ? listen() : Promise.resolve();
  return { banco: remoteCards(ask), ask, state: () => ({ ...state }), close: () => end.abort(), closed: () => listening };
}
