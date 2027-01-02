// Where the time of a task went, from its creation to its last ready PR (or the end, or now while it runs): pieces in time order
// that cover the whole span, one role each. Pure function over the card and its event log; the popup draws it (time-strip.mjs in
// site/public). Roles: pm, designer, dev, reviewer (review and security run together, and then the last tests), qa, you (the plan or a question waiting
// for the owner) and idle (queue, pause, limit, stop, crash, `turn`: the wait for the heavy turn to test, and `ready`: a ready PR until the task came
// back to work, the only piece out of the total).
import { esperasDaVez } from "./time.mjs";
const ROLE = { grill: "pm", produto: "pm", design: "designer", dev: "dev", review: "reviewer", seguranca: "reviewer", qa: "qa" };
const RANK = { grill: 0, produto: 1, design: 2 };
// What ends the strip. `respondeu`: the owner only asked, and the card is ready again with no new PR.
const ENDS = ["pr", "feito", "cancelado", "respondeu"];
const RUNNING = ["grill", "fazendo", "na-fila", "spec-para-aprovar"];
// A gap between two stages shorter than this is the engine at work, not a queue.
const NOISE = 30_000;

const ms = (v) => { const t = v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(v); return Number.isFinite(t) ? t : null; };
const isReady = (p) => p.what === "ready";
const isWork = (p) => p.role !== "idle" && p.role !== "you";
const idle = (what = "queue") => ({ role: "idle", what });

/** { total, running, pieces: [{ role, from, to, what, writing?, parts? }] } with times in ms, or null with too little to draw. */
export function timeStrip(card, events = [], now = Date.now()) {
  const list = events.filter((e) => ms(e.quando) !== null);
  const start = ms(card?.criado) ?? (list.length ? ms(list[0].quando) : null);
  if (start === null) return null;

  const pieces = [], questions = new Set();
  let cur = { ...idle(), from: start };
  let seen = start; // the time of the last event, for a crash
  let concluded = null; // rank of the planning stage that closed and has nothing after it yet
  let fix = null; // why the Dev is working again
  let before = null; // what a question interrupted
  let closed = false; // the PR is ready, or the task ended: only going back to work opens the strip again
  let round = 0; // the first piece since it came back
  const open = []; // the events that were not skipped while closed

  const go = (t, next) => {
    const at = Math.max(t, cur.from);
    if (at > cur.from) pieces.push({ ...cur, to: at });
    cur = { ...next, from: at };
  };
  // Something else starts: a process that already ended (`gasto`) did not work until then.
  const leave = () => { if (isWork(cur) && cur.spentAt != null) go(cur.spentAt, idle()); };
  const ownerWaited = () => { if (cur.role === "idle") cur = { role: "you", what: "approval", from: cur.from }; };
  const lastOf = (role) => (cur.role === role ? cur : pieces.findLast((p, i) => i >= round && p.role === role));
  const approveLast = () => {
    const last = isWork(cur) ? cur : pieces.findLast(isWork);
    if (last && (last.what === "review" || last.what === "qa")) last.what += "-ok";
  };

  for (const e of list) {
    const t = ms(e.quando), d = e.dados ?? {}, role = ROLE[d.etapa];
    if (closed) {
      if (e.tipo !== "volta" && e.tipo !== "last-check-start" && !(e.tipo === "etapa" && role)) continue;
      go(t, idle());
      closed = false; round = pieces.length;
    }
    open.push(e);
    if (e.tipo === "etapa" && role) {
      // A plan or screen stage again after one closed: the owner had it and asked for a change.
      if (concluded !== null && RANK[d.etapa] <= concluded) ownerWaited();
      concluded = null;
      if (role === "reviewer" && cur.role === "reviewer" && cur.what !== "tests") continue;
      leave();
      if (role === "qa") approveLast();
      const what = role === "dev" ? fix ?? "code" : { grill: "grill", produto: "plan", design: "design", review: "review", seguranca: "review", qa: "qa" }[d.etapa];
      go(t, { role, what });
      if (role === "reviewer" || role === "qa") fix = null;
      questions.clear();
    } else if (e.tipo === "gasto" && cur.role === role) cur.spentAt = t;
    else if (e.tipo === "dev-fechou" && cur.role === "dev") cur.closed = true;
    else if (e.tipo === "checagem" && cur.role === "dev") {
      if (cur.spentAt != null) cur.writing = cur.spentAt - cur.from;
      cur.spentAt = null;
      go(t, idle());
    } else if (e.tipo === "last-check-start") {
      // The tests of the whole card, on GitHub or here, after the review: the card is still at the reviewer (the board's column), and QA has not begun.
      leave();
      approveLast();
      go(t, { role: "reviewer", what: "tests" });
    } else if (e.tipo === "last-check") {
      if (cur.what === "tests") { if (d.ok !== true) cur.what = "tests-back"; go(t, idle()); }
    } else if (e.tipo === "concluida" && (role === "pm" || role === "designer")) {
      if (cur.role === role) { cur.spentAt = null; go(t, idle()); }
      concluded = RANK[d.etapa];
    } else if (e.tipo === "aprovado") {
      leave();
      ownerWaited();
      go(t, idle());
      concluded = null;
    } else if (e.tipo === "entregas") {
      const dev = lastOf("dev");
      if (dev && dev.what === "code" && d.total > 1 && Number.isInteger(d.de) && d.ate > d.de) Object.assign(dev, { what: "part", parts: { from: d.de + 1, to: d.ate, total: d.total } });
    } else if (e.tipo === "volta") {
      if (d.origem === "checagem") { fix ??= "fix-tests"; continue; }
      const who = d.origem === "review" || d.origem === "seguranca" ? "reviewer" : d.origem === "qa" ? "qa" : null;
      fix = who === "reviewer" ? "fix-review" : who === "qa" ? "fix-qa" : "fix";
      const last = who && lastOf(who);
      if (last) last.what = who === "qa" ? "qa-back" : "review-back";
      if (who && cur.role === who) { cur.spentAt = null; go(t, idle()); }
    } else if (e.tipo === "barrou" && d.barrou === true && d.etapa === "qa") {
      const qa = lastOf("qa");
      if (qa) qa.what = "qa-back";
    } else if (e.tipo === "pergunta") {
      questions.add(d.id);
      if (cur.role !== "you") { before = cur; go(t, { role: "you", what: "answer" }); }
    } else if (e.tipo === "resposta" || e.tipo === "pergunta-expirou") {
      if (questions.delete(d.id) && !questions.size && cur.role === "you" && cur.what === "answer") {
        go(t, e.tipo === "resposta" && before ? { role: before.role, what: before.what, ...(before.parts && { parts: before.parts }) } : idle(e.tipo === "resposta" ? "queue" : "stuck"));
      }
    // `freio`: stopped by the brakes, which write no `travou`.
    } else if (["travou", "freio", "parado", "limite"].includes(e.tipo)) {
      // Stopped in the middle of the check after Dev closed (tests that ran out of time): that was testing, not a queue.
      if (cur.closed && cur.spentAt != null) { cur.writing = cur.spentAt - cur.from; cur.spentAt = null; }
      leave();
      go(t, idle(e.tipo === "parado" ? "paused" : e.tipo === "limite" ? "limit" : "stuck"));
      questions.clear();
    } else if (e.tipo === "recuperado" && isWork(cur)) go(cur.spentAt ?? seen, idle("crash"));
    else if (e.tipo === "retomado" && cur.role === "idle") go(t, idle());
    else if (ENDS.includes(e.tipo)) {
      leave();
      if (e.tipo !== "cancelado") approveLast();
      else if (concluded !== null) ownerWaited(); // cancelled over a plan waiting for a yes
      go(t, idle("ready"));
      closed = true; concluded = fix = before = null;
      questions.clear();
    }
    seen = t;
  }

  const running = !closed && (RUNNING.includes(card.estado) || questions.size > 0);
  if (running) {
    if (card.estado === "spec-para-aprovar") { leave(); ownerWaited(); }
    else if (card.estado === "na-fila") leave();
    if (cur.role === "dev" && cur.spentAt != null) cur.writing = cur.spentAt - cur.from;
    go(now, idle());
  // Stopped with no end: the strip ends where the work stopped. Closed, it already ended.
  } else if (cur.role !== "idle") go(seen, idle());

  const out = tidy(carve(pieces, esperasDaVez(open, running ? now : seen)), running);
  if (!out.some(isWork)) return null;
  return {
    total: out.reduce((sum, p) => sum + (isReady(p) ? 0 : p.to - p.from), 0), running,
    pieces: out.map((p) => ({ role: p.role, from: p.from, to: p.to, what: p.what, ...(p.writing != null && { writing: Math.min(p.writing, p.to - p.from) }), ...(p.parts && { parts: p.parts }) })),
  };
}

