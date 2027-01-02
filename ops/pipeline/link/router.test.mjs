// The dashboard talks to one Developer; each card goes to where it runs.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import * as cards from "../cards.mjs";
import { definirBrain } from "../config.mjs";
import { anexosDoCard, pastaDeTrabalho, publicar } from "../folder.mjs";
import { SPEC, ate, comBanco, montar, nunca } from "../../tests/pipeline-fixture.mjs";
import { developerAtHome } from "./developer.mjs";
import { homeFiles } from "./files.mjs";
import { connectHome } from "./home.mjs";
import { LINK_VERSION, encode, overText } from "./operations.mjs";
import { ACTIONS, LOOKS, pipelineByPlace } from "./router.mjs";

// A computer that is `on` and answers `answers[name]`, without the network.
async function mount(t, banco, { on = true, answers = {}, home = true, ciclo, rodar } = {}) {
  const m = montar(t, cards.atPlace(banco, null), { ciclo, rodar });
  const id = (await banco.consultar("insert into developer_computers (name, platform, key_hash, link_version) values ('Mac', 'darwin', $1, 1) returning id", [randomUUID()])).rows[0].id;
  const asked = [], state = { on, id };
  const link = { online: () => state.on, waitingFor: async () => [{ name: "adotar" }, { name: "aprovar" }], ask: async (computer, name, args, o = {}) => {
    if (!state.on && o.later === false) throw Object.assign(new Error("away"), { status: 409 });
    asked.push([name, ...args]); return state.on ? answers[name]?.(...args) ?? { answered: name } : { waiting: true }; } };
  const computers = { current: async () => (state.id ? { id: state.id, name: "Mac", platform: "darwin" } : null) };
  return { ...m, id, asked, state, one: pipelineByPlace({ raiz: m.raiz, banco, local: m.esteira, link, computers, placeOf: () => home }) };
}
const born = (banco, computer, fields = {}) => cards.criarCard(cards.atPlace(banco, computer), { agente: "dev", pessoa: "ana", titulo: "x", pedido: "x", conversa: randomUUID(), repo: "acme/x" }).then((c) => cards.mudar(banco, c.numero, { titulo: "x", ...fields }));

comBanco("every action goes to the computer of the card, and never touches the pipeline here", async (t, banco) => {
  const m = await mount(t, banco), c = await born(banco, m.id, { estado: "pr-pronta" }), n = c.numero;
  const byNumber = ["passarNaFrente", "parar", "aprovar", "pedirMudanca", "cancelar", "arquivosMudados"];
  for (const name of ACTIONS.filter((a) => a !== "adotar")) assert.deepEqual(await m.one[name](byNumber.includes(name) ? n : { numero: n }), { answered: name }, name);
  assert.deepEqual(m.asked.map((a) => a[0]), ACTIONS.filter((a) => a !== "adotar"));
  assert.deepEqual(await cards.eventos(banco, n), []);
  await assert.rejects(m.one.trocarConta({ numero: n, conta: "x" }), (e) => e.status === 409);
  const here = await born(banco, null, { estado: "na-fila" });
  await m.one.cancelar(here.numero);
  assert.deepEqual([(await cards.lerCard(banco, here.numero)).estado, m.asked.some((a) => a[1] === here.numero)], ["cancelado", false]);
  await assert.rejects(m.one.parar(999_999), (e) => e.status >= 400 && e.status < 500);
  await assert.rejects(m.one.parar("1; drop"), (e) => e.status >= 400 && e.status < 500);
});

comBanco("with the computer away the person's word waits, and sending to main is refused", async (t, banco) => {
  const m = await mount(t, banco, { on: false }), c = await born(banco, m.id, { estado: "spec-para-aprovar" });
  assert.deepEqual(await m.one.aprovar(c.numero, { versao: "v" }).then((r) => [r.numero, r.estado, r.waiting]), [c.numero, "spec-para-aprovar", true]);
  assert.deepEqual(await m.one.mensagem({ numero: c.numero, texto: "oi" }), { entregue: false, guardada: true, waiting: true });
  await assert.rejects(m.one.mandarNaMain({ numero: c.numero, commit: "x" }), (e) => e.status === 409);
  assert.equal(await m.one.arquivosMudados(c.numero), null);
  assert.equal(await m.one.fileChange({ numero: c.numero, name: "a.js" }), null);
  assert.deepEqual(await m.one.place(c), { name: "Mac", platform: "darwin", away: true, waiting: ["aprovar"] });
});

