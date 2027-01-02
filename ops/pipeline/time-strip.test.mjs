import test from "node:test";
import assert from "node:assert/strict";
import { timeStrip } from "./time-strip.mjs";
import { ESPEROU, SAIU } from "./heavy-turn.mjs";
import { BACK, CARD, EVENTS, READY_AGAIN, ev, at } from "./time-strip.sample.mjs";

const MIN = 60_000;
const sum = (s, role) => s.pieces.filter((p) => p.role === role).reduce((a, p) => a + p.to - p.from, 0);
const covers = (s) => {
  assert.equal(s.pieces.reduce((a, p) => a + p.to - p.from, 0), s.total);
  s.pieces.forEach((p, i) => { assert.ok(p.to > p.from, `piece ${i} is empty`); if (i) assert.equal(p.from, s.pieces[i - 1].to, `gap or overlap at ${i}`); });
};

test("real task: 2 h 20 min, 43 min waiting for the owner, the Dev 1 h 2 min", () => {
  const s = timeStrip(CARD, EVENTS, at("20:00:00"));
  covers(s);
  assert.equal(s.running, false);
  assert.deepEqual([Math.round(s.total / MIN), Math.round(sum(s, "you") / MIN), Math.round(sum(s, "dev") / MIN)], [140, 43, 62]);
  assert.deepEqual(s.pieces.map((p) => `${p.role}:${p.what}`), [
    "pm:grill", "pm:plan", "designer:design", "you:approval", "dev:part", "dev:part", "dev:part", "dev:part", "dev:part", "dev:part",
    "reviewer:review-back", "dev:fix-review", "reviewer:review-ok", "qa:qa-back", "dev:fix-qa", "reviewer:review-ok", "qa:qa-ok",
  ]);
  const fourth = s.pieces[7];
  assert.deepEqual(fourth.parts, { from: 4, to: 4, total: 6 });
  assert.equal(fourth.writing, at("14:59:35") - at("14:53:53"));
});

test("while it runs the last piece goes to now; waiting for approval and for an answer are the owner's", () => {
  const upTo = (time) => EVENTS.filter((e) => Date.parse(e.quando) <= at(time));
  const running = timeStrip({ ...CARD, estado: "fazendo" }, upTo("14:40:00"), at("14:40:00"));
  covers(running);
  assert.equal(running.running, true);
  assert.deepEqual([running.pieces.at(-1).role, running.pieces.at(-1).to, running.pieces.at(-1).writing], ["dev", at("14:40:00"), at("14:38:07") - at("14:33:16")]);
  const approval = timeStrip({ ...CARD, estado: "spec-para-aprovar" }, upTo("13:50:14"), at("14:00:14"));
  assert.deepEqual([approval.pieces.at(-1).role, approval.pieces.at(-1).to - approval.pieces.at(-1).from], ["you", 10 * MIN]);
  const asked = [ev("13:00:00", "etapa", { etapa: "grill" }), ev("13:01:00", "pergunta", { id: "q" }), ev("13:06:00", "resposta", { id: "q" })];
  const s = timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "grill" }, asked, at("13:08:00"));
  assert.deepEqual(s.pieces.map((p) => [p.role, (p.to - p.from) / MIN]), [["pm", 1], ["you", 5], ["pm", 2]]);
});

test("asking for a change in the plan is the owner's time too", () => {
  const list = [ev("13:00:00", "etapa", { etapa: "produto" }), ev("13:02:00", "gasto", { etapa: "produto" }), ev("13:02:00", "concluida", { etapa: "produto" }), ev("13:12:00", "etapa", { etapa: "produto" }), ev("13:14:00", "concluida", { etapa: "produto" }), ev("13:20:00", "aprovado")];
  const s = timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "na-fila" }, list, at("13:21:00"));
  assert.deepEqual(s.pieces.map((p) => p.role), ["pm", "you", "pm", "you", "idle"]);
});

test("queue, pause, limit, stop and crash are idle, and a stopped task does not keep growing", () => {
  const dev = (time) => ev(time, "etapa", { etapa: "dev" });
  const list = [dev("13:05:00"), ev("13:10:00", "parado"), ev("13:30:00", "retomado"), dev("13:31:00"), ev("13:40:00", "limite"), dev("14:00:00"), ev("14:05:00", "andamento"), ev("14:20:00", "recuperado"), dev("14:21:00"), ev("14:30:00", "travou")];
  const s = timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "travou" }, list, at("19:00:00"));
  covers(s);
  assert.equal(s.running, false);
  assert.equal(s.pieces.at(-1).to, at("14:30:00"));
  assert.deepEqual(s.pieces.filter((p) => p.role === "idle").map((p) => p.what), ["queue", "paused", "queue", "limit", "crash"]);
  assert.equal(sum(s, "dev"), (5 + 9 + 5 + 9) * MIN);
});

