// The main watch (issue #101), driven with invented GitHub answers, a fake clock and card events kept in memory: no network, no database.
import test from "node:test";
import assert from "node:assert/strict";
import { createMainWatch, firstWait } from "./main-watch.mjs";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { criarCard, entrouNaMain, evento } from "./cards.mjs";

const MIN = 60_000, T0 = Date.parse("2026-12-29T12:00:00Z");
const REPO = "gustavocardoso/x";
const C = "c".repeat(40), P = "a".repeat(40), C2 = "d".repeat(40);
const iso = (t) => new Date(t).toISOString();
// A check as the reader gives it; `took` minutes from start to end when it finished.
const check = (id, nome, conclusao, { took = 12, tentativa = 1, ...extra } = {}) => ({
  id, nome, status: conclusao ? "completed" : "in_progress", conclusao: conclusao ?? null, tentativa,
  inicio: iso(T0 - took * MIN), fim: conclusao ? iso(T0) : null, fluxo: `${id % 100} push`, ...extra,
});
const tests = (conclusao, extra) => check(101, "Testes / node 22", conclusao, extra);
const lint = (conclusao, extra) => check(102, "Lint", conclusao, extra);
// The same checks on the commit before have other run ids and the same workflow.
const before = (c) => ({ ...c, id: c.id + 1000 });

function setup({ parent = [before(tests("success")), before(lint("success"))], merge = [tests(null), lint(null)] } = {}) {
  const m = { now: T0, events: [], cards: new Map(), said: [], reruns: [], reads: [], gh: { [P]: parent, [C]: merge }, rerun: { ok: true } };
  let id = 1;
  const note = async (card, tipo, dados) => { m.events.push({ id: id++, card, tipo, dados, quando: iso(m.now) }); return true; };
  const fim = (e) => {
    const f = m.events.find((x) => x.card === e.card && ["main-quebrou", "main-watch-end"].includes(x.tipo) && x.dados.entrou === e.id);
    return f ? (f.tipo === "main-quebrou" ? "quebrou" : f.dados.motivo) : null;
  };
  const store = {
    watched: async (desde) => m.events.filter((e) => e.tipo === "entrou" && e.dados.por === "main" && e.dados.commit && new Date(e.quando) > desde)
      .map((e) => ({ card: m.cards.get(e.card), entrou: { id: e.id, quando: new Date(e.quando), commit: e.dados.commit, repo: e.dados.repo, antes: e.dados.antes ?? null }, fim: fim(e) })),
    events: async (n) => m.events.filter((e) => e.card === n),
    note,
  };
  const github = {
    checksDoCommit: async ({ slug, sha }) => { m.reads.push({ slug, sha, at: (m.now - T0) / MIN }); const v = m.gh[sha]; return v == null ? null : structuredClone(v); },
    paiDoCommit: async () => P,
    rodarDeNovo: async ({ id: run }) => { m.reruns.push(run); return m.rerun; },
    logDaFalha: async ({ id: run }) => `${"linha velha\n".repeat(400)}run ${run}: expected 1, got 2 (token segredo-muito-longo-123)\n`,
  };
  const avisos = { dizer: async (texto, conversa, o = {}) => { m.said.push({ texto, conversa, evento: o.evento }); return { enviado: true }; } };
  const make = () => createMainWatch({ github, avisos, store, agora: () => m.now, segredos: () => ["segredo-muito-longo-123"] });
  m.watch = make();
  m.restart = () => { m.watch = make(); };
  let numero = 1;
  m.card = (titulo = "Botão novo", repo = REPO) => { const c = { numero: numero++, titulo, repo, conversa: `conversa-${numero}`, pr: `https://github.com/${repo}/pull/${numero}` }; m.cards.set(c.numero, c); return c; };
  m.merge = (card, { commit = C, antes = P, por = "main", at = 0 } = {}) => {
    const saved = m.now; m.now = T0 + at * MIN;
    note(card.numero, "entrou", { commit, repo: card.repo, por, ...(antes && { antes }) });
    m.now = saved;
  };
  // Ticks at each minute in `minutes` (fractions allowed).
  m.at = async (...minutes) => { for (const x of minutes) { m.now = T0 + x * MIN; await m.watch.look(); } };
  m.every = async (from, to, step = 0.25) => { for (let x = from; x <= to + 1e-9; x += step) await m.at(x); };
  m.lines = (card) => m.events.filter((e) => e.card === card.numero && e.tipo === "andamento").map((e) => e.dados.texto);
  m.readsOf = (sha) => m.reads.filter((r) => r.sha === sha).map((r) => r.at);
  m.ended = (card) => m.events.filter((e) => e.card === card.numero && e.tipo === "main-watch-end").map((e) => e.dados.motivo);
  m.broke = (card) => m.events.filter((e) => e.card === card.numero && e.tipo === "main-quebrou").map((e) => e.dados);
  return m;
}

