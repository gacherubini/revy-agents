// The link between the server and the person's computer, over real HTTP, cut in the worst moments.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { criarCard, evento, eventos, lerCard } from "../cards.mjs";
import { ate, comBanco, fala, montar } from "../../tests/pipeline-fixture.mjs";
import { connectHome } from "./home.mjs";
import { createLink, hashOf } from "./server.mjs";

const KEY = "k".repeat(43);
async function pair(t, banco, { cut = () => null, services = {}, key = KEY, onAction = () => {} } = {}) {
  const link = createLink({ banco, keyHash: hashOf(KEY), services, waitMs: 300 }), server = createServer((q, r) => link.handle(q, r));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  let n = 0;
  // `cut(n, path)`: "before" the server hears the request, or "after" it did and the answer is lost.
  const get = async (url, o) => {
    const how = cut(++n, new URL(url).pathname);
    if (how === "before") throw new TypeError("fetch failed");
    const r = await fetch(url, o);
    if (how === "after") { await r.arrayBuffer(); throw new TypeError("terminated"); }
    return r;
  };
  const home = connectHome({ url: `http://127.0.0.1:${server.address().port}`, key, fetch: get, onAction, retryMs: () => 5 });
  t.after(async () => { home.close(); link.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });
  return { link, home };
}
const aCard = (banco) => criarCard(banco, { agente: "dev", pessoa: "ana", titulo: "Exportar", pedido: "exporta", conversa: randomUUID(), repo: "acme/x" });

comBanco("a wrong key, no key, or a removed computer does nothing, and home stops asking", async (t, banco) => {
  const { home } = await pair(t, banco, { key: "wrong" });
  await assert.rejects(lerCard(home.banco, 1), (e) => e.status === 401);
  assert.equal(home.state().refused, true);
  const good = await pair(t, banco), c = await aCard(banco);
  assert.equal((await lerCard(good.home.banco, c.numero)).numero, c.numero);
  good.link.remove();
  await assert.rejects(lerCard(good.home.banco, c.numero), (e) => e.status === 401);
});

comBanco("cut before or after the server hears it: nothing lost, nothing written twice, order kept", async (t, banco) => {
  const { home } = await pair(t, banco, { cut: (n, path) => (path !== "/link/do" ? null : n % 3 === 0 ? "after" : n % 4 === 0 ? "before" : null) }), c = await aCard(banco);
  for (let i = 0; i < 20; i++) await evento(home.banco, c.numero, "n", { i });
  assert.deepEqual((await eventos(banco, c.numero)).map((e) => e.dados.i), Array.from({ length: 20 }, (_, i) => i));
  assert.ok(home.state().retries > 5);
});

comBanco("only the operations and the services given run", async (t, banco) => {
  const said = [], { home } = await pair(t, banco, { services: { "conversas.registrar": async (...a) => { said.push(a); return { id: 1 }; } } });
  assert.deepEqual(await home.ask("conversas.registrar", ["ana", { when: new Date(5) }]), { id: 1 });
  assert.deepEqual(said, [["ana", { when: new Date(5) }]]);
  for (const name of ["consultar", "toString", "conversas.apagar"]) await assert.rejects(home.ask(name, []), (e) => e.status === 400, name);
});

comBanco("what the person does reaches home once, with Stop first, and its answer or refusal comes back", async (t, banco) => {
  const done = []; let down = true;
  const { link } = await pair(t, banco, { cut: (n, path) => (path === "/link/next" && (down || n % 2) ? "after" : null),
    onAction: async (name, args) => { done.push(name); if (name === "aprovar") throw Object.assign(new Error("já aprovado"), { status: 409 }); return { name, args }; } });
  const asked = [link.ask("mensagem", [1, "oi"]), link.ask("parar", [1]), link.ask("aprovar", [1])];
  asked[2].catch(() => {});
  await new Promise((ok) => setTimeout(ok, 60));
  assert.deepEqual(done, [], "the computer is off");
  down = false;
  assert.deepEqual(await asked[0], { name: "mensagem", args: [1, "oi"] });
  await assert.rejects(asked[2], (e) => e.message === "já aprovado" && e.status === 409);
  assert.deepEqual(done, ["parar", "mensagem", "aprovar"]);
});

comBanco("a whole card runs at home over the link, with cuts, and Stop on the server ends its stage", async (t, banco) => {
  let hold = null, esteira;
  const { link, home } = await pair(t, banco, { cut: (n, path) => (path === "/link/do" && n % 5 === 0 ? (n % 2 ? "before" : "after") : null), onAction: (name, args) => esteira[name](...args) });
  const m = montar(t, home.banco, { etapas: { qa: true, review: true, seguranca: false }, rodar: { dev: () => hold ?? fala("feito\nCommit: Add x") } });
  esteira = m.esteira;
  const c = await m.card({ nivel: "normal" });
  await ate(async () => { await m.rodada(Date.now()); return (await lerCard(banco, c.numero)).estado === "pr-pronta"; });
  const kinds = (await eventos(banco, c.numero)).map((e) => e.tipo);
  assert.deepEqual(["checagem", "pr"].map((k) => kinds.filter((x) => x === k).length), [1, 1]);
  hold = new Promise(() => {});
  const other = await m.card({ nivel: "normal" }), running = esteira.tique(Date.now());
  await ate(() => m.chamadas.filter((x) => x.etapa === "dev").length === 2);
  await link.ask("parar", [other.numero]);
  await running; await esteira.ocioso();
  assert.equal((await lerCard(banco, other.numero)).estado, "travou");
});