test("old cards with only stage events still draw; with no stage at all there is nothing", () => {
  const s = timeStrip({ estado: "pr-pronta" }, [ev("13:00:00", "etapa", { etapa: "grill" }), ev("13:05:00", "etapa", { etapa: "dev" }), ev("13:30:00", "etapa", { etapa: "qa" }), ev("13:40:00", "pr")], at("15:00:00"));
  covers(s);
  assert.deepEqual(s.pieces.map((p) => [p.role, p.what]), [["pm", "grill"], ["dev", "code"], ["qa", "qa-ok"]]);
  assert.equal(timeStrip({ criado: "2026-12-20T13:00:00Z", estado: "na-fila" }, [], at("14:00:00")), null);
  assert.equal(timeStrip({}, [], at("14:00:00")), null);
});

const wait = (time, motivo = "vez") => ev(time, ESPEROU, { motivo }), over = (time, chegou = true) => ev(time, SAIU, { chegou });
const says = (s) => s.pieces.map((p) => `${p.role}:${p.what}:${(p.to - p.from) / MIN}${p.writing == null ? "" : `:${p.writing / MIN}`}`);
const DEV = [ev("13:00:00", "etapa", { etapa: "dev" })], C = { criado: "2026-12-20T13:00:00Z", estado: "fazendo" };

test("waiting for the heavy turn is idle, before the check, before QA and inside the Dev, and the pieces still add up", () => {
  const list = [...DEV, wait("13:05:00"), wait("13:07:00", "folga"), over("13:10:00"), ev("13:20:00", "gasto", { etapa: "dev" }), wait("13:20:00"), over("13:30:00"), ev("13:34:00", "checagem", { ok: true }), ev("13:34:00", "entregas", { de: 0, ate: 1, total: 1 }),
    ev("13:34:00", "etapa", { etapa: "qa" }), wait("13:34:01"), over("13:40:01"), ev("13:48:00", "gasto", { etapa: "qa" }), ev("13:48:00", "pr")];
  const s = timeStrip({ ...C, estado: "pr-pronta" }, list, at("15:00:00"));
  covers(s);
  assert.equal(s.total, 48 * MIN);
  assert.deepEqual(s.pieces.map((p) => `${p.role}:${p.what}`), ["dev:code", "idle:turn", "dev:code", "idle:turn", "dev:code", "idle:turn", "qa:qa-ok"]);
  assert.deepEqual(s.pieces.map((p) => Math.round((p.to - p.from) / MIN)), [5, 5, 10, 10, 4, 6, 8]);
  // Writing and testing split where they were: the last Dev piece is only the check.
  assert.deepEqual(s.pieces.filter((p) => p.role === "dev").map((p) => p.writing ?? null), [null, null, 0]);
});

test("a wait still open is the running piece; one closed by a crash, Stop, cancel or new stage ends there; a short one is not drawn", () => {
  const open = timeStrip(C, [...DEV, wait("13:05:00")], at("13:12:00"));
  assert.equal(open.running, true);
  assert.deepEqual(says(open), ["dev:code:5", "idle:turn:7"]);
  const crash = timeStrip(C, [...DEV, wait("13:05:00"), ev("13:15:00", "recuperado"), ev("13:16:00", "etapa", { etapa: "dev" })], at("13:20:00"));
  covers(crash);
  assert.deepEqual(crash.pieces.filter((p) => p.what === "turn").map((p) => [p.from, p.to]), [[at("13:05:00"), at("13:15:00")]]);
  const stopped = timeStrip({ ...C, estado: "travou" }, [...DEV, wait("13:05:00"), ev("13:15:00", "parado")], at("19:00:00"));
  covers(stopped);
  assert.deepEqual(says(stopped), ["dev:code:5", "idle:turn:10"]);
  const next = timeStrip(C, [...DEV, wait("13:05:00"), ev("13:10:00", "etapa", { etapa: "review" })], at("13:12:00"));
  covers(next);
  assert.deepEqual(next.pieces.map((p) => p.role), ["dev", "idle", "reviewer"]);
  const without = timeStrip(C, [...DEV, ev("13:08:00", "andamento")], at("13:12:00"));
  assert.deepEqual(timeStrip(C, [...DEV, wait("13:05:00"), over("13:05:20"), ev("13:08:00", "andamento")], at("13:12:00")), without);
});

