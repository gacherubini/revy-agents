// The home end of the link (server.mjs says what crosses it). `banco` stands for the database in the pipeline that runs here. What cannot be delivered waits and
// goes again, with the same `id`, until the server answers or refuses this computer.
import { randomUUID } from "node:crypto";
import { LINK_VERSION, decode, decodeError, encode, encodeError, remoteCards } from "./operations.mjs";

// The server is updating or the network fell: worth asking again. Anything else is an answer.
const PASSES = (status) => status === 429 || status >= 500;

// `before(name, args)`: what an action needs before it starts. The actions of one card start in the order they were asked; Stop and a look wait for nobody.
const AT_ONCE = /^(look\..*|parar|arquivosMudados|fileChange)$/, HALFWAY = "O seu computador parou no meio. Confira a tarefa e tente de novo.";

export function connectHome({ url, key, fetch: get = fetch, onAction, before = async () => {}, headers = () => ({}), retryMs = (n) => Math.min(30_000, 500 * 2 ** n), onState = () => {} }) {
  const end = new AbortController(), state = { status: "connecting", update: null, retries: 0 };
  // connecting, connected, away (no answer), signin (a sign-in page answers in its place), update (`update`: which side), removed.
  const turn = (status, update = null) => { if (state.status !== status) { Object.assign(state, { status, update }); onState({ ...state }); } };
  const pause = (ms) => new Promise((ok) => { const done = () => { clearTimeout(t); end.signal.removeEventListener("abort", done); ok(); }, t = setTimeout(done, ms); end.signal.addEventListener("abort", done, { once: true }); });
  async function request(path, options = {}) {
    for (let n = 0; ; n++) {
      if (end.signal.aborted) throw Object.assign(new Error("the link is closed"), { status: 503 });
      try {
        const r = await get(`${url}${path}`, { ...options, signal: AbortSignal.any([end.signal, AbortSignal.timeout(options.timeout ?? 60_000)]), redirect: "manual",
          headers: { ...headers(), "content-type": "application/json", ...options.headers, authorization: `Bearer ${key}`, "x-revy-link": String(LINK_VERSION) } });
        if (options.raw && r.status === 200) { turn("connected"); return r; }
        // Text that is not ours is a page in the way: a sign-in one, or an error of the proxy.
        const text = await r.text(); let body = null;
        try { body = JSON.parse(text); } catch { /* not an answer */ }
        if (body && r.status === 426 && body.update) turn("update", body.update);
        else if (body && !PASSES(r.status)) {
          turn(r.status === 401 ? "removed" : "connected");
          if (r.status !== 200) throw Object.assign(decodeError(body.error ?? { message: `HTTP ${r.status}` }), { status: r.status, answered: true });
          return body;
        } else turn(!body && (r.status < 400 || r.status === 401 || r.status === 403) ? "signin" : "away");
      } catch (e) {
        if (e?.answered) throw e;
        if (!end.signal.aborted) turn("away");
      }
      state.retries++;
      await pause(retryMs(n));
    }
  }
  async function ask(name, args) {
    const body = JSON.stringify({ id: randomUUID(), name, args: encode(args) });
    const { result, error } = await request("/link/do", { method: "POST", body });
    if (error) throw decodeError(error);
    return decode(result);
  }
  // The actions being done here: the server does not send them again while this process lives. If it dies midway, they come back in the next one.
  const have = new Set(), lines = new Map(), run = randomUUID();
  async function act({ id, name, args, once }) {
    const given = decode(args), one = Number(given[0]?.numero ?? given[0]);
    if (!AT_ONCE.test(name)) {
      const ready = (lines.get(one) ?? Promise.resolve()).then(() => before(name, given)), line = ready.catch(() => {});
      lines.set(one, line); line.then(() => { if (lines.get(one) === line) lines.delete(one); });
      await ready;
    }
    if (once && !(await ask("action-take", [id, run]))) throw Object.assign(new Error(HALFWAY), { status: 409 });
    return onAction(name, given);
  }
  async function listen() {
    while (!end.signal.aborted && state.status !== "removed") {
      const body = await request(`/link/next?have=${[...have].join(",")}`).catch(() => null);
      if (!body) { await pause(retryMs(3)); continue; }
      for (const action of body.actions) {
        const { id } = action;
        if (have.has(id)) continue;
        have.add(id);
        // Not waited for: a long one must not hold the Stop that comes after it.
        act(action).then((result) => ask("action-done", [{ id, result }]), (e) => ask("action-done", [{ id, error: encodeError(e) }])).then(() => have.delete(id), () => {});
      }
    }
  }
  const listening = onAction ? listen() : Promise.resolve();
  return { banco: remoteCards(ask), ask, request, state: () => ({ ...state }), close: () => end.abort(), closed: () => listening };
}
