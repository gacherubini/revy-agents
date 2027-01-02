import test from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { unzip } from './unzip.mjs';

const any = () => true;
test('reads the wanted files of a ZIP, packed or not, with a comment at the end', async () => {
  const long = 'não é só isso 😀 '.repeat(5000);
  const zip = zipSync({ 'a/conversations.json': strToU8(long), 'plain.json': [strToU8('[1]'), { level: 0 }], 'photo.png': new Uint8Array(3000), 'empty.json': new Uint8Array() });
  const blob = new Blob([zip]);
  assert.deepEqual(await unzip(blob, (n) => n.endsWith('.json')), [{ name: 'a/conversations.json', text: long }, { name: 'plain.json', text: '[1]' }, { name: 'empty.json', text: '' }]);
  assert.deepEqual(await unzip(blob, () => false), []);
  const comment = zip.slice(); new DataView(comment.buffer).setUint16(comment.length - 2, 300, true);
  assert.equal((await unzip(new Blob([comment, 'x'.repeat(300)]), any)).length, 4);
});

test('what is no ZIP, or is cut, gives null or fails, never half a list', async () => {
  const zip = zipSync({ 'a.json': strToU8('{"a":1}'.repeat(100)) });
  assert.equal(await unzip(new Blob(['[]']), any), null);
  assert.equal(await unzip(new Blob([]), any), null);
  assert.equal(await unzip(new Blob([zip.slice(0, -30)]), any), null);
  assert.equal(await unzip(new Blob([zip.slice(40)]), any), null);
  const fill = (from, to) => { const broken = zip.slice(); broken.fill(255, from, to); return new Blob([broken]); };
  await assert.rejects(unzip(fill(37, 40), any)); // inside the packed data
  assert.equal(await unzip(fill(zip.length - 22 - 52, zip.length - 22 - 48), any), null); // the list of files
});
