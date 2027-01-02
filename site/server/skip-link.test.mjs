// Every dashboard screen with the sidebar starts with a skip link: the first Tab shows it, and it moves the focus to <main>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import en from '../public/languages/en.mjs';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const trilho = await readFile(join(PUBLIC, 'rail.html'), 'utf8');
const telas = [];
for (const nome of await readdir(PUBLIC)) {
  if (!nome.endsWith('.html')) continue;
  const html = await readFile(join(PUBLIC, nome), 'utf8');
  // The server puts rail.html where the marker is, so the ids it defines count as in the page.
  if (html.includes('<!--trilho-->')) telas.push({ nome, html, pagina: html.replace('<!--trilho-->', () => trilho) });
}

test('the sidebar screens were found', () => {
  assert.ok(telas.length >= 20, `found ${telas.length} screens with the sidebar`);
});

for (const { nome, html, pagina } of telas) {
  test(`${nome} starts with a skip link to its main content`, () => {
    const corpo = html.match(/<body[^>]*>\s*(<a class="skip" href="#([\w-]+)">([^<]+)<\/a>)/);
    assert.ok(corpo, `${nome} has no skip link as the first child of <body>`);
    assert.ok(pagina.includes(`id="${corpo[2]}"`), `${nome}: the skip link points to #${corpo[2]}, which is not an id in the page`);
    const texto = corpo[3];
    assert.ok(en[texto], `${nome}: "${texto}" has no English text in site/public/languages/en.mjs`);
  });
}
