import test from "node:test";
import assert from "node:assert/strict";
import { readSource, searchRepo } from "./sources.mjs";

const fakeWith = (list, failure) => ({ buscar: async () => { if (failure) throw new Error("GitHub: o gh saiu com erro (1)"); return list; } });
const pr = { number: 7, title: "T", url: "https://github.com/a/b/pull/7", repository: { nameWithOwner: "a/b" }, author: { login: "ana" }, isDraft: false };

test("GitHub item has id slug#number", async () => {
  const items = await readSource({ gatilho: { tipo: "github", alvo: "prs", consulta: "x" }, github: fakeWith([pr]) });
  assert.deepEqual(items, [{ id: "a/b#7", titulo: "T", url: "https://github.com/a/b/pull/7", resumo: { autor: "ana" }, github: { slug: "a/b", numero: 7, autor: "ana" } }]);
});
test("issue item without isDraft and long title cut at 200", async () => {
  const { isDraft, ...issue } = pr;
  const items = await readSource({ gatilho: { tipo: "github", alvo: "issues", consulta: "x" }, github: fakeWith([{ ...issue, title: "y".repeat(500) }]) });
  assert.equal(items[0].titulo.length, 200);
  assert.equal(items[0].id, "a/b#7");
});
test("GitHub item without repository or number skipped", async () => {
  const items = await readSource({ gatilho: { tipo: "github", alvo: "prs", consulta: "x" }, github: fakeWith([{ title: "sem" }, pr]) });
  assert.equal(items.length, 1);
});
test("gh exited with error: readSource throws", async () => {
  await assert.rejects(readSource({ gatilho: { tipo: "github", alvo: "prs", consulta: "x" }, github: fakeWith([], true) }), /GitHub/);
});

const reply = (data) => ({ content: [{ type: "text", text: JSON.stringify({ data: { results: [{ response: { successful: true, data } }] } }) }] });
const composioTrigger = { tipo: "composio", toolkit: "GMAIL", tool: "GMAIL_FETCH_EMAILS", args: { max_results: 5 }, lista: "messages", campoId: "messageId", resumo: ["subject", "sender"], conta: "c1" };
const setUp = (data, { contas = [{ id: "c1", apelido: "Caixa" }], chamarNulo = false, visto } = {}) => ({
  raiz: "/x", pessoa: "p", gatilho: composioTrigger,
  contasPermitidas: async (root, person, toolkit, o) => { if (visto) visto.contas = [root, person, toolkit, o]; return contas; },
  chamarComposio: () => chamarNulo ? null : async (name, args) => { if (visto) visto.chamada = [name, args]; return reply(data); },
});

test("composio: reads list by path and id by campoId", async () => {
  const visto = {};
  const items = await readSource(setUp({ messages: [{ messageId: "m1", subject: "Oi", sender: "x@y" }] }, { visto }));
  assert.deepEqual(items, [{ id: "m1", titulo: "Oi", url: null, resumo: { subject: "Oi", sender: "x@y" } }]);
  assert.equal(visto.contas[3]?.chamar, undefined); // reads registry on disk, without Composio
  assert.equal(visto.chamada[0], "COMPOSIO_MULTI_EXECUTE_TOOL");
  assert.equal(visto.chamada[1].tools[0].account, "c1");
  assert.equal(visto.chamada[1].tools[0].tool_slug, "GMAIL_FETCH_EMAILS");
});
test("composio: finds account by nickname, numeric id becomes text and long value cut", async () => {
  const m = setUp({ messages: [{ messageId: 42, subject: "a\nb" + "z".repeat(400), sender: "x" }] }, { contas: [{ id: "c1", apelido: "Caixa" }] });
  m.gatilho = { ...composioTrigger, conta: "caixa" };
  const [item] = await readSource(m);
  assert.equal(item.id, "42");
  assert.ok(!item.resumo.subject.includes("\n"));
  assert.equal(item.resumo.subject.length, 300);
});
test("composio: list at root (empty path) and dotted path", async () => {
  const m = setUp([{ k: { id: "i1" }, t: "x" }]);
  m.gatilho = { ...composioTrigger, lista: "", campoId: "k.id", resumo: ["t"] };
  const items = await readSource(m);
  assert.deepEqual(items.map((i) => i.id), ["i1"]);
});
test("composio: item without id skipped", async () => {
  const items = await readSource(setUp({ messages: [{ subject: "sem id" }, { messageId: "m2", subject: "ok" }] }));
  assert.deepEqual(items.map((i) => i.id), ["m2"]);
});
test("composio: account not allowed to person throws", async () => {
  await assert.rejects(readSource(setUp({ messages: [] }, { contas: [] })), /conta/);
  await assert.rejects(readSource(setUp({ messages: [] }, { contas: [{ id: "outra", apelido: "Outra" }] })), /conta/);
});
test("composio: answer without list throws", async () => {
  await assert.rejects(readSource(setUp({})), /lista/);
});
test("composio: without read mode throws", async () => {
  await assert.rejects(readSource(setUp({}, { chamarNulo: true })), /modo leitura/);
});
test("composio: refused answer throws", async () => {
  const m = setUp({});
  m.chamarComposio = () => async () => ({ isError: true, content: [] });
  await assert.rejects(readSource(m), /Composio/);
});

// GitHub source with filters and request moment.
const prWith = (n, extra = {}) => ({ ...pr, number: n, ...extra });
const prQuery = (consulta, extra = {}) => ({ tipo: "github", alvo: "prs", consulta, ...extra });

