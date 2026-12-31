// The server's end of the link to the person's computer. Home always opens the connection, with its key and the version of the link:
//   POST /link/do { id, name, args }   an operation of the cards, or one of `services`. The same `id` again gets the first answer: home repeats what it lost.
//   GET /link/next?have=id,id          what the person did on a card, waiting up to `waitMs` for something. `have`: the ones home is already doing.
//      One marked `once` had to happen now: home asks for it ("action-take") right before doing it, and gets a no if the person was already told it did not happen.
//   GET and PUT /link/file             a card's file (files.mjs)
// What must survive a restart of this server is in the database: the answer to a write goes in the same transaction as the write, so a repeated request never
// writes twice; and an action waits there until the computer says it did it.
import { randomUUID } from "node:crypto";
import { atPlace } from "../cards.mjs";
import { LINK_VERSION, OPERATIONS, READS, decode, decodeError, encode, encodeError, runOperation } from "./operations.mjs";

const MAX_BODY = 8 * 1024 * 1024, WRITTEN_EVERY = 60_000;
// Longer than one wait of `next`: past it the computer is off, asleep or without internet.
export const AWAY_MS = 45_000, BACK_MS = 3000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const refuse = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
// What a person reads: the others are for the app.
const NEEDS_ON = "Isso precisa do seu computador ligado, com o Revy aberto.", NO_ANSWER = "O seu computador não respondeu. Tente de novo.";

// The database away (restarting, too many connections) is not an answer: home asks again.
const passing = (e) => { const code = String(e?.cause?.code ?? e?.code ?? ""); return e?.status === 503 || !e?.status && (/^(08|53|57)/.test(code) || /^E[A-Z]{3,}/.test(code)); };

async function bodyOf(request) {
  const parts = []; let size = 0;
  for await (const p of request) { if ((size += p.length) > MAX_BODY) throw refuse(413, "too large"); parts.push(p); }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw refuse(400, "malformed"); }
}

// Asked all the time and safe to run again: their answers are not kept in the database. `steps` alone would show twice, so its last ids are remembered here.
const REPEATS = new Set(["steps", "alive", "context", "files.list", "turn"]), MAX_IDS = 200;