test("firstWait: the slowest check before, minus 2 minutes, between 1 and 10; unknown gives 2", () => {
  assert.equal(firstWait([tests("success", { took: 12 }), lint("success", { took: 1 })]), 10 * MIN);
  assert.equal(firstWait([tests("success", { took: 30 })]), 10 * MIN);
  assert.equal(firstWait([tests("success", { took: 5 })]), 3 * MIN);
  assert.equal(firstWait([tests("success", { took: 2 })]), MIN);
  assert.equal(firstWait([tests(null)]), 2 * MIN);
  assert.equal(firstWait(null), 2 * MIN);
});

test("passes and says nothing: first read after the first wait, then the watch ends", async () => {
  const m = setup();
  const card = m.card();
  m.merge(card);
  await m.every(0, 9.75);
  assert.deepEqual(m.readsOf(C), []);
  m.gh[C] = [tests("success"), lint("success")];
  await m.every(10, 20);
  assert.deepEqual(m.readsOf(C), [10]);
  assert.deepEqual(m.lines(card), []);
  assert.deepEqual(m.said, []);
  assert.deepEqual(m.ended(card), ["verde"]);
});

test("the first wait follows how long the tests took before: 12 min gives 10, 5 gives 3, unknown gives 2", async () => {
  for (const [parent, wait] of [[[before(tests("success", { took: 12 }))], 10], [[before(tests("success", { took: 5 }))], 3], [null, 2]]) {
    const m = setup({ parent, merge: [tests(null)] });
    m.merge(m.card());
    await m.every(0, wait - 0.25);
    assert.deepEqual(m.readsOf(C), [], `wait ${wait}`);
    await m.at(wait);
    assert.deepEqual(m.readsOf(C), [wait], `wait ${wait}`);
  }
});

test("reads every 2 minutes, not on every tick, and stops once every check finished", async () => {
  const m = setup();
  const card = m.card();
  m.merge(card);
  await m.every(0, 15.75);
  m.gh[C] = [tests("success"), lint("success")];
  await m.every(16, 30);
  assert.deepEqual(m.readsOf(C), [10, 12, 14, 16]);
  assert.deepEqual(m.ended(card), ["verde"]);
  assert.deepEqual(m.said, []);
});

test("a merged PR without the Developer's own merge is not watched", async () => {
  const m = setup();
  const mine = m.card("Minha"), byHand = m.card("Na mão");
  m.merge(mine);
  m.merge(byHand, { commit: C2, por: "pr", antes: null });
  m.gh[C2] = [tests("failure")];
  await m.every(0, 12);
  assert.ok(m.readsOf(C).length > 0);
  assert.deepEqual(m.readsOf(C2), []);
});

test("breaks: reruns once before saying anything; the rerun passes and nothing is said", async () => {
  const m = setup();
  const card = m.card();
  m.merge(card);
  m.gh[C] = [tests("failure"), lint("success")];
  await m.at(0, 10);
  assert.deepEqual(m.reruns, [101]);
  assert.deepEqual(m.lines(card), []);
  assert.deepEqual(m.said, []);
  m.gh[C] = [tests(null, { tentativa: 2 }), lint("success")];
  await m.every(10.25, 14);
  assert.deepEqual(m.said, []);
  m.gh[C] = [tests("success", { tentativa: 2 }), lint("success")];
  await m.every(14.25, 30);
  assert.deepEqual(m.reruns, [101]);
  assert.deepEqual(m.lines(card), []);
  assert.deepEqual(m.said, []);
  assert.deepEqual(m.ended(card), ["verde"]);
});

