import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPendingRequests, HOLD_MS } from './pending-requests.mjs';
import { criarFilas } from './send-queue.mjs';

const CHAT = 'c1', flat = () => new Promise((ok) => setImmediate(ok));
const ask = (n) => ({ chave: `responder-${n}-q${n}`, tipo: 'responder', numero: n, confirmacao: null, tarefa: { numero: n } });
const confirm = (id, tipo = 'cancelar') => ({ chave: `conf-${id}`, tipo: 'confirmar', numero: 1, confirmacao: { id, tipo }, tarefa: null });
const answer = (n, given) => ({ url: 'answer', body: { n, given }, label: given, after: { url: 'message', body: { n, given } } });
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

/** A page: `reply(url, body)` answers the sends, and `now` is what the server has open. */
function page(t, { kept = memory(), reply = async () => ({}), open = [], first = true } = {}) {
  if (first) t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const x = { posts: [], open, reply };
  x.r = createPendingRequests({
    send: (url, body) => { x.posts.push([url, body.n, body.given]); return x.reply(url, body); }, reread: async () => x.read(), stored: criarFilas({ guardar: kept, sessao: kept, aba: 'a' }), changed: () => {},
    whyGone: (e, reason = '') => ({ text: 'gone', note: reason, quiet: !reason }), unsure: 'unsure',
    rebuild: (key) => (key === 'responder-1-q1' ? { item: ask(1), sent: { label: 'A' } } : null),
  });
  x.read = (o = {}) => { const list = x.open.map((y) => y); x.r.receive(CHAT, { open: list, asking: list }, o); };
  x.entry = (key) => x.r.entries(CHAT).findLast((e) => e.key === key); x.states = () => x.r.entries(CHAT).map((e) => e.state); x.pass = async (ms = HOLD_MS) => { t.mock.timers.tick(ms); await flat(); await flat(); };
  x.read(); return x;
}
const fail = (status, message) => Object.assign(new Error(message), { status });

test('held for 5 s: a change restarts it, undo gives it back, and each request goes on its own', async (t) => {
  const x = page(t, { open: [ask(1), ask(2)] }), [a, b] = x.r.entries(CHAT);
  x.r.hold(a, answer(1, 'A')); await x.pass(4000); x.r.hold(a, answer(1, 'B')); x.r.hold(b, answer(2, 'C')); await x.pass(4000); assert.deepEqual(x.posts, []);
  assert.equal(x.r.undo(b).label, 'C'); assert.deepEqual(x.states(), ['held', 'waiting']);
  await x.pass(1000); assert.deepEqual(x.posts, [['answer', 1, 'B']]); assert.deepEqual(x.states(), ['sent', 'waiting']);
});

test('chosen again while the first is on its way: it goes after, as a message; and as the answer if the first did not go', async (t) => {
  let end; const x = page(t, { open: [ask(1)], reply: () => new Promise((ok, no) => { end = { ok, no }; }) }), [a] = x.r.entries(CHAT);
  x.r.hold(a, answer(1, 'A')); await x.pass(); x.r.hold(a, answer(1, 'B')); assert.equal(a.state, 'sending');
  end.no(fail(502, 'down')); await flat(); await flat(); assert.equal(a.state, 'held'); await x.pass(); assert.deepEqual(x.posts.at(-1), ['answer', 1, 'B']);
  x.r.hold(a, answer(1, 'C')); x.open = []; end.ok({}); await flat(); await flat(); await x.pass(); assert.deepEqual(x.posts.at(-1), ['message', 1, 'C']);
});

test('409: still open, it waits again with the reason; no longer open, it says so; neither asks to try again. Another error does', async (t) => {
  const x = page(t, { open: [ask(1), ask(2), ask(3)] }), [a, b, c] = x.r.entries(CHAT);
  x.reply = async (_, { n }) => { if (n === 2) x.open = [ask(1), ask(3)]; throw fail(n === 3 ? 500 : 409, `no ${n}`); };
  for (const [e, n] of [[a, 1], [b, 2], [c, 3]]) x.r.hold(e, answer(n, 'A'));
  await x.pass(); await flat(); assert.deepEqual([a, b, c].map((e) => [e.state, e.note]), [['waiting', 'no 1'], ['gone', 'no 2'], ['failed', 'no 3']]);
  x.reply = async () => ({}); await x.r.retry(c); assert.equal(c.state, 'sent'); assert.equal(await x.r.retry(a), undefined);
});

