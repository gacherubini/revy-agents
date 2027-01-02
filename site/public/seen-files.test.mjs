import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TASKS, createSeenFiles } from './seen-files.mjs';

const memory = () => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); } }; };
const file = (nome, version = 'v1') => ({ nome, version });

test('a tick is for one task, one file and one version, and survives a reload', () => {
  const storage = memory(), seen = createSeenFiles({ storage: () => storage });
  for (const nome of ['src/a.js', '__proto__', 'constructor']) {
    assert.equal(seen.of(7)(file(nome)), false);
    seen.set(7, file(nome), true);
    const reloaded = createSeenFiles({ storage: () => storage });
    assert.equal(reloaded.of(7)(file(nome)), true);
    assert.equal(reloaded.of(7)(file(nome, 'v2')), false, 'changed again');
    assert.equal(reloaded.of(8)(file(nome)), false, 'another task');
    assert.equal(reloaded.of(7)({ nome }), false, 'no version, no tick');
  }
  seen.set(7, file('src/a.js'), false);
  assert.equal(seen.of(7)(file('src/a.js')), false); assert.equal(seen.of(7)(file('constructor')), true);
});

test('another tab counts, and only the last tasks stay', () => {
  let time = 0;
  const storage = memory(), open = () => createSeenFiles({ storage: () => storage, now: () => ++time }), one = open(), two = open();
  one.set(1, file('a'), true); two.set(1, file('b'), true);
  assert.deepEqual([one.of(1)(file('a')), one.of(1)(file('b'))], [true, true]);
  for (let n = 2; n <= MAX_TASKS + 1; n++) one.set(n, file('a'), true);
  assert.deepEqual([one.of(1)(file('a')), one.of(2)(file('a')), one.of(MAX_TASKS + 1)(file('a'))], [false, true, true]);
});

test('without storage, or with something else in it, the ticks hold in memory', () => {
  const broken = { getItem: () => '{"x"', setItem: () => { throw new Error('full'); } };
  for (const storage of [() => { throw new Error('blocked'); }, () => broken, () => ({ ...broken, getItem: () => '{"a":1}' }), () => ({ ...broken, getItem: () => '[1]' })]) {
    const seen = createSeenFiles({ storage });
    seen.set(1, file('a'), true);
    assert.equal(seen.of(1)(file('a')), true);
  }
});