test("the last check is the reviewer's time, where the board shows it, between the review and QA; red, it went back", () => {
  const base = [ev("14:00:00", "etapa", { etapa: "dev" }), ev("14:05:00", "gasto", { etapa: "dev" }), ev("14:05:01", "checagem", { ok: true, deferred: true }),
    ev("14:05:01", "etapa", { etapa: "review" }), ev("14:08:00", "gasto", { etapa: "review" }), ev("14:08:01", "last-check-start")];
  const card = { numero: 1, criado: new Date(at("14:00:00")).toISOString() };
  const pieces = (more, estado = "pr-pronta") => timeStrip({ ...card, estado }, [...base, ...more], at("14:20:00")).pieces.map((p) => [p.role, p.what, Math.round((p.to - p.from) / 60_000)]);
  assert.deepEqual(pieces([ev("14:18:00", "last-check", { ok: true }), ev("14:18:00", "etapa", { etapa: "qa" }), ev("14:20:00", "gasto", { etapa: "qa" }), ev("14:20:00", "pr")]), [["dev", "code", 5], ["reviewer", "review-ok", 3], ["reviewer", "tests", 10], ["qa", "qa-ok", 2]]);
  assert.deepEqual(pieces([], "fazendo").at(-1), ["reviewer", "tests", 12]);
  assert.deepEqual(pieces([ev("14:18:00", "last-check", { ok: false }), ev("14:18:00", "volta", { origem: "checagem" }), ev("14:18:00", "etapa", { etapa: "dev" })], "fazendo").slice(2), [["reviewer", "tests-back", 10], ["dev", "fix-tests", 2]]);
});

test("stopped by the brakes is stuck, not queued; a review that starts over the tests is a piece of its own", () => {
  const review = [...DEV, ev("13:05:00", "checagem", { ok: true }), ev("13:05:00", "etapa", { etapa: "review" }), ev("13:08:00", "gasto", { etapa: "review" })];
  const stopped = [...review, ev("13:08:00", "volta", { origem: "review" }), ev("13:08:00", "freio", { motivo: "x" })];
  const s = timeStrip(C, [...stopped, ev("13:48:00", "retomado", { etapa: "dev" }), ev("13:48:00", "etapa", { etapa: "dev" })], at("13:50:00"));
  covers(s);
  assert.deepEqual(says(s), ["dev:code:5", "reviewer:review-back:3", "idle:stuck:40", "dev:fix-review:2"]);
  assert.equal(timeStrip({ ...C, estado: "travou" }, stopped, at("19:00:00")).pieces.at(-1).role, "reviewer", "still stopped: it does not grow");
  const again = timeStrip(C, [...review, ev("13:08:00", "last-check-start"), ev("13:10:00", "etapa", { etapa: "review" })], at("13:12:00"));
  assert.deepEqual(says(again), ["dev:code:5", "reviewer:review-ok:3", "reviewer:tests:2", "reviewer:review:2"]);
});

test("tests that ran out of time are the Dev's; a plan cancelled while it waited for a yes is the owner's", () => {
  const late = [...DEV, ev("13:05:00", "gasto", { etapa: "dev" }), ev("13:05:01", "dev-fechou"), ev("13:25:01", "travou", { motivo: "x" }), ev("13:30:01", "retomado", { etapa: "dev" }), ev("13:30:01", "etapa", { etapa: "dev" })];
  const s = timeStrip(C, late, at("13:32:01"));
  covers(s);
  assert.deepEqual(s.pieces.map((p) => [p.role, p.what, Math.round((p.to - p.from) / MIN), p.writing == null ? null : p.writing / MIN]), [["dev", "code", 25, 5], ["idle", "stuck", 5, null], ["dev", "code", 2, null]]);
  const no = timeStrip({ ...C, estado: "cancelado" }, [ev("13:00:00", "etapa", { etapa: "produto" }), ev("13:02:00", "concluida", { etapa: "produto" }), ev("13:21:00", "cancelado")], at("15:00:00"));
  assert.deepEqual(says(no), ["pm:plan:2", "you:approval:19"]);
});

