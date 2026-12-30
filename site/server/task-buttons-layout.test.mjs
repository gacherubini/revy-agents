// Buttons that act on a task, in the browser, with a server that takes a while, as with a task on the person's computer: the tapped one spins and
// the others lock until the task is read again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { findChrome } from '../../ops/files/files.mjs';
import { abrirQuadro, navegar, tarefa } from './fixtures/agents-board.mjs';

const CHROME = findChrome(), options = { skip: !CHROME, timeout: 60_000 }, PHOTOS = process.env.TASK_BUTTONS_PHOTOS;
let browser; test.after(() => browser?.close());
const open = async (t, o) => abrirQuadro(t, browser ??= await navegar(CHROME), { largura: 1280, altura: 800, ...o });
const finding = (n) => ({ achado: `R${n}`, motivo: 'não reproduz', local: `a.js:${n}`, texto: `achado ${n}` });
const stopped = () => tarefa(20, 'travou', { titulo: 'Discorda', papeis: [{ id: 'dev' }], esperandoVoce: true, motivo: 'O Dev discorda', acao: { tipo: 'decidir' } });

async function openReview(t, o) {
  const r = await open(t, { cards: [stopped()], detalhes: { 20: { podeRetomar: false, discordancias: [finding(3), finding(9)] } }, ...o }), { p } = r;
  await p.locator('.qa-tc[data-n="20"] .qa-bt').click(); await p.locator('.ta-decide').nth(1).waitFor();
  return { ...r, tab: p.locator('.ta-aba'), leave: (n) => p.locator(`[data-k="descartar:R${n}"]`) };
}

for (const [idioma, largura, altura] of [['pt', 1280, 800], ['en', 390, 844]]) test(`Review: the tapped decision spins and all lock until the task is read again (${largura}, ${idioma})`, options, async (t) => {
  const { p, estado, tab, leave } = await openReview(t, { idioma, largura, altura });
  estado.espera = 700;
  await leave(3).click();
  await p.locator('[data-k="descartar:R3"][aria-busy=true] .anel').waitFor();
  assert.equal(await tab.locator('.ta-decide button:not(:disabled)').count(), 0, 'the other finding locks too');
  assert.equal(await p.locator('dialog.tarefa [aria-busy=true] .anel').count(), 1, 'only the tapped one spins');
  const opacity = (n) => leave(n).evaluate((b) => Number(getComputedStyle(b).opacity)); assert.ok(await opacity(3) > await opacity(9), 'the tapped one stands out');
  if (PHOTOS) await p.screenshot({ path: join(PHOTOS, `review-${largura}.png`) });
  // Answered, but not read again yet: with the old findings on screen, a second tap would be for something already decided.
  while (!estado.posts.length) await p.waitForTimeout(20);
  await p.waitForTimeout(300); assert.equal(await tab.locator('.ta-decide button:not(:disabled)').count(), 0);
  estado.detalhes[20].discordancias = [finding(9)];
  await p.waitForFunction(() => document.querySelectorAll('.ta-decide').length === 1 && !document.querySelector('.ta-decide button:disabled'));
  assert.equal(await p.locator('dialog.tarefa [aria-busy=true]').count(), 0);
  estado.espera = 0; await leave(9).click();
  while (estado.posts.length < 2) await p.waitForTimeout(20);
  assert.deepEqual(estado.posts, [3, 9].map((n) => ['decidir', { numero: 20, achado: `R${n}`, decisao: 'descartar' }])); assert.deepEqual(estado.erros, []);
});

test('Review: a refusal gives the buttons back, keeps what was written and says why', options, async (t) => {
  const { p, estado, tab, leave } = await openReview(t);
  estado.recusar.decidir = { status: 409, erro: 'Este achado já foi decidido.' }; estado.espera = 150;
  await tab.locator('.ta-campo').first().fill('eu vi'); await leave(3).click();
  await p.locator('.ta-erro').waitFor(); assert.match(await p.locator('.ta-erro').innerText(), /já foi decidido/);
  await p.waitForFunction(() => !document.querySelector('.ta-decide button:disabled'));
  assert.equal(await tab.locator('.ta-campo').first().inputValue(), 'eu vi'); assert.equal(await p.locator('dialog.tarefa [aria-busy=true]').count(), 0);
  // The task goes on being read every few seconds after an action.
  const reads = estado.leituras.filter((x) => x === 'card').length;
  while (estado.leituras.filter((x) => x === 'card').length === reads) await p.waitForTimeout(100);
});

test('Board: the button on the card spins too, and a second tap sends nothing', options, async (t) => {
  const { p, estado } = await open(t, { cards: [tarefa(30, 'conferir', { titulo: 'No ar', esperandoVoce: true, pr: 'https://github.com/loja/loja-web/pull/9', acao: { tipo: 'conferir' } })] });
  const checked = p.locator('.qa-tc[data-n="30"] .qa-bt.cheio'); estado.espera = 700;
  await checked.dblclick(); await p.locator('.qa-tc[data-n="30"] .qa-bt[aria-busy=true] .anel').waitFor();
  if (PHOTOS) await p.screenshot({ path: join(PHOTOS, 'board.png') });
  await p.waitForFunction(() => !document.querySelector('.qa-tc[data-n="30"] .qa-bt:disabled'));
  assert.deepEqual(estado.posts, [['conferido', { numero: 30 }]]); assert.equal(await p.locator('.qa-tc [aria-busy=true]').count(), 0); assert.deepEqual(estado.erros, []);
});