// `services`: { name: (computer, ...args) => answer }. `files`: files.mjs, or null. `written(computer, name, args)`: after each write of a card.
// `late(computer, { name, card }, error)`: an action failed there when nobody was waiting for its answer any more.
export function createLink({ banco, computers, services = {}, files = null, written: afterWrite = () => {}, late: afterLate = () => {}, waitMs = 25_000, now = () => Date.now() }) {
  const seen = new Map(), written = new Map(), sleeping = new Map(), waiting = new Map(), running = new Map(), older = new Map(), shown = new Set(), unkept = new Map();
  let closed = false;
  const wake = (computer) => { const w = sleeping.get(computer); sleeping.delete(computer); w?.(); };
  const online = (computer) => sleeping.has(computer) || now() - (seen.get(computer) ?? -Infinity) < AWAY_MS;

  async function who(request) {
    const c = await computers.byKey(/^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1]);
    if (!c) throw refuse(401, "this computer is not connected");
    const version = Number(request.headers["x-revy-link"]);
    seen.set(c.id, now());
    if (version !== LINK_VERSION) { seen.delete(c.id); older.set(c.id, version < LINK_VERSION ? "computer" : "server"); throw refuse(426, "the app and the server have different versions", { update: older.get(c.id) }); }
    older.delete(c.id);
    if (now() - (written.get(c.id) ?? -Infinity) > WRITTEN_EVERY) { written.set(c.id, now()); await computers.touch(c.id, version); }
    return c;
  }

  const answerOf = async (q, computer, id) => (await q.consultar("select answer from developer_link_answers where computer = $1 and id = $2", [computer, id])).rows[0]?.answer;
  const keep = (q, computer, id, answer) => q.consultar("insert into developer_link_answers (computer, id, answer) values ($1, $2, $3) on conflict do nothing returning id", [computer, id, JSON.stringify(answer)]);
  async function write(c, id, name, args) {
    const computer = c.id, r = await banco.transacao(async (run) => {
      const q = { consultar: run };
      // The row is the turn: the same request arriving twice at once waits here for the first to finish, and then reads its answer.
      if (!(await keep(q, computer, id, null)).rows.length) return answerOf(q, computer, id);
      const answer = { result: encode(await runOperation(atPlace(q, computer), name, args)) };
      await q.consultar("update developer_link_answers set answer = $3 where computer = $1 and id = $2", [computer, id, JSON.stringify(answer)]);
      return answer;
    });
    afterWrite(c, name, args);
    return r;
  }
  // Who is signed in there, and how an app opened there is, are only for whoever asked: not kept with the answers.
  async function actionDone(c, { id, result, error }) {
    const { rows: [first] } = await banco.consultar("update developer_link_actions set done = now(), result = case when name = 'look.claude' or name like 'look.app.%' then null else $3::jsonb end where id = $1 and computer = $2 and done is null returning name, card", [id, c.id, JSON.stringify(error ? { error } : { result: encode(result) })]);
    const w = waiting.get(id);
    waiting.delete(id);
    if (error) w?.no(decodeError(error)); else w?.ok(result);
    if (error && first && !w) afterLate(c, { name: first.name, card: first.card === null ? null : Number(first.card) }, decodeError(error));
    return null;
  }
  const take = async (computer, id, run) => (await banco.consultar("update developer_link_actions set taken_by = $3 where id = $1 and computer = $2 and done is null and (taken_by is null or taken_by = $3) returning id", [id, computer, run])).rows.length === 1;
  async function service(c, id, name, args) {
    if (REPEATS.has(name)) {
      if (name === "steps") { if (shown.has(id)) return { result: null }; shown.add(id); if (shown.size > MAX_IDS) shown.delete(shown.values().next().value); }
      return { result: encode(await services[name](c, ...args)) };
    }
    // It already happened, and the database failed right after: only the writing is still missing. A notice must not go out twice.
    const key = `${c.id} ${id}`;
    if (!unkept.has(key)) {
      const before = await answerOf(banco, c.id, id);
      if (before) return before;
      unkept.set(key, { result: encode(await services[name](c, ...args)) });
      if (unkept.size > MAX_IDS) unkept.delete(unkept.keys().next().value);
    }
    const answer = unkept.get(key);
    await keep(banco, c.id, id, answer);
    unkept.delete(key);
    return answer;
  }
  async function answer(c, { id, name, args }) {
    if (!UUID.test(id ?? "") || typeof name !== "string" || !Array.isArray(args)) throw refuse(400, "malformed");
    const given = decode(args);
    if (name === "action-done") return { result: await actionDone(c, given[0] ?? {}) };
    if (name === "action-take") return { result: UUID.test(given[0]) && UUID.test(given[1]) && await take(c.id, given[0], given[1]) };
    if (READS.includes(name)) return { result: encode(await runOperation(atPlace(banco, c.id), name, given)) };
    if (!OPERATIONS.includes(name) && !Object.hasOwn(services, name)) throw refuse(400, `not on the list: ${name}`);
    // The same request while the first still runs shares its answer.
    const key = `${c.id} ${id}`;
    if (!running.has(key)) running.set(key, (OPERATIONS.includes(name) ? write(c, id, name, given) : service(c, id, name, given)).finally(() => running.delete(key)));
    return running.get(key);
  }

  const toDo = async (computer, have) => (await banco.consultar("select id, name, args, once from developer_link_actions where computer = $1 and done is null and not (id = any($2::uuid[])) order by place", [computer, have])).rows;
  async function next(computer, have, signal) {
    let list = await toDo(computer, have);
    if (!list.length && !closed && !signal.aborted) {
      wake(computer); // one wait per computer: an older one, of a connection that fell, ends
      let end;
      await new Promise((ok) => { const t = setTimeout(ok, waitMs); end = () => { clearTimeout(t); ok(); }; sleeping.set(computer, end); signal.addEventListener("abort", end, { once: true }); });
      // Another wait of the same computer may already be in its place: only its own is taken out.
      const replaced = sleeping.has(computer) && sleeping.get(computer) !== end;
      if (!replaced) {
        sleeping.delete(computer);
        // The connection fell while waiting: unless it comes back in a moment, nobody is there, and who asks for something must not wait for an answer.
        seen.set(computer, signal.aborted ? Math.min(seen.get(computer) ?? 0, now() - AWAY_MS + BACK_MS) : now());
      }
      list = await toDo(computer, have);
    }
    // Stop goes first.
    return list.sort((a, b) => (b.name === "parar") - (a.name === "parar"));
  }

  return {
    async handle(request, response) {
      const send = (status, body) => { response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify(body)); };
      try {
        const c = await who(request), url = new URL(request.url, "http://link");
        if (request.method === "POST" && url.pathname === "/link/do") {
          const asked = await bodyOf(request);
          return send(200, await answer(c, asked).catch((e) => { if (passing(e)) throw e; return { error: encodeError(e) }; }));
        }
        if (request.method === "GET" && url.pathname === "/link/next") {
          const gone = new AbortController(); response.on("close", () => gone.abort());
          const have = (url.searchParams.get("have") ?? "").split(",").filter((x) => UUID.test(x));
          return send(200, { actions: await next(c.id, have, gone.signal) });
        }
        if (files && url.pathname === "/link/file" && ["GET", "PUT"].includes(request.method)) return await files.handle(c, request, response, url);
        throw refuse(404, "not found");
      } catch (e) {
        if (response.headersSent) return response.destroy();
        // Without a status it is this server's trouble (the database, a bug): home asks again.
        send(e?.status ?? 503, { error: encodeError(e), ...(e?.update && { update: e.update }) });
      }
    },
    // What the person did on a card. It is written down first; with the computer there, waits up to `ms` for what it answers. { waiting: true }: it stays for later.
    // `later: false`: now, or refused. With `once` too, it changes something outside: when home already took it, it is not refused; it goes on there ({ waiting: true }).
    async ask(computer, name, args, { card = null, ms = 20_000, later = true, once = false } = {}) {
      if (!later && !online(computer)) throw refuse(409, NEEDS_ON);
      const id = randomUUID();
      const answered = new Promise((ok, no) => waiting.set(id, { ok, no }));
      answered.catch(() => {});
      await banco.consultar("insert into developer_link_actions (id, computer, card, name, args, once) values ($1, $2, $3, $4, $5, $6)", [id, computer, card, name, JSON.stringify(encode(args)), once]);
      wake(computer);
      let t, left;
      const late = new Promise((ok) => {
        const end = () => ok({ waiting: true });
        t = setTimeout(end, online(computer) ? ms : 0);
        // The computer left in the middle: no answer is coming, and who asked does not wait for the rest of the time.
        left = setInterval(() => { if (!online(computer)) end(); }, 500);
      });
      const r = await Promise.race([answered, late]).finally(() => { clearTimeout(t); clearInterval(left); waiting.delete(id); });
      // Asked to happen only now and nobody answered: it must not happen by itself hours later.
      if (!later && r?.waiting) {
        const { rows } = await banco.consultar("update developer_link_actions set done = now() where id = $1 and done is null and taken_by is null returning id", [id]);
        if (rows.length || !once) throw refuse(504, NO_ANSWER);
      }
      return r;
    },
    waitingFor: async (card) => (await banco.consultar("select name, args, asked from developer_link_actions where card = $1 and done is null order by place", [card])).rows.map((r) => ({ ...r, args: decode(r.args) })),
    online,
    // Which side is behind: "computer", "server" or null.
    updateOf: (computer) => older.get(computer) ?? null,
    // Ends the wait of a computer that was removed: its next request is refused.
    hangUp: wake,
    prune: () => banco.consultar("with a as (delete from developer_link_answers where given < now() - interval '7 days') delete from developer_link_actions where done < now() - interval '7 days'"),
    close() { closed = true; for (const c of [...sleeping.keys()]) wake(c); },
  };
}