const short = (s) => s.pieces.map((p) => `${p.role}:${p.what}:${(p.to - p.from) / MIN}`);
const worked = (s) => s.pieces.filter((p) => p.what !== "ready").reduce((a, p) => a + p.to - p.from, 0);
const FIRST = timeStrip(CARD, EVENTS, at("20:00:00"));

test("back from a ready PR, the strip goes on to now; the wait is one piece of no role, out of the total", () => {
  const s = timeStrip({ ...CARD, estado: "fazendo" }, [...EVENTS, ...BACK], at("16:54:41"));
  assert.equal(s.running, true);
  assert.deepEqual(s.pieces.slice(0, 17), FIRST.pieces, "what came before the PR stays as it was");
  assert.deepEqual(short(s).slice(17), ["idle:ready:21", "dev:fix-review:9", "reviewer:review-ok:4", "reviewer:tests:6", "qa:qa-back:5", "dev:fix-qa:5", "reviewer:review-ok:3", "reviewer:tests:7"]);
  assert.equal(s.pieces.at(-1).to, at("16:54:41"));
  assert.equal(s.total, FIRST.total + 39 * MIN); assert.equal(s.total, worked(s));
  assert.deepEqual(["dev", "reviewer", "qa"].map((r) => (sum(s, r) - sum(FIRST, r)) / MIN), [14, 20, 5]);
});

test("ready or done after coming back, it ends at the second PR, with both rounds and the wait", () => {
  const events = [...EVENTS, ...BACK, ...READY_AGAIN], ready = timeStrip(CARD, events, at("20:00:00"));
  assert.equal(ready.running, false);
  assert.equal(ready.pieces.at(-1).to, at("17:04:41"));
  assert.deepEqual(short(ready).slice(-2), ["reviewer:tests:10", "qa:qa-ok:7"]);
  assert.equal(ready.pieces.filter((p) => p.what === "ready").length, 1); assert.equal(ready.total, FIRST.total + 49 * MIN);
  assert.deepEqual(timeStrip({ ...CARD, estado: "feito" }, [...events, ev("19:00:00", "feito")], at("20:00:00")), ready);
});

test("a ready PR that never came back ends there, whatever happens until the merge", () => {
  const later = [ev("16:00:00", "gasto", { etapa: "resposta" }), wait("16:10:00"), ev("16:20:00", "pergunta", { id: "q" }), ev("19:00:00", "feito")];
  assert.deepEqual(timeStrip({ ...CARD, estado: "feito" }, [...EVENTS, ...later], at("20:00:00")), FIRST);
});

test("a wait under 30 s stays and does not grow with the queue after it; just back, the queue is the running piece", () => {
  const ready = [...DEV, ev("13:10:00", "pr"), ev("13:10:10", "volta", { origem: "conflito" })];
  const s = timeStrip(C, [...ready, ev("13:10:15", "etapa", { etapa: "dev" })], at("13:15:10"));
  assert.deepEqual(short(s), ["dev:code:10", `idle:ready:${10 / 60}`, "dev:fix:5"]); assert.equal(s.total, 15 * MIN);
  const queued = timeStrip({ ...C, estado: "na-fila" }, ready, at("13:10:15"));
  assert.equal(queued.running, true); assert.deepEqual(queued.pieces.slice(1).map((p) => [p.what, p.to - p.from]), [["ready", 10_000], ["queue", 5_000]]);
  const stuck = timeStrip({ ...C, estado: "travou" }, [...ready, ev("13:10:11", "freio", { motivo: "x" })], at("19:00:00"));
  assert.equal(stuck.running, false); assert.deepEqual(stuck.pieces.map((p) => p.what), ["code", "ready"], "stopped as it came back: no queue");
});

test("a question of the owner that changed nothing ends at its answer: the card is ready again with no new PR", () => {
  const asked = [...DEV, ev("13:10:00", "pr"), ev("13:30:00", "volta", { origem: "dono" }), ev("13:30:00", "etapa", { etapa: "dev" }), ev("13:34:00", "gasto", { etapa: "dev" }), ev("13:34:00", "respondeu")];
  const s = timeStrip({ ...C, estado: "feito" }, [...asked, ev("19:00:00", "feito")], at("20:00:00"));
  assert.deepEqual(short(s), ["dev:code:10", "idle:ready:20", "dev:fix:4"]); assert.equal(s.total, 14 * MIN); assert.equal(s.running, false);
});