test('what arrives goes to the end; the confirmations share a tab, but nobody joins the one in use', (t) => {
  const x = page(t, { open: [ask(1)] }), p = x.r.panel(CHAT), [first] = p.tabs;
  x.open.push(ask(2), confirm('a'), confirm('b'), confirm('c', 'aprovar')); x.read({ inUse: true });
  assert.deepEqual(p.tabs.map((y) => y.requests.map((e) => e.key)), [['responder-1-q1'], ['responder-2-q2'], ['conf-a', 'conf-b'], ['conf-c']]); assert.equal(p.shown, first); assert.equal(p.list, false);
  p.shown = p.tabs[2]; x.open.push(confirm('d')); x.read({ inUse: true }); assert.deepEqual(p.tabs.at(-1).requests.map((e) => e.key), ['conf-d']);
  // They left: the list opens, and what stopped asking on its own leaves.
  x.open = [ask(2), confirm('d')]; x.read(); assert.equal(p.list, true); assert.deepEqual(p.tabs.flatMap((y) => y.requests.map((e) => e.key)), ['responder-2-q2', 'conf-d']);
});

test('the same task asks again: another line, and the answered one stays until hidden', async (t) => {
  const again = { chave: 'retomar-1-', tipo: 'retomar', numero: 1, tarefa: {} }, x = page(t, { open: [again] }), [a] = x.r.entries(CHAT);
  x.reply = async () => { x.open = []; return {}; }; x.r.hold(a, answer(1, 'go')); await x.pass(); assert.deepEqual(x.states(), ['sent']);
  x.open = [again]; x.read(); assert.deepEqual(x.states(), ['sent', 'waiting']); x.r.hide(CHAT); assert.deepEqual(x.states(), ['waiting']);
});

test('the page closed: the answer goes at once and, not knowing how it ended, the next page sends it again', async (t) => {
  const kept = memory(), x = page(t, { kept, open: [ask(1), ask(2)], reply: async () => { throw new TypeError('cut'); } }), [a] = x.r.entries(CHAT);
  x.r.hold(a, answer(1, 'A')); x.r.flush({ closing: true }); await flat(); assert.equal(x.posts.length, 1);
  const y = page(t, { kept, first: false, open: [ask(1), ask(2)] }); y.r.resume(CHAT); await flat(); await flat(); assert.deepEqual(y.posts, [['answer', 1, 'A']]); assert.deepEqual(y.states(), ['sent', 'waiting']);
  const z = page(t, { kept, first: false, open: [ask(2)] }); z.r.resume(CHAT); await flat(); assert.deepEqual(z.posts, [], 'and nothing is left');
});

test('the page closed on a change: one that never left goes now; one that may have arrived is not repeated, it asks', async (t) => {
  const kept = memory(), x = page(t, { kept, open: [ask(1)] }), [a] = x.r.entries(CHAT);
  x.reply = async () => { x.open = []; return {}; }; x.r.hold(a, answer(1, 'A')); await x.pass(); x.r.hold(a, answer(1, 'B'));
  const y = page(t, { kept, first: false }); y.r.resume(CHAT); await flat(); assert.deepEqual(y.posts, [['message', 1, 'B']]);
  y.r.hold(y.entry('responder-1-q1'), answer(1, 'C')); y.reply = async () => { throw new TypeError('cut'); }; y.r.flush({ closing: true }); await flat();
  const z = page(t, { kept, first: false }); z.r.resume(CHAT); await flat(); assert.deepEqual(z.posts, []); const e = z.entry('responder-1-q1'); assert.deepEqual([e.state, e.note], ['failed', 'unsure']);
  await z.r.retry(e); assert.deepEqual(z.posts, [['message', 1, 'C']]);
});
