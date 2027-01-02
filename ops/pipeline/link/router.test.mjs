// The dashboard talks to one Developer; each card goes to where it runs.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import * as cards from "../cards.mjs";
import { definirBrain } from "../config.mjs";
import { anexosDoCard, pastaDeTrabalho } from "../folder.mjs";
import { ate, comBanco, montar } from "../../tests/pipeline-fixture.mjs";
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