comBanco("a card of a removed computer can only be cancelled", async (t, banco) => {
  const m = await mount(t, banco), c = await born(banco, m.id, { estado: "travou" }); m.state.id = null;
  await assert.rejects(m.one.retomar({ numero: c.numero }), (e) => e.status === 409 && /removido/.test(e.message));
  assert.deepEqual([await m.one.arquivosMudados(c.numero), await m.one.fileChange({ numero: c.numero, name: "a.js" })], [null, null]);
  assert.deepEqual(await m.one.place(c), { removed: true, waiting: [] });
  await m.one.cancelar(c.numero);
  assert.equal((await cards.lerCard(banco, c.numero)).estado, "cancelado");
});

comBanco("a new card is born here and starts there: its repository is looked at by that computer", async (t, banco) => {
  const m = await mount(t, banco, { answers: { "look.alcancaRepo": (slug) => ({ ok: true, permissao: "WRITE", slug: slug.replace("acme", "Acme") }) }, ciclo: { alcancaRepo: async () => { throw new Error("the server must not look"); } } });
  const c = await m.one.criarCard({ pessoa: "ana", agente: "dev", repo: "acme/x", pedido: "exporta", conta: "pessoal" });
  assert.deepEqual([c.computer, c.repo, c.estado, c.conta], [m.id, "Acme/x", "grill", null]);
  assert.deepEqual(m.asked, [["look.alcancaRepo", "acme/x"], ["adotar", c.numero]]);
  await m.rodada(Date.now() + 3_600_000);
  assert.deepEqual(m.chamadas, [], "no stage runs here");
  m.state.on = false;
  const later = await m.one.criarCard({ pessoa: "ana", agente: "dev", repo: "acme/y", pedido: "exporta" });
  assert.deepEqual([later.computer, later.repo], [m.id, "acme/y"], "away: that computer looks when it takes the card");
  m.state.id = null;
  await assert.rejects(m.one.criarCard({ pessoa: "ana", agente: "dev", repo: "acme/x", pedido: "x" }), (e) => e.status === 409 && /nenhum está conectado/.test(e.message));
  const server = await mount(t, banco, { home: false, ciclo: { alcancaRepo: async () => ({ ok: true, permissao: "WRITE" }) } }), own = await server.one.criarCard({ pessoa: "ana", agente: "dev", repo: "acme/x", pedido: "x" });
  assert.equal(own.computer, null);
});

comBanco("Revy's own code runs on the computer like any project; only the installation's private folder stays here", async (t, banco) => {
  t.after(() => definirBrain()); definirBrain("ana/my-notes");
  const m = await mount(t, banco, { answers: { "look.alcancaRepo": (slug) => ({ ok: true, permissao: "WRITE", slug }) } });
  const file = join(m.raiz, "config", "cliente.json"), access = (terminal) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), terminal }));
  access(true);
  const ask = (repo) => m.one.criarCard({ pessoa: "ana", agente: "dev", repo, pedido: "muda o painel" });
  assert.equal((await ask("gacherubini/revy-agents")).computer, m.id);
  assert.equal((await ask("ana/my-notes")).computer, null);
  access(false);
  await assert.rejects(ask("ana/my-notes"), (e) => e.status === 409 && /anotações, configurações e skills/.test(e.message));
});

comBanco("an attachment stays in the card's folder here and only its name crosses", async (t, banco) => {
  const m = await mount(t, banco), c = await born(banco, m.id), file = join(mkdtempSync(join(tmpdir(), "anexo-")), "tela.png"); writeFileSync(file, "png");
  await m.one.mensagem({ numero: c.numero, texto: "veja", anexos: [file] });
  assert.deepEqual(m.asked, [["mensagem", { numero: c.numero, texto: "veja", anexos: ["tela.png"] }]]);
  assert.ok(existsSync(join(pastaDeTrabalho(m.raiz, c.numero), "anexos", "tela.png")) && anexosDoCard(m.raiz, c.numero).length === 1);
});