test("breaks and warns once: the rerun fails too; the card line and the notice name the check and the task", async () => {
  const m = setup();
  const card = m.card("Botão novo");
  m.merge(card);
  m.gh[C] = [tests("failure"), lint("success")];
  await m.at(0, 10);
  m.gh[C] = [tests("failure", { tentativa: 2 }), lint("success")];
  await m.every(10.25, 40);
  assert.deepEqual(m.reruns, [101]);
  assert.deepEqual(m.lines(card), ['"Testes / node 22" passava antes do merge e falhou de novo na main.']);
  assert.deepEqual(m.said, [{ texto: 'A main quebrou depois de "Botão novo". "Testes / node 22" falhou de novo.', conversa: card.conversa, evento: "main-quebrou" }]);
  const [broke] = m.broke(card);
  assert.deepEqual(broke.checks.map(({ nome, repetido }) => ({ nome, repetido })), [{ nome: "Testes / node 22", repetido: true }]);
  assert.match(broke.checks[0].log, /run 101: expected 1, got 2/);
  assert.doesNotMatch(broke.checks[0].log, /segredo-muito-longo-123/);
  assert.ok(broke.checks[0].log.length <= 2000);
  assert.equal(broke.outra, null);
});

test("can't rerun an outside check: warns at once, saying it wasn't rerun", async () => {
  const circle = (conclusao) => check(103, "circleci", conclusao, { fora: "https://circleci.com/x", fluxo: undefined });
  const m = setup({ parent: [before(tests("success")), { ...circle("success"), id: "check-9" }], merge: [tests("success"), { ...circle("failure"), id: "check-10" }] });
  const card = m.card();
  m.merge(card);
  await m.every(0, 20);
  assert.deepEqual(m.reruns, []);
  assert.deepEqual(m.lines(card), ['"circleci" passava antes do merge e falhou na main. Não deu para repetir.']);
  assert.equal(m.said.length, 1);
  assert.match(m.said[0].texto, /"circleci" falhou e não deu para repetir\./);
});

test("GitHub refuses the rerun: one try, then one warning saying it wasn't rerun", async () => {
  const m = setup({ merge: [tests("failure"), lint("success")] });
  m.rerun = { erro: "não consegui rodar de novo o run 101" };
  const card = m.card();
  m.merge(card);
  await m.every(0, 20);
  assert.deepEqual(m.reruns, [101]);
  assert.equal(m.said.length, 1);
  assert.match(m.said[0].texto, /"Testes \/ node 22" falhou e não deu para repetir\./);
});

test("was already broken: the same check failed before the merge, so no rerun and nothing said", async () => {
  const m = setup({ parent: [before(tests("failure")), before(lint("success"))], merge: [tests("failure"), lint("success")] });
  const card = m.card();
  m.merge(card);
  await m.every(0, 30);
  assert.deepEqual(m.reruns, []);
  assert.deepEqual(m.lines(card), []);
  assert.deepEqual(m.said, []);
  assert.deepEqual(m.ended(card), ["verde"]);
});

test("restart after the rerun was asked: no second rerun, and the failure is warned once", async () => {
  const m = setup({ merge: [tests("failure"), lint("success")] });
  const card = m.card();
  m.merge(card);
  await m.at(0, 10);
  assert.deepEqual(m.reruns, [101]);
  m.restart();
  m.gh[C] = [tests(null, { tentativa: 2 }), lint("success")];
  await m.at(11, 12);
  m.restart();
  m.gh[C] = [tests("failure", { tentativa: 2 }), lint("success")];
  await m.every(12.25, 30);
  assert.deepEqual(m.reruns, [101]);
  assert.equal(m.said.length, 1);
  assert.equal(m.lines(card).length, 1);
});

test("restart after the hour with a rerun already asked: the rerun is still followed and warned once", async () => {
  const m = setup({ merge: [tests("failure"), lint("success")] });
  const card = m.card();
  m.merge(card);
  await m.at(0, 10);
  assert.deepEqual(m.reruns, [101]);
  m.restart();
  m.gh[C] = [tests(null, { tentativa: 2 }), lint("success")];
  await m.at(65);
  m.gh[C] = [tests("failure", { tentativa: 2 }), lint("success")];
  await m.every(66, 80);
  assert.deepEqual(m.reruns, [101]);
  assert.equal(m.said.length, 1);
  assert.equal(m.broke(card).length, 1);
});