// The waits for the heavy turn come out of the piece they fell in, which goes on after them. A wait shorter than a gap stays inside it, and so does,
// in the wait, the instant a stage lasted before it had to stop.
function carve(pieces, waits) {
  const long = waits.filter(([from, to]) => to - from >= NOISE);
  if (!long.length) return pieces;
  return pieces.flatMap((p) => {
    if (p.role === "you" || isReady(p)) return [p];
    const out = [], part = (from, to) => {
      if (to <= from) return;
      const { writing, ...rest } = p, wrote = writing == null ? null : Math.max(0, Math.min(to, p.from + writing) - from);
      out.push({ ...rest, from, to, ...(wrote !== null && wrote < to - from && { writing: wrote }) });
    };
    let at = p.from;
    for (const [from, to] of long) {
      const a = Math.max(from, at), b = Math.min(to, p.to);
      if (b <= a) continue;
      const start = isWork(p) && a - at < NOISE ? at : a;
      part(at, start);
      out.push({ ...idle("turn"), from: start, to: b });
      at = b;
    }
    if (!out.length) return [p];
    part(at, p.to);
    return out;
  });
}

// Short gaps join the piece before them (the first one and those after a ready PR, the piece after); equal waits in a row become one.
function tidy(pieces, running) {
  const out = [];
  let early = null;
  for (const piece of pieces) {
    const p = early === null ? piece : { ...piece, from: early };
    early = null;
    const last = out.at(-1);
    if (p.role === "idle" && !isReady(p) && p.to - p.from < NOISE) { if (last && !isReady(last)) last.to = p.to; else early = p.from; continue; }
    if (last && !isWork(p) && last.role === p.role && last.what === p.what) last.to = p.to;
    else out.push({ ...p });
  }
  // It just came back and waits its turn: that is the piece it is on.
  if (running && early !== null && out.length) out.push({ ...pieces.at(-1), from: early });
  return out;
}
