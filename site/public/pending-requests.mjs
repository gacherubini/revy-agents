// What waits for the owner in the Developer chat (chat-tasks.mjs draws it): each request with its own state, and the sends. No DOM here.
//
//   waiting -> held -> sending -> sent
//                        `-> failed (try again) or, refused with 409, waiting again with the reason
//   waiting, held or failed -> gone: answered elsewhere, expired, or the task moved on
//
// A send is held for HOLD_MS, in which the owner changes or undoes it, and requests never wait for one another. A question already answered
// takes another choice as a message to the task (`send.after`). What is held or on its way is also in localStorage, one tab owning it (`stored`,
// send-queue.mjs): leaving the page sends it at once, and the next opening finishes what the closed page did not see end.
export const HOLD_MS = 5000;
const REPLACEABLE = ['waiting', 'held', 'failed'], CLOSED = ['sent', 'gone'];
// These keys never ask twice. The others name the task ("pr-5-"), which may ask again later: that is another request.
const ASKS_ONCE = /^(conf|responder)-/;
export const isPending = (e) => e.state === 'waiting' || e.state === 'failed';
export const isClosed = (e) => CLOSED.includes(e.state);

/**
 * `send(url, body)` posts, surviving the page. `reread(conversation)` reads it again. `changed(entry)` repaints. `whyGone(entry, reason)` says how a
 * request that left on its own ended: { text, note, sent, quiet }. `rebuild(key)`: { item, sent } of a question already answered. `unsure`: the note
 * of a message that may or may not have arrived.
 *
 * An entry is { id, key, conversation, item, state, send, sent, next, note, text, fresh, since }. A send is { url, body, label, done, final, after }.
 */
