import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts, MAX_DRAFTS } from './drafts.mjs';

/** Like localStorage: the keys are its own properties, which is how the module lists them. */
class FakeStorage {
  getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }
  setItem(k, v) { this[k] = String(v); }
  removeItem(k) { delete this[k]; }
}

test('draft: one per person and chat; null erases only that one', () => {
  const d = createDrafts({ storage: new FakeStorage() });
  d.write('ana', 'a', { text: 'one', skill: 'notes', files: [{ salvo: 'recebido-2026-12-28-x.pdf', formato: 'pdf', bytes: 9 }] });
  d.write('ana', 'b', { text: 'two', skill: null, files: [] });
  assert.deepEqual(d.read('ana', 'a'), { text: 'one', skill: 'notes', files: [{ salvo: 'recebido-2026-12-28-x.pdf', formato: 'pdf', bytes: 9 }] });
  assert.equal(d.read('bia', 'a'), null);
  assert.equal(d.read(undefined, 'a'), null);
  d.write('ana', 'a', null);
  assert.equal(d.read('ana', 'a'), null); assert.equal(d.read('ana', 'b').text, 'two');
});

test('draft: without a person nothing is stored, and a crooked entry is ignored', () => {
  const storage = new FakeStorage(), d = createDrafts({ storage });
  d.write(undefined, 'a', { text: 'x', skill: null, files: [] });
  assert.deepEqual(Object.keys(storage), []);
  for (const bad of ['{', 'null', '3', '{"text":5}']) { storage.setItem('vb:draft:ana:a', bad); assert.equal(d.read('ana', 'a'), null, bad); }
  storage.setItem('vb:draft:ana:a', '{"text":"x","skill":7,"files":[{"salvo":"../etc"},null]}');
  assert.deepEqual(d.read('ana', 'a'), { text: 'x', skill: null, files: [] });
});

test('draft: past the limit the oldest of that person go, never someone else\'s', () => {
  let t = 0; const storage = new FakeStorage(), d = createDrafts({ storage, now: () => ++t }), one = { text: 'x', skill: null, files: [] };
  d.write('ana-maria', 'old', one);
  for (let i = 0; i <= MAX_DRAFTS; i++) d.write('ana', `c${i}`, one);
  assert.equal(d.read('ana', 'c0'), null); assert.ok(d.read('ana', 'c1')); assert.ok(d.read('ana-maria', 'old'));
});

test('draft: storage full or blocked does not throw', () => {
  const no = () => { throw new Error('QuotaExceededError'); }, d = createDrafts({ storage: { getItem: no, setItem: no, removeItem: no } });
  d.write('ana', 'a', { text: 'x', skill: null, files: [] }); d.write('ana', 'a', null);
  assert.equal(d.read('ana', 'a'), null);
});