test("restart after the warning: nothing new is said", async () => {
  const m = setup({ merge: [tests("failure", { tentativa: 2 })] });
  m.rerun = { erro: "sem permissão" };
  const card = m.card();
  m.merge(card);
  m.gh[C] = [tests("failure")];
  await m.at(0, 10);
  assert.equal(m.said.length, 1);
  for (let i = 0; i < 3; i++) { m.restart(); await m.at(12 + 2 * i); }
  assert.equal(m.said.length, 1);
  assert.equal(m.broke(card).length, 1);
  assert.deepEqual(m.reruns, [101]);
});

test("lost rerun: asked, but GitHub still on attempt 1 five minutes later, warns once that it wasn't rerun", async () => {
  const m = setup({ merge: [tests("failure"), lint("success")] });
  const card = m.card();
  m.merge(card);
  await m.at(0, 10);
  m.restart();
  await m.every(10.25, 14.75);
  assert.deepEqual(m.said, []);
  await m.every(15, 30);
  assert.deepEqual(m.reruns, [101]);
  assert.equal(m.said.length, 1);
  assert.match(m.said[0].texto, /falhou e não deu para repetir/);
});

test("one-hour stop: nothing read past the hour, and a failure first seen then says nothing", async () => {
  const m = setup({ merge: [tests(null), lint(null)] });
  const card = m.card();
  m.merge(card);
  await m.at(0, 30);
  m.gh[C] = [tests("failure"), lint("success")];
  await m.at(61, 63, 70);
  assert.deepEqual(m.readsOf(C).filter((x) => x >= 60), []);
  assert.deepEqual(m.reruns, []);
  assert.deepEqual(m.said, []);
  assert.deepEqual(m.ended(card), ["hora"]);
});

test("a rerun asked within the hour is followed past it: asked at 55 min, fails at 70, one warning", async () => {
  const m = setup({ merge: [tests(null), lint("success")] });
  const card = m.card();
  m.merge(card);
  await m.at(0, 10, 54);
  m.gh[C] = [tests("failure"), lint("success")];
  await m.at(56);
  assert.deepEqual(m.reruns, [101]);
  m.gh[C] = [tests(null, { tentativa: 2 }), lint("success")];
  await m.every(58, 69, 1);
  m.gh[C] = [tests("failure", { tentativa: 2 }), lint("success")];
  await m.at(70, 72);
  assert.equal(m.said.length, 1);
  assert.match(m.said[0].texto, /falhou de novo/);
});

// One warning per merge, so it waits for the checks still running: it names everything that broke, not just the first.
test("waits for the checks still running before warning, then names every check that broke", async () => {
  const m = setup({ merge: [tests("failure"), lint(null)] });
  m.rerun = { ok: false };
  const card = m.card();
  m.merge(card);
  await m.every(0, 20);
  assert.deepEqual(m.said, []);
  m.gh[C] = [tests("failure"), lint("failure")];
  await m.every(20.25, 30);
  assert.deepEqual(m.broke(card).map((b) => b.checks.map((x) => x.nome)), [["Testes / node 22", "Lint"]]);
  assert.equal(m.said.length, 1);
  assert.match(m.said[0].texto, /"Testes \/ node 22" falhou.*"Lint" falhou/);
});

test("a check still running at the end of the hour does not hold the warning back", async () => {
  const m = setup({ merge: [tests("failure"), lint(null)] });
  m.rerun = { ok: false };
  const card = m.card();
  m.merge(card);
  await m.every(0, 59.75);
  assert.deepEqual(m.broke(card).map((b) => b.checks.map((x) => x.nome)), [["Testes / node 22"]]);
  assert.equal(m.said.length, 1);
  await m.every(60, 70);
  assert.equal(m.said.length, 1);
});

test("GitHub unreadable or results pending: waits and says nothing, then follows the real answer", async () => {
  const m = setup({ parent: null, merge: null });
  const card = m.card();
  m.merge(card);
  await m.at(0, 2, 4);
  m.gh[C] = [tests(null)];
  await m.at(6);
  m.gh[C] = [tests("failure")];
  await m.at(8);
  m.gh[P] = [before(tests(null))];
  await m.at(10);
  assert.deepEqual(m.reruns, []);
  assert.deepEqual(m.said, []);
  m.gh[P] = [before(tests("success"))];
  await m.at(12);
  assert.deepEqual(m.reruns, [101]);
  assert.deepEqual(m.said, []);
});