export function createPendingRequests({ send, reread, stored, changed, whyGone, rebuild, unsure }) {
  const panels = new Map();
  let seq = 0, leaving = false;
  const panel = (id) => { if (!panels.has(id)) panels.set(id, { tabs: [], shown: null, list: false }); return panels.get(id); };
  const entries = (id) => panel(id).tabs.flatMap((t) => t.requests);
  const find = (id, key) => entries(id).findLast((e) => e.key === key);

  function forget(e) { if (e.slot) stored.tirar(e.conversation, e.slot); e.slot = null; }
  function store(e, what, tried = false) {
    forget(e); e.slot = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    stored.por(e.conversation, { id: e.slot, texto: JSON.stringify({ key: e.key, what, tried, change: Boolean(e.sent || e.next) }) });
  }

  function hold(e, what) {
    e.note = '';
    if (e.state === 'sending') { e.next = what; store(e, what); return changed(e); }
    clearTimeout(e.timer);
    Object.assign(e, { state: 'held', send: what, since: Date.now() }); store(e, what);
    e.timer = setTimeout(() => go(e), HOLD_MS); changed(e);
  }
  /** Gives up what is held, or the change waiting for the first send to end. Returns it. */
  function undo(e) {
    const what = e.next ?? e.send;
    if (e.next) e.next = null;
    else if (e.state === 'held') { clearTimeout(e.timer); e.send = e.sent; e.state = e.sent ? 'sent' : 'waiting'; } else return null;
    forget(e); changed(e); return what;
  }
  async function go(e) {
    clearTimeout(e.timer);
    const what = e.send, change = Boolean(e.sent), { url, body } = change ? what.after : what;
    e.state = 'sending'; e.open = undefined; e.note = ''; store(e, what, true); const { slot } = e; changed(e);
    let error = null, answer;
    try { answer = await send(url, body); } catch (x) { error = x; }
    // The page is going away: whoever opens it next finds out how this ended.
    if (error && leaving) return;
    if (e.slot === slot) forget(e);
    if (!error) Object.assign(e, { state: 'sent', sent: what, text: answer?.texto ?? '', conflict: answer?.conflict === true });
    else if (error.status !== 409) Object.assign(e, { state: 'failed', note: error.message });
    else {
      // Refused because something changed: the reread says what, and repeating the same send would not help.
      await reread(e.conversation);
      if (change) Object.assign(e, { state: 'sent', send: e.sent, note: error.message });
      else if (e.open === false) { if (e.resumed) Object.assign(e, { state: 'sent', sent: what }); else leave(e, error.message); }
      else Object.assign(e, { state: 'waiting', refused: what, send: null, note: error.message });
    }
    if (e.next) { const { next } = e; e.next = null; hold(e, next); } else changed(e);
    if (error?.status !== 409) await reread(e.conversation);
  }
  const retry = (e) => { if (e.state === 'failed') return go(e); };

  function leave(e, reason) {
    clearTimeout(e.timer); forget(e);
    const { sent, ...why } = whyGone(e, reason);
    Object.assign(e, sent ? { state: 'sent', sent: e.send, note: '' } : { state: 'gone', note: '', ...why });
  }

  const tidy = (p) => {
    p.tabs = p.tabs.filter((t) => t.requests.length);
    if (!p.tabs.includes(p.shown)) p.shown = p.tabs.find((t) => t.requests.some(isPending)) ?? p.tabs[0] ?? null;
  };
  const drop = (p, which) => { for (const t of p.tabs) t.requests = t.requests.filter((e) => !which(e)); tidy(p); };

  /**
   * A new read: `open` is what to show, and `asking` also has what a confirmation of the same task hides. What is on screen stays where it is; what is
   * new goes to the end. `inUse`: the owner is at the panel, so nothing they see is replaced, joined or turned into a list. Returns the new entries.
   */
  function receive(id, { open, asking }, { inUse = false } = {}) {
    const p = panel(id), empty = !p.tabs.length, now = new Map([...asking, ...open].map((x) => [x.chave, x]));
    for (const e of entries(id)) {
      const item = now.get(e.key);
      if (e.state === 'sending') e.open = Boolean(item);
      else if (item && e.state === 'gone') Object.assign(e, { state: 'waiting', item, note: '' });
      else if (item && REPLACEABLE.includes(e.state) && !e.sent) e.item = item;
      else if (!item && REPLACEABLE.includes(e.state) && !e.sent) { leave(e); changed(e); }
    }
    if (!inUse) drop(p, (e) => e.state === 'gone' && e.quiet);
    const added = open.filter((x) => { const e = find(id, x.chave); return !e || (e.state === 'sent' && !ASKS_ONCE.test(e.key)); }).map((item) => {
      const e = { id: ++seq, key: item.chave, conversation: id, item, state: 'waiting', send: null, sent: null, next: null, note: '', text: '', fresh: !empty };
      // The confirmations are one tab, except the plan's, which has its own reading.
      const group = item.tipo === 'confirmar' && item.confirmacao.tipo !== 'aprovar';
      let tab = group && p.tabs.findLast((t) => t.group && t.requests.some(isPending) && !(inUse && t === p.shown));
      if (!tab) p.tabs.push(tab = { id: ++seq, group, requests: [], ticked: new Set() });
      tab.requests.push(e); return e;
    });
    tidy(p);
    // A confirmation answers what the owner just asked in the chat: it comes to the front, unless they are at something else here.
    const asked = !empty && !inUse && added.find((e) => e.item.tipo === 'confirmar');
    if (asked) p.shown = p.tabs.find((t) => t.requests.includes(asked));
    if (!inUse || empty) p.list = p.tabs.length > 1;
    return added;
  }

  /** What a page that closed left on the way. The server takes an answer or a confirmation once, so sending again is safe; a message is not. */
  function resume(id) {
    const known = new Set(entries(id).map((e) => e.slot));
    for (const kept of stored.itens(id)) {
      if (kept.aba !== stored.aba || known.has(kept.id)) continue;
      let left; try { left = JSON.parse(kept.texto); } catch { left = null; }
      let e = left && find(id, left.key);
      if (left?.change && !e?.sent) {
        const back = rebuild(left.key);
        if (back) { e = { id: ++seq, key: left.key, conversation: id, state: 'sent', send: back.sent, next: null, note: '', text: '', fresh: false, ...back }; panel(id).tabs.push({ id: ++seq, group: false, requests: [e], ticked: new Set() }); tidy(panel(id)); panel(id).list = panel(id).tabs.length > 1; }
      }
      stored.tirar(id, kept.id);
      if (!e || (left.change ? !e.sent : e.state !== 'waiting')) continue;
      e.send = left.what; e.resumed = true;
      if (left.change && left.tried) { Object.assign(e, { state: 'failed', note: unsure }); changed(e); } else go(e);
    }
  }

  return {
    panel, entries, hold, undo, retry, receive, resume,
    hide(id) { const p = panel(id); drop(p, isClosed); p.list = p.tabs.length > 1; },
    /** The page left or was hidden: what is held goes now. */
    flush({ closing = false } = {}) { leaving = closing; for (const id of panels.keys()) for (const e of entries(id)) if (e.state === 'held') go(e); },
    returned() { leaving = false; },
    sending: () => [...panels.keys()].some((id) => entries(id).some((e) => e.state === 'sending')),
  };
}
