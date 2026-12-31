import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { eventos, lerCard } from "./cards.mjs";
import { MAX_TRANSIENT_FAILURES, retryDelay } from "./transient.mjs";
import { montar, cardEm, rodada, tipos } from "../tests/whole-pipeline.mjs";

const T0 = Date.parse("2026-12-28T16:00:00Z");
const MIN = 60_000;

test("overload retries the same session, survives restart, and clears tracking on success", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let now = T0, calls = 0;
  const m = montar(t, banco, {
    agora: () => now,
    rodar: { dev: () => ++calls === 1 ? { erro: "529 overloaded_error" } : { texto: "feito\nCommit: Add CSV export", erro: null } },
  });
  const card = await cardEm(m, banco);
  await rodada(m);

  const waiting = await lerCard(banco, card.numero);
  const session = m.chamadas[0].sessao;
  assert.equal(waiting.estado, "na-fila");
  assert.equal(waiting.retomar, true);
  assert.equal(waiting.sessao, session);
  assert.equal(waiting.retomarEm.getTime(), T0 + MIN);

  await m.esteira.mensagem({ numero: card.numero, texto: "When will it retry?" });
  assert.match((await tipos(banco, card.numero, "andamento")).at(-1).dados.texto, /Tento de novo às/);

  const restarted = { ...m, esteira: m.restart() };
  await rodada(restarted);
  assert.equal(calls, 1, "the persisted deadline keeps the task waiting after restart");
  now = waiting.retomarEm.getTime() + 1;
  await rodada(restarted);

  const finished = await lerCard(banco, card.numero);
  assert.equal(finished.estado, "pr-pronta");
  assert.equal(restarted.chamadas[1].sessao, restarted.chamadas[0].sessao);
  assert.equal(restarted.chamadas[1].primeira, false);
  assert.equal((await eventos(banco, card.numero)).filter((e) => e.tipo === "transient-retry-reset").length, 1);
});

test("network and HTTP 5xx failures back off, then lock after the last wait", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let now = T0, calls = 0;
  const failures = [
    Object.assign(new Error("fetch failed"), { cause: Object.assign(new Error("socket reset"), { code: "ECONNRESET" }) }),
    Object.assign(new Error("upstream response"), { status: 503 }),
    Object.assign(new Error("HTTP 502 Bad Gateway"), { statusCode: 502 }),
    new Error("529 overloaded_error"),
    new Error("API Error: Connection error."),
  ];
  const m = montar(t, banco, { agora: () => now, rodar: { dev: () => { throw failures[calls++ % failures.length]; } } });
  const card = await cardEm(m, banco);

  for (let attempt = 1; attempt < MAX_TRANSIENT_FAILURES; attempt++) {
    await rodada(m);
    const queued = await lerCard(banco, card.numero);
    assert.equal(queued.estado, "na-fila", `failure ${attempt}`);
    assert.equal(queued.retomarEm.getTime(), now + retryDelay(attempt));
    now = queued.retomarEm.getTime() + 1;
  }
  await rodada(m);

  const all = Array.from({ length: MAX_TRANSIENT_FAILURES }, (_, n) => n + 1), locked = await lerCard(banco, card.numero);
  assert.equal(locked.estado, "travou");
  assert.match(locked.motivo, new RegExp(`${MAX_TRANSIENT_FAILURES} tentativas`));
  assert.equal(calls, MAX_TRANSIENT_FAILURES);
  assert.deepEqual((await tipos(banco, card.numero, "transient-failure")).map((e) => e.dados.attempt), all);

  await m.esteira.retomar({ numero: card.numero });
  await rodada(m);
  const resumed = await lerCard(banco, card.numero);
  assert.equal(resumed.estado, "na-fila", "Resume starts a new consecutive-failure streak");
  assert.equal(resumed.retomarEm.getTime(), now + MIN);
  assert.deepEqual((await tipos(banco, card.numero, "transient-failure")).map((e) => e.dados.attempt), [...all, 1]);
});

test("transient review errors requeue the review and resume its session", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let now = T0, calls = 0;
  const m = montar(t, banco, {
    agora: () => now,
    etapas: { review: true },
    rodar: {
      review: () => ++calls === 1
        ? { texto: "", erro: "HTTP 503 Service Unavailable" }
        : { texto: "## Findings\nNone.", textos: ["## Findings\nNone."], erro: null },
    },
  });
  const card = await cardEm(m, banco);
  await rodada(m);

  const waiting = await lerCard(banco, card.numero);
  const review = m.chamadas.filter((call) => call.etapa === "review");
  assert.equal(waiting.estado, "na-fila");
  assert.equal(waiting.etapa, "review");
  assert.equal(waiting.retomar, true);
  assert.equal(waiting.sessao, review[0].sessao);

  now = waiting.retomarEm.getTime() + 1;
  await rodada(m);
  const retriedReview = m.chamadas.filter((call) => call.etapa === "review");
  assert.equal(calls, 2);
  assert.equal(retriedReview[1].sessao, retriedReview[0].sessao);
  assert.equal(retriedReview[1].primeira, false);
  assert.equal((await lerCard(banco, card.numero)).estado, "pr-pronta");
});

test("unknown errors still lock immediately without scheduling a retry", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let calls = 0;
  const m = montar(t, banco, { rodar: { dev: () => { calls++; throw new Error("SyntaxError at line 512"); } } });
  const card = await cardEm(m, banco);
  await rodada(m);

  const locked = await lerCard(banco, card.numero);
  assert.equal(locked.estado, "travou");
  assert.match(locked.motivo, /SyntaxError at line 512/);
  assert.equal(locked.retomarEm, null);
  assert.equal(calls, 1);
  assert.equal((await tipos(banco, card.numero, "transient-failure")).length, 0);
});

test("permanent result errors still lock immediately", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let calls = 0;
  const m = montar(t, banco, { rodar: { dev: () => { calls++; return { texto: "", erro: "expected 500 rows, got 3" }; } } });
  const card = await cardEm(m, banco);
  await rodada(m);

  const locked = await lerCard(banco, card.numero);
  assert.equal(locked.estado, "travou");
  assert.match(locked.motivo, /expected 500 rows, got 3/);
  assert.equal(locked.retomarEm, null);
  assert.equal(calls, 1);
  assert.equal((await tipos(banco, card.numero, "transient-failure")).length, 0);
});

test("a permanent error breaks the transient failure streak before Resume", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let now = T0, calls = 0;
  const failures = ["529 overloaded_error", "No overload matches this call", "529 overloaded_error"];
  const m = montar(t, banco, { agora: () => now, rodar: { dev: () => ({ texto: "", erro: failures[calls++] }) } });
  const card = await cardEm(m, banco);
  await rodada(m);
  const queued = await lerCard(banco, card.numero);
  assert.equal(queued.estado, "na-fila");
  now = queued.retomarEm.getTime() + 1;
  await rodada(m);
  const locked = await lerCard(banco, card.numero);
  assert.equal(locked.estado, "travou", "TypeScript overload errors are permanent");
  assert.match(locked.motivo, /No overload matches this call/);
  assert.equal((await tipos(banco, card.numero, "transient-failure")).length, 1);
  await m.esteira.retomar({ numero: card.numero });
  await rodada(m);
  const resumed = await lerCard(banco, card.numero);
  assert.equal(resumed.estado, "na-fila");
  assert.equal(resumed.retomarEm.getTime(), now + MIN);
  assert.deepEqual((await tipos(banco, card.numero, "transient-failure")).map((e) => e.dados.attempt), [1, 1]);
});