comBanco("the screens see the phase and the turn of the card there, in this clock", async (t, banco) => {
  const m = await mount(t, banco), turn = m.one.turn({ situacao: () => ({ com: true }) });
  m.one.alive({ id: m.id }, { 7: { fase: { nome: "checagem", texto: "Testando", desde: 1_000 }, ocupado: true, espera: { espera: "vez", desde: 500 } } }, 2_000, 10_000);
  assert.deepEqual([m.one.fase(7).desde, m.one.podeParar(7), turn.situacao(7).desde, m.one.fase(8), m.one.podeParar(8), turn.situacao(8)], [9_000, true, 8_500, null, false, { com: true }]);
  m.one.forget(m.id);
  assert.equal(m.one.fase(7), null);
});

comBanco("home takes in the card the server created, once there is a slot, and never one of the knowledge folder", async (t, banco) => {
  // The stage stays open until both calls are in: ending at once, it left the card free for the second one.
  let stop; const open = new Promise((_, no) => { stop = () => no(new Error("the stage stopped")); }); open.catch(() => {});
  const m = await mount(t, banco, { rodar: { grill: () => open } }); assert.ok(LOOKS.length);
  const c = await born(banco, null, { despacho: randomUUID() });
  await m.esteira.adotar(c.numero); await m.esteira.adotar(c.numero);
  await ate(() => m.chamadas.length > 0); stop(); await m.esteira.ocioso();
  assert.equal(m.chamadas.filter((x) => x.etapa === "grill").length, 1);
  assert.deepEqual(m.esteira.retrato(), {});
});

comBanco("changing the repository of a task of the computer: done there when it is on, refused when it is off or its app is old, and never kept for later", async (t, banco) => {
  t.after(() => definirBrain()); definirBrain("ana/my-notes");
  let home;
  const m = await mount(t, banco, { answers: { swapRepo: (o) => home.esteira.swapRepo(o) } });
  home = montar(t, { call: overText(cards.atPlace(banco, m.id)) }, { atHome: true, rodar: { grill: nunca }, ciclo: { alcancaRepo: async (slug) => (slug === "acme/secret" ? { ok: false, dica: "sem acesso" } : { ok: true, slug, permissao: "WRITE" }) } });
  const c = await born(banco, m.id, { estado: "spec-para-aprovar", etapa: "aprovacao" }), now = () => cards.lerCard(banco, c.numero), swap = (repo, one = m.one) => one.swapRepo({ numero: c.numero, repo });
  const before = await now();
  m.state.on = false;
  await assert.rejects(swap("acme/y"), (e) => e.status === 409);
  m.state.on = true;
  await assert.rejects(swap("ana/my-notes"), (e) => e.status === 400 && /ficam no servidor/.test(e.message));
  await assert.rejects(swap("acme/secret"), (e) => e.status === 400 && /sem acesso/.test(e.message), "a refusal of that computer arrives as it is");
  const old = await mount(t, banco, { answers: { swapRepo: () => { throw Object.assign(new Error("not on the list"), { status: 400 }); } } }); old.state.id = m.id;
  await assert.rejects(swap("acme/y", old.one), (e) => e.status === 409 && /Atualize o aplicativo/.test(e.message));
  assert.deepEqual([await now(), (await cards.eventos(banco, c.numero)).length], [before, 0], "the task stays as it was");
  assert.deepEqual([(await swap("acme/y")).repo, (await now()).repo], ["acme/y", "acme/y"]);
  await ate(() => home.chamadas.length === 1);
  assert.deepEqual([home.chamadas[0].etapa, home.chamadas[0].card.repo, m.chamadas], ["grill", "acme/y", []]);
});

comBanco("the whole list of repositories comes from where the card runs, and a change with the computer away is refused before asking", async (t, banco) => {
  const m = await mount(t, banco, { answers: { "look.allRepos": () => ["acme/there"] }, ciclo: { allRepos: async () => ["acme/here"] } }), c = await born(banco, m.id, { estado: "spec-para-aprovar" });
  const list = (computer) => m.one.allRepos({ agente: "dev", computer }), check = () => m.one.checkSwap({ numero: c.numero, repo: "acme/y", pessoa: "ana" });
  assert.deepEqual([await list(), await list(m.id), await list(null), await list("gone")], [["acme/there"], ["acme/there"], ["acme/here"], null]);
  await check();
  m.state.on = false;
  assert.equal(await list(), null, "nobody to ask: it is not an empty list");
  await assert.rejects(check(), (e) => e.status === 409 && /Ligue o computador/.test(e.message));
});