test("semRascunho removes draft; semBot removes dependabot and alike", async () => {
  const rawItems = [prWith(1, { isDraft: true }), prWith(2, { author: { login: "dependabot", is_bot: true } }), prWith(3, { author: { login: "renovate[bot]" } }), prWith(4, { author: { login: "app/dependabot", type: "Bot" } }), prWith(5)];
  const items = await readSource({ gatilho: prQuery("q", { semRascunho: true, semBot: true }), github: fakeWith(rawItems) });
  assert.deepEqual(items.map((i) => i.github.numero), [5]);
  const only = await readSource({ gatilho: prQuery("q"), github: fakeWith(rawItems) });
  assert.equal(only.length, 5);
});

const withRequests = (list, moments, extra = {}) => ({ ...fakeWith(list), eu: async () => "ana", momentoDoPedido: async (slug, n, login) => { (extra.chamadas ??= []).push([slug, n, login]); if (moments[n] instanceof Error) throw moments[n]; return moments[n] ?? null; } });

test("query with review-requested: id carries request moment", async () => {
  const extra = {};
  const gh = () => withRequests([prWith(5)], { 5: "2026-12-15T10:00:00Z" }, extra);
  const [a] = await readSource({ gatilho: prQuery("is:open review-requested:@me"), github: gh() });
  assert.equal(a.id, "a/b#5@2026-12-15T10:00:00Z");
  assert.equal(a.herdaDe, "a/b#5");
  assert.deepEqual(extra.chamadas[0], ["a/b", 5, "ana"]);
  const [b] = await readSource({ gatilho: prQuery("is:open review-requested:@me"), github: withRequests([prWith(5)], { 5: "2026-12-16T09:00:00Z" }) });
  assert.equal(b.id, "a/b#5@2026-12-16T09:00:00Z");
  assert.notEqual(a.id, b.id);
  const [c] = await readSource({ gatilho: prQuery("review-requested:bia"), github: withRequests([prWith(5)], { 5: "2026-12-15T10:00:00Z" }, extra) });
  assert.equal(extra.chamadas.at(-1)[2], "bia");
  assert.ok(c.id.endsWith("@2026-12-15T10:00:00Z"));
});

test("without moment (request to a team), id is slug#number", async () => {
  const [a] = await readSource({ gatilho: prQuery("review-requested:@me"), github: withRequests([prWith(5)], {}) });
  assert.equal(a.id, "a/b#5");
  assert.equal(a.herdaDe, undefined);
  const [b] = await readSource({ gatilho: prQuery("is:open"), github: { ...fakeWith([prWith(5)]), momentoDoPedido: async () => { throw new Error("não devia chamar"); } } });
  assert.equal(b.id, "a/b#5");
});

test("failing timeline leaves only that item out; invalid login does not call timeline", async () => {
  const items = await readSource({ gatilho: prQuery("review-requested:@me"), github: withRequests([prWith(1), prWith(2)], { 1: new Error("GitHub: caiu"), 2: "2026-12-15T10:00:00Z" }) });
  assert.deepEqual(items.map((i) => i.github.numero), [2]);
  const extra = {};
  const garbage = await readSource({ gatilho: prQuery("review-requested:a;b"), github: withRequests([prWith(1)], { 1: "2026-12-15T10:00:00Z" }, extra) });
  assert.equal(extra.chamadas, undefined);
  assert.equal(garbage[0].id, "a/b#1");
});

test("review-requested:@me without gh login: read throws and next, with login, goes normal", async () => {
  const list = [prWith(1), prWith(2)];
  const withoutLogin = { ...withRequests(list, { 1: "2026-12-15T10:00:00Z", 2: "2026-12-15T10:00:00Z" }), eu: async () => null };
  await assert.rejects(readSource({ gatilho: prQuery("review-requested:@me"), github: withoutLogin }), /login/);
  const items = await readSource({ gatilho: prQuery("review-requested:@me"), github: withRequests(list, { 1: "2026-12-15T10:00:00Z", 2: "2026-12-15T10:00:00Z" }) });
  assert.deepEqual(items.map((i) => i.id), ["a/b#1@2026-12-15T10:00:00Z", "a/b#2@2026-12-15T10:00:00Z"]);
});

test("review routine: search goes with executor repo:; without review delivery, query as is", async () => {
  const queries = [];
  const github = { buscar: async (target, c) => { queries.push(c); return [pr]; } };
  const gatilho = { tipo: "github", alvo: "prs", consulta: "is:open review-requested:ana" };
  const cron = (extra) => ({ gatilho, executor: { tipo: "claude-code", conta: "p", repo: "acme/app" }, ...extra });
  assert.equal(searchRepo(cron({ entrega: "review" })), "acme/app");
  assert.equal(searchRepo(cron({})), null);
  assert.equal(searchRepo(cron({ entrega: "review", executor: { tipo: "agente" } })), null);
  assert.equal(searchRepo(cron({ entrega: "review", executor: { tipo: "claude-code", conta: "p", repo: "../x" } })), null);
  await readSource({ gatilho, github, soDoRepo: searchRepo(cron({ entrega: "review" })) });
  await readSource({ gatilho, github, soDoRepo: searchRepo(cron({})) });
  assert.deepEqual(queries, ["is:open review-requested:ana repo:acme/app", "is:open review-requested:ana"]);
  assert.deepEqual(gatilho.consulta, "is:open review-requested:ana", "o gatilho gravado não muda");
  await assert.rejects(readSource({ gatilho, github, soDoRepo: "a b/c" }), /inválido/);
});