test("two merges close together: the warning says it may be either task and names both", async () => {
  const m = setup();
  const first = m.card("Menu lateral"), second = m.card("Botão novo");
  m.gh[C2] = [tests(null)];
  m.merge(first, { commit: C2, at: -20 });
  m.merge(second);
  m.gh[C] = [tests("failure"), lint("success")];
  m.rerun = { erro: "sem permissão" };
  await m.at(0, 10);
  assert.deepEqual(m.lines(second), [
    '"Testes / node 22" passava antes do merge e falhou na main. Não deu para repetir.',
    `Pode ser esta tarefa ou "Menu lateral" (card #${first.numero}), que entrou 20 min antes.`,
  ]);
  assert.equal(m.said.length, 1);
  assert.match(m.said[0].texto, /^A main quebrou depois de "Botão novo"\. .* Pode ser esta tarefa ou "Menu lateral", que entrou 20 min antes\.$/);
  assert.deepEqual(m.broke(second)[0].outra, { numero: first.numero, titulo: "Menu lateral", min: 20 });
});

test("a merge more than an hour before, or already green, is not named", async () => {
  const m = setup();
  const old = m.card("Antiga"), green = m.card("Verde"), now = m.card("Agora");
  m.merge(old, { commit: "e".repeat(40), at: -70 });
  m.merge(green, { commit: C2, at: -10 });
  m.gh[C2] = [tests("success")];
  m.merge(now);
  m.gh[C] = [tests("failure")];
  m.rerun = { erro: "sem permissão" };
  await m.at(-10, 0, 10);
  assert.equal(m.said.length, 1);
  assert.doesNotMatch(m.said[0].texto, /Pode ser/);
});

test("a secret in a check name is masked on the card and in the notice", async () => {
  const m = setup({ parent: [], merge: [check(105, "deploy segredo-muito-longo-123", "failure")] });
  m.rerun = { erro: "x" };
  const card = m.card();
  m.merge(card);
  await m.at(0, 2);
  assert.equal(m.said.length, 1);
  assert.doesNotMatch(m.said[0].texto, /segredo-muito-longo-123/);
  assert.doesNotMatch(m.lines(card).join(" "), /segredo-muito-longo-123/);
});

test("a broken reader never throws out of the tick", async () => {
  const m = setup();
  const card = m.card();
  m.merge(card);
  const watch = createMainWatch({ github: { checksDoCommit: async () => { throw new Error("gh sumiu"); }, paiDoCommit: async () => P }, avisos: null,
    store: { watched: async () => [{ card, entrou: { id: 1, quando: new Date(T0), commit: C, repo: REPO, antes: P }, fim: null }], events: async () => [], note: async () => true }, agora: () => T0 + 10 * MIN });
  await watch.look();
  const broken = createMainWatch({ github: {}, avisos: null, store: { watched: async () => { throw new Error("banco caiu"); } } });
  await broken.look();
});

test("entrouNaMain: only the Developer's own merges, with how each watch ended", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const novo = () => criarCard(banco, { agente: "dev", pessoa: "gustavo", repo: REPO, projeto: "x", titulo: "Botão", pedido: "P", conversa: crypto.randomUUID() });
  const a = await novo(), b = await novo(), c = await novo();
  await evento(banco, a.numero, "entrou", { commit: C, repo: REPO, por: "main", antes: P });
  await evento(banco, b.numero, "entrou", { commit: C2, repo: REPO, por: "pr" });
  await evento(banco, c.numero, "entrou", { commit: C2, repo: REPO, por: "main" });
  const lidos = await entrouNaMain(banco, new Date(Date.now() - 3_600_000));
  assert.deepEqual(lidos.map((x) => [x.card.numero, x.entrou.antes, x.fim]), [[a.numero, P, null], [c.numero, null, null]]);
  await evento(banco, a.numero, "main-quebrou", { entrou: lidos[0].entrou.id, checks: [] });
  await evento(banco, c.numero, "main-watch-end", { entrou: lidos[1].entrou.id, motivo: "verde" });
  assert.deepEqual((await entrouNaMain(banco, new Date(Date.now() - 3_600_000))).map((x) => x.fim), ["quebrou", "verde"]);
});