comBanco("changed on the computer, the old plan leaves both sides and the published copy, and the attachments stay", async (t, banco) => {
  const raiz = mkdtempSync(join(tmpdir(), "swap-server-")), synced = [], sincronizar = async (o) => { synced.push(...o.apenas); return { status: "feito" }; };
  for (const p of ["x", "y"]) { mkdirSync(join(raiz, "Projects", p), { recursive: true }); writeFileSync(join(raiz, "Projects", p, "INSTRUCOES.md"), `# ${p}\n\nRepo: acme/${p}\n`); }
  const local = montar(t, cards.atPlace(banco, null)).esteira, there = developerAtHome({ raiz, banco, local, conversas: { registrar: async () => null }, placeOf: () => true, sincronizar });
  const { id, key } = await there.computers.connect({ ticket: there.computers.newTicket(), name: "Mac", platform: "darwin", version: LINK_VERSION });
  const server = createServer((q, r) => there.link.handle(q, r)); await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  let m, files;
  const link = connectHome({ url: `http://127.0.0.1:${server.address().port}`, key, retryMs: () => 5, before: (name, [one]) => files.down(one.numero), onAction: (name, args) => m.esteira[name](...args) });
  t.after(async () => { link.close(); there.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });
  // As computer.mjs does: the files go up before what the card says.
  m = montar(t, { call: async (name, args) => { if (["mudar", "mudarComAntes", "evento"].includes(name)) await files.up(args[0]); return link.banco.call(name, args); } }, { atHome: true, rodar: { grill: nunca }, ciclo: { alcancaRepo: async (slug) => ({ ok: true, slug, permissao: "WRITE" }) } });
  files = homeFiles({ raiz: m.raiz, link });
  const c = await born(banco, id, { estado: "spec-para-aprovar", etapa: "aprovacao", projeto: "x" }), here = pastaDeTrabalho(m.raiz, c.numero), up = pastaDeTrabalho(raiz, c.numero);
  writeFileSync(join(here, "spec.md"), SPEC); mkdirSync(join(here, "prints")); writeFileSync(join(here, "prints", "a.png"), "x"); await files.up(c.numero);
  mkdirSync(join(up, "anexos")); writeFileSync(join(up, "anexos", "tela.png"), "png"); writeFileSync(join(up, "only-here.md"), "x");
  await publicar(raiz, c, { sincronizar });
  const published = () => readdirSync(join(raiz, "Projects", "x", "esteira")).filter((n) => n.startsWith(`${c.numero}-`));
  assert.equal(published().length, 1);
  await ate(() => there.link.online(id));

  assert.equal((await there.esteira.swapRepo({ numero: c.numero, repo: "acme/y" })).repo, "acme/y");
  await ate(() => published().length === 0 && !existsSync(join(up, "only-here.md")));
  await ate(() => m.chamadas.length === 1);
  await files.up(c.numero); await files.down(c.numero);
  for (const d of [here, up]) assert.deepEqual([existsSync(join(d, "spec.md")), existsSync(join(d, "prints", "a.png")), existsSync(join(d, "only-here.md")), readFileSync(join(d, "anexos", "tela.png"), "utf8")], [false, false, false, "png"], d);
  assert.ok(synced.some((p) => p.startsWith(`Projects/x/esteira/${c.numero}-`) && p.endsWith("/")), "the removal is committed");

  // A repeated id gets the first answer without running, and what it says is still looked at: only a card of the sender loses files.
  const other = await born(banco, null, { projeto: "x" }), theirs = pastaDeTrabalho(raiz, other.numero);
  writeFileSync(join(theirs, "spec.md"), SPEC);
  const post = async (args) => (await fetch(`http://127.0.0.1:${server.address().port}/link/do`, { method: "POST", headers: { authorization: `Bearer ${key}`, "x-revy-link": String(LINK_VERSION) }, body: JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", name: "mudar", args: encode(args) }) })).status;
  assert.equal(await post([c.numero, { titulo: "x" }]), 200);
  assert.equal(await post([other.numero, {}, { event: ["repo-swapped", { from: "acme/x", to: other.repo }] }]), 200);
  assert.equal(await post([other.numero, { limpoEm: new Date() }]), 200);
  await new Promise((ok) => { setTimeout(ok, 300); });
  assert.equal(existsSync(join(theirs, "spec.md")), true);
});
