// The link between the server and the person's computer, over real HTTP, cut in the worst moments.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { atPlace, criarCard, evento, eventos, lerCard, listarCards, mudar } from "../cards.mjs";
import { ate, comBanco, fala, montar } from "../../tests/pipeline-fixture.mjs";
import { createComputers } from "./computers.mjs";
import { connectHome } from "./home.mjs";
import { LINK_VERSION } from "./operations.mjs";
import { createLink } from "./server.mjs";

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const connected = async (banco, name = "Mac de teste") => { const cs = createComputers({ banco }); return { computers: cs, ...(await cs.connect({ ticket: cs.newTicket(), name, platform: "darwin", version: LINK_VERSION })) }; };
async function pair(t, banco, { cut = () => null, services = {}, key, onAction = () => {}, before, change = (o) => o, waitMs = 300, on, ...extra } = {}) {
  const c = on ?? (await connected(banco));
  let link = createLink({ banco, computers: c.computers, services, waitMs, ...extra });
  const server = createServer((q, r) => link.handle(q, r));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  let n = 0;
  // `cut(n, path)`: "before" the server hears the request, or "after" it did and the answer is lost.
  const get = async (url, o) => {
    const how = cut(++n, new URL(url).pathname);
    if (how === "before") throw new TypeError("fetch failed");
    const r = await fetch(url, change(o));
    if (how === "after") { await r.arrayBuffer(); throw new TypeError("terminated"); }
    return r;
  };
  const start = () => connectHome({ url: `http://127.0.0.1:${server.address().port}`, key: key ?? c.key, fetch: get, onAction, before, retryMs: () => 5 }), homes = [start()];
  t.after(async () => { for (const h of homes) h.close(); link.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });
  return { ...c, url: `http://127.0.0.1:${server.address().port}`, home: homes[0], again: () => { homes.push(start()); return homes.at(-1); }, get link() { return link; },
    // The dashboard restarted: what was only in memory is gone.
    restart() { link.close(); link = createLink({ banco, computers: createComputers({ banco }), services, waitMs, ...extra }); } };
}
const aCard = (banco, computer) => criarCard(atPlace(banco, computer), { agente: "dev", pessoa: "ana", titulo: "Exportar", pedido: "exporta", conversa: randomUUID(), repo: "acme/x" });

comBanco("a ticket works once, for five minutes, and only for Windows and Mac of the same version", async (t, banco) => {
  let now = 1_000_000;
  const cs = createComputers({ banco, now: () => now }), ask = (ticket, extra) => cs.connect({ ticket, name: "  PC\u202e de\n casa ", platform: "win32", version: LINK_VERSION, ...extra }), refused = (p, status) => assert.rejects(p, (e) => e.status === status);
  const first = cs.newTicket(), { id, key } = await ask(first);
  assert.deepEqual([(await cs.byKey(key)).id, (await cs.byKey(key)).name], [id, "PC de casa"]);
  await refused(ask(first), 401);
  const old = cs.newTicket(); now += 5 * 60_000; await refused(ask(old), 401);
  await refused(ask("made up"), 401); await refused(ask(undefined), 401);
  await refused(ask(cs.newTicket(), { platform: "linux" }), 400);
  await assert.rejects(ask(cs.newTicket(), { version: LINK_VERSION - 1 }), (e) => e.status === 426 && e.update === "computer");
  assert.equal((await cs.current()).id, id, "a refused one does not take the place of the connected one");
  assert.equal(JSON.stringify((await banco.consultar("select * from developer_computers")).rows).includes(key), false, "only the hash stays");
  const second = await ask(cs.newTicket());
  assert.deepEqual([await cs.byKey(key), (await cs.current()).id], [null, second.id], "one computer at a time");
  assert.deepEqual([await cs.remove(second.id), await cs.remove(second.id), await cs.current()], [true, false, null]);
});

comBanco("a wrong key, no key, or a removed computer does nothing, and home stops asking", async (t, banco) => {
  for (const key of ["wrong", " "]) {
    const { home } = await pair(t, banco, { key });
    await assert.rejects(lerCard(home.banco, 1), (e) => e.status === 401);
    assert.equal(home.state().status, "removed");
  }
  const good = await pair(t, banco), c = await aCard(banco, good.id);
  assert.equal((await lerCard(good.home.banco, c.numero)).numero, c.numero);
  await good.computers.remove(good.id); good.link.hangUp(good.id);
  await assert.rejects(evento(good.home.banco, c.numero, "n", {}), (e) => e.status === 401);
  assert.deepEqual(await eventos(banco, c.numero), []);
});

comBanco("the two sides with different versions: nothing runs, and home knows which one to update", async (t, banco) => {
  for (const [version, side] of [[LINK_VERSION - 1, "computer"], [LINK_VERSION + 1, "server"]]) {
    const { home } = await pair(t, banco, { change: (o) => ({ ...o, headers: { ...o.headers, "x-revy-link": String(version) } }) });
    await ate(() => home.state().status === "update");
    assert.equal(home.state().update, side);
  }
});

comBanco("a sign-in page in the way is told apart from a server that is away", async (t, banco) => {
  const say = async (response) => { const h = connectHome({ url: "http://x", key: "k", fetch: async () => response(), onAction: () => {}, retryMs: () => 5 }); t.after(() => h.close()); await ate(() => h.state().status !== "connecting"); return h.state().status; };
  assert.equal(await say(() => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/x" } })), "signin");
  assert.equal(await say(() => new Response("<html>Sign in</html>", { status: 403 })), "signin");
  assert.equal(await say(() => new Response("<html>Bad gateway</html>", { status: 502 })), "away");
  assert.equal(await say(() => { throw new TypeError("fetch failed"); }), "away");
});

comBanco("cut before or after the server hears it, and with the server restarting: nothing lost, nothing written twice, order kept", async (t, banco) => {
  let p = null;
  p = await pair(t, banco, { cut: (n, path) => { if (path !== "/link/do") return null; if (n % 5 === 0) p.restart(); return n % 3 === 0 ? "after" : n % 4 === 0 ? "before" : null; } });
  const c = await aCard(banco, p.id);
  for (let i = 0; i < 20; i++) await evento(p.home.banco, c.numero, "n", { i });
  assert.deepEqual((await eventos(banco, c.numero)).map((e) => e.dados.i), Array.from({ length: 20 }, (_, i) => i));
  assert.ok(p.home.state().retries > 5);
});

comBanco("the same request twice at once writes once, and both get the same answer", async (t, banco) => {
  const p = await pair(t, banco), c = await aCard(banco, p.id), id = randomUUID();
  const send = () => p.home.request("/link/do", { method: "POST", body: JSON.stringify({ id, name: "mudarComAntes", args: [c.numero, { etapa: "dev" }] }) });
  const [a, b] = await Promise.all([send(), send()]); p.restart();
  assert.deepEqual([b, await send()], [a, a]);
  assert.equal(a.result.antes, "grill");
});

comBanco("the database away is not an answer: home asks again until it is back", async (t, banco) => {
  let down = 3;
  const shaky = { ...banco, consultar: (...a) => banco.consultar(...a), transacao: (f) => (down-- > 0 ? Promise.reject(Object.assign(new Error("away"), down % 2 ? { code: "57P01" } : { status: 503 })) : banco.transacao(f)) };
  const on = await connected(banco), p = await pair(t, shaky, { on }), c = await aCard(banco, on.id);
  assert.equal(await evento(p.home.banco, c.numero, "n", {}), true);
  assert.equal((await eventos(banco, c.numero)).length, 1);
});

comBanco("a notice is not sent twice when the database fails right after it", async (t, banco) => {
  let fail = false; const said = [];
  const flaky = { ...banco, consultar: (sql, args) => { if (fail && /insert into developer_link_answers/.test(sql)) { fail = false; throw Object.assign(new Error("down"), { code: "57P01" }); } return banco.consultar(sql, args); } };
  const p = await pair(t, flaky, { services: { "avisos.dizer": async (c, text) => { said.push(text); fail = said.length === 1; return text; } } });
  assert.equal(await p.home.ask("avisos.dizer", ["pronto"]), "pronto");
  assert.equal(await p.home.ask("avisos.dizer", ["outro"]), "outro");
  assert.deepEqual([said, p.home.state().retries], [["pronto", "outro"], 1]);
  assert.equal((await banco.consultar("select 1 from developer_link_answers")).rows.length, 2);
});

comBanco("only the operations and the services given run, and only on the cards of that computer", async (t, banco) => {
  const said = [], p = await pair(t, banco, { services: { "conversas.registrar": async (...a) => { said.push(a); return { id: 1 }; } } }), other = await aCard(banco, null), mine = await aCard(banco, p.id);
  assert.deepEqual(await p.home.ask("conversas.registrar", ["ana", { when: new Date(5) }]), { id: 1 });
  assert.deepEqual([said[0][0].id, said[0].slice(1)], [p.id, ["ana", { when: new Date(5) }]]);
  for (const name of ["consultar", "toString", "__proto__", "conversas.apagar"]) await assert.rejects(p.home.ask(name, []), (e) => e.status === 400, name);
  await assert.rejects(mudar(p.home.banco, other.numero, { titulo: "y" }), (e) => e.status === 404);
  assert.deepEqual((await listarCards(p.home.banco)).map((c) => c.numero), [mine.numero]);
});

comBanco("what the person does with the computer off waits, survives a restart, and arrives once, with Stop first", async (t, banco) => {
  const done = []; let down = true;
  const p = await pair(t, banco, { cut: (n, path) => (down ? "before" : path === "/link/next" && n % 2 ? "after" : null), onAction: async (name, args) => { done.push([name, ...args]); return "ok"; } }), c = await aCard(banco, p.id);
  assert.equal(p.link.online(p.id), false);
  for (const [name, ...a] of [["mensagem", "oi"], ["aprovar"], ["parar"]]) assert.deepEqual(await p.link.ask(p.id, name, [c.numero, ...a], { card: c.numero }), { waiting: true });
  await assert.rejects(p.link.ask(p.id, "mandarNaMain", [], { later: false }), (e) => e.status === 409);
  assert.deepEqual((await p.link.waitingFor(c.numero)).map((a) => a.name), ["mensagem", "aprovar", "parar"]);
  p.restart(); down = false;
  await ate(async () => (await p.link.waitingFor(c.numero)).length === 0);
  await wait(50);
  assert.deepEqual(done, [["parar", c.numero], ["mensagem", c.numero, "oi"], ["aprovar", c.numero]]);
});

comBanco("with the computer on, the person gets its answer or its refusal", async (t, banco) => {
  const p = await pair(t, banco, { onAction: async (name, args) => { if (name === "aprovar") throw Object.assign(new Error("já aprovado"), { status: 409 }); if (name === "slow") await wait(200); return { name, args }; } });
  await ate(() => p.link.online(p.id));
  assert.deepEqual(await p.link.ask(p.id, "mensagem", [1, "oi"]), { name: "mensagem", args: [1, "oi"] });
  await assert.rejects(p.link.ask(p.id, "aprovar", [1]), (e) => e.message === "já aprovado" && e.status === 409);
  assert.deepEqual(await p.link.ask(p.id, "slow", [], { ms: 20 }), { waiting: true });
});

comBanco("what had to be now and nobody answered does not happen later", async (t, banco) => {
  const done = []; let off = false, cut = 0;
  const p = await pair(t, banco, { cut: () => (off ? (cut++, "before") : null), onAction: async (name) => { done.push(name); } });
  await ate(() => p.link.online(p.id)); off = true; await ate(() => cut > 0); // the wait already open could still hand it over: only the next one is cut
  await assert.rejects(p.link.ask(p.id, "mandarNaMain", [], { later: false, ms: 50 }), (e) => e.status === 504);
  off = false; await wait(400);
  assert.deepEqual(done, []);
});

comBanco("what had to be now and is already being done there is not refused, and a failure after that is told", async (t, banco) => {
  const late = []; let finish;
  const p = await pair(t, banco, { late: (c, a, e) => late.push([a.name, a.card, e.message]), onAction: () => new Promise((ok, no) => { finish = no; }) }), c = await aCard(banco, p.id);
  await ate(() => p.link.online(p.id));
  assert.deepEqual(await p.link.ask(p.id, "mandarNaMain", [{ numero: c.numero }], { card: c.numero, later: false, once: true, ms: 150 }), { waiting: true });
  finish(Object.assign(new Error("deu conflito"), { status: 409 })); await ate(() => late.length === 1);
  assert.deepEqual([late, await p.link.waitingFor(c.numero)], [[["mandarNaMain", c.numero, "deu conflito"]], []]);
});

comBanco("what had to be now and home only got to after the refusal does not happen; nor again when home died doing it", async (t, banco) => {
  const done = [], late = []; let open; const opened = new Promise((ok) => { open = ok; });
  const p = await pair(t, banco, { late: (c, a, e) => late.push(e.message), before: () => opened, onAction: (name) => { done.push(name); return new Promise(() => {}); } }), c = await aCard(banco, p.id), ask = () => p.link.ask(p.id, "mandarNaMain", [{ numero: c.numero }], { card: c.numero, later: false, once: true, ms: 100 });
  await ate(() => p.link.online(p.id));
  await assert.rejects(ask(), (e) => e.status === 504); open(); await wait(100); assert.deepEqual([done, late], [[], []]);
  await ask(); assert.deepEqual(done, ["mandarNaMain"]);
  p.home.close(); p.again(); await ate(() => late.length === 1); assert.equal(done.length, 1);
});

comBanco("home came back before the server saw the old connection fall: the new wait is woken at once", async (t, banco) => {
  const p = await pair(t, banco, { waitMs: 5000 }); p.home.close(); await wait(50);
  const next = () => fetch(`${p.url}/link/next`, { headers: { authorization: `Bearer ${p.key}`, "x-revy-link": String(LINK_VERSION) } }).then((r) => r.json());
  const old = next(); await wait(50); const now = next(); await old; await wait(50);
  const since = Date.now(); assert.deepEqual(await p.link.ask(p.id, "aprovar", [1], { ms: 0 }), { waiting: true });
  assert.deepEqual((await now).actions.map((a) => a.name), ["aprovar"]); assert.ok(Date.now() - since < 1500, `${Date.now() - since} ms`);
});

comBanco("two things said with the computer off arrive in the order they were said, however long the first takes to get ready", async (t, banco) => {
  const done = []; let down = true;
  const p = await pair(t, banco, { cut: () => (down ? "before" : null), before: (name, args) => wait(args[0].texto === "a" ? 80 : 0), onAction: (name, args) => { done.push(args[0].texto); return new Promise(() => {}); } }), c = await aCard(banco, p.id);
  for (const texto of ["a", "b"]) await p.link.ask(p.id, "mensagem", [{ numero: c.numero, texto }], { card: c.numero });
  down = false; await ate(() => done.length === 2); assert.deepEqual(done, ["a", "b"]);
});

comBanco("home does not create cards nor gives one to another person or agent, and what it repeats all the time is not kept", async (t, banco) => {
  const p = await pair(t, banco, { services: { alive: async () => null, steps: async () => null, "conversas.registrar": async () => null } }), c = await aCard(banco, p.id);
  await assert.rejects(p.home.ask("criarCard", [{ agente: "dev", pessoa: "ana", titulo: "x", pedido: "x", conversa: randomUUID() }]), (e) => e.status === 400);
  for (const o of [{ pessoa: "bia" }, { agente: "outro" }]) for (const name of ["mudar", "mudarComAntes"]) await assert.rejects(p.home.ask(name, [c.numero, o]), (e) => e.status === 400, name);
  assert.equal((await listarCards(banco)).length, 1);
  const kept = async () => Number((await banco.consultar("select count(*) as n from developer_link_answers")).rows[0].n), before = await kept();
  await p.home.ask("alive", [{}]); await p.home.ask("steps", [[]]); assert.equal(await kept(), before);
  await p.home.ask("conversas.registrar", []); assert.equal(await kept(), before + 1);
});

comBanco("home that dies in the middle of an action gets it again when it is back", async (t, banco) => {
  const got = []; let stuck = true;
  const p = await pair(t, banco, { onAction: (name) => { got.push(name); return stuck ? new Promise(() => {}) : "ok"; } });
  await ate(() => p.link.online(p.id));
  const asked = p.link.ask(p.id, "aprovar", [1]);
  await ate(() => got.length === 1); await wait(350);
  assert.equal(got.length, 1, "not sent again while home has it");
  p.home.close(); stuck = false; p.again();
  assert.equal(await asked, "ok");
});

comBanco("a whole card runs at home over the link, with cuts, and Stop on the server ends its stage", async (t, banco) => {
  let hold = null, esteira;
  const p = await pair(t, banco, { cut: (n, path) => (path === "/link/do" && n % 5 === 0 ? (n % 2 ? "before" : "after") : null), onAction: (name, args) => esteira[name](...args) });
  // Cards are born on the server.
  const far = { call: (name, args) => (name === "criarCard" ? criarCard(atPlace(banco, p.id), ...args) : p.home.banco.call(name, args)) };
  const m = montar(t, far, { etapas: { qa: true, review: true, seguranca: false }, rodar: { dev: () => hold ?? fala("feito\nCommit: Add x") } });
  esteira = m.esteira;
  const c = await m.card({ nivel: "normal" });
  await ate(async () => { await m.rodada(Date.now()); return (await lerCard(banco, c.numero)).estado === "pr-pronta"; });
  const kinds = (await eventos(banco, c.numero)).map((e) => e.tipo);
  assert.deepEqual(["checagem", "pr"].map((k) => kinds.filter((x) => x === k).length), [1, 1]);
  hold = new Promise(() => {});
  const other = await m.card({ nivel: "normal" }), running = esteira.tique(Date.now());
  await ate(() => m.chamadas.filter((x) => x.etapa === "dev").length === 2);
  await p.link.ask(p.id, "parar", [other.numero], { card: other.numero });
  await running; await esteira.ocioso();
  assert.equal((await lerCard(banco, other.numero)).estado, "travou");
});
