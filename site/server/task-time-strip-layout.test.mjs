// The time strip of the task popup in a real browser, on the real panel with a fake task whose pieces come from a real event log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { findChrome } from '../../ops/files/files.mjs';
import { timeStrip } from '../../ops/pipeline/time-strip.mjs';
import { BACK, CARD, EVENTS, READY_AGAIN, at } from '../../ops/pipeline/time-strip.sample.mjs';
import { abrirQuadro, navegar, tarefa } from './fixtures/agents-board.mjs';

const CHROME = findChrome(), sem = { skip: !CHROME, timeout: 180_000 };
let nav; test.after(() => nav?.close());
const FOTOS = process.env.CHAT_TAREFAS_FOTOS, foto = async (p, nome) => { if (FOTOS) { await p.waitForTimeout(400); await p.screenshot({ path: join(FOTOS, `${nome}.png`) }); } };
const STEPS = ['grill', 'produto', 'design', 'dev', 'review', 'seguranca', 'qa', 'pr'];
const stages = (now) => STEPS.map((etapa, i) => ({ etapa, estado: !now || i < STEPS.indexOf(now) ? 'feita' : etapa === now ? 'agora' : 'falta' }));
const done = () => tarefa(32, 'pr-pronta', { titulo: 'Visual novo em todas as telas', etapa: 'pr', entregou: 'qa', pr: 'https://github.com/loja/loja-web/pull/1', esperandoVoce: true, acao: { tipo: 'pr' }, papeis: [{ id: 'qa' }], progresso: { pct: 100, corrigindo: false, frase: 'PR pronta' } });
const whole = () => ({ timeStrip: timeStrip(CARD, EVENTS, at('20:00:00')), etapas: stages(null) });
const running = (until) => ({ timeStrip: timeStrip({ ...CARD, estado: 'fazendo' }, EVENTS.filter((e) => Date.parse(e.quando) <= at('14:40:00')), at(until)), etapas: stages('dev') });
const live = () => tarefa(32, 'fazendo', { titulo: 'Visual novo em todas as telas', papeis: [{ id: 'dev' }], progresso: { pct: 40, corrigindo: false, frase: 'Escrevendo o código, parte 1 de 6' } });

async function open(t, { card = done(), detail = whole(), ...o } = {}) {
  const r = await abrirQuadro(t, nav ??= await navegar(CHROME), { cards: [card], detalhes: { 32: detail }, ...o });
  await r.p.evaluate(() => import('/task-popup.mjs').then((m) => m.abrirTarefa(32)));
  await r.p.locator('.ts-track').waitFor(); await r.p.waitForTimeout(450);
  return r;
}
const boxes = (p, selector) => p.locator(selector).evaluateAll((l) => l.map((x) => { const r = x.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }));
const box = async (p, selector) => (await boxes(p, selector))[0];
const crosses = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;
const said = (p) => p.locator('.ts-say > *').allTextContents();

async function measure(p, width, where) {
  const popup = await box(p, 'dialog.tarefa'), track = await box(p, '.ts-track'), pieces = await boxes(p, '.ts-track > span');
  assert.ok(track.h >= 34 && track.x >= popup.x && track.r <= popup.r, `${where}: track ${JSON.stringify(track)}`);
  assert.ok(pieces.every((b) => b.w >= 3.9), `${where}: narrow piece ${Math.min(...pieces.map((b) => b.w))}`);
  pieces.slice(1).forEach((b, i) => assert.ok(Math.abs(b.x - pieces[i].r - 3) < 0.6, `${where}: gap ${b.x - pieces[i].r} after ${i}`));
  assert.ok(Math.abs(pieces.at(-1).r - track.r) < 1 && Math.abs(pieces[0].x - track.x) < 1, `${where}: the pieces fill the track`);
  const who = await box(p, '.ts-who'), say = await boxes(p, '.ts-say > *'), sum = await box(p, '.ts-sum'), replay = await boxes(p, '.ts-replay:not([hidden])');
  const alone = await p.locator('.ts-who > *').count() === 0; // a gray piece has no character: the text takes its place
  for (const line of say) {
    assert.ok(line.x >= popup.x && line.r <= popup.r, `${where}: text out ${JSON.stringify(line)}`);
    assert.ok(alone || !crosses(line, who), `${where}: text over the character`);
    for (const other of [track, sum, ...replay]) assert.ok(!crosses(line, other), `${where}: text over ${JSON.stringify(other)}`);
  }
  assert.ok(who.x >= popup.x && who.r <= popup.r, `${where}: character out`);
  for (const other of [sum, ...replay]) assert.ok(!crosses(who, other), `${where}: character over the total or the button`);
  if (replay.length) assert.ok(Math.abs(replay[0].r - track.r) < 1 && Math.abs(sum.x - track.x) < 1, `${where}: total left, button right`);
  const chips = await boxes(p, '.ts-roles li');
  chips.forEach((a, i) => chips.slice(i + 1).forEach((b) => assert.ok(!crosses(a, b), `${where}: roles overlap`)));
  assert.ok(chips.every((c) => c.x >= track.x - 0.5 && c.r <= track.r + 0.5), `${where}: role out`);
  assert.ok(await p.evaluate(() => ['.ta-meio', '.ta-aba', '.ts'].every((s) => { const e = document.querySelector(s); return e.scrollWidth <= e.clientWidth + 1; })), `${where}: sideways scroll`);
  if (width > 760) assert.equal(new Set(chips.map((c) => Math.round(c.y))).size, 1, `${where}: roles in one row`);
}

test('the strip fits from 360 to 1440, in both themes, and the tab keeps its room', sem, async (t) => {
  for (const [width, height, theme] of [[1440, 900, 'dark'], [1440, 900, 'light'], [1280, 800, 'dark'], [760, 900, 'light'], [390, 844, 'dark'], [390, 844, 'light'], [360, 780, 'dark']]) {
    const { p, estado } = await open(t, { largura: width, altura: height, tema: theme }), where = `${width}x${height} ${theme}`;
    assert.equal(await p.locator('.ts-sum').innerText(), '2 h 20 min');
    assert.equal(await p.locator('.ta-trilha').count(), 0, 'the strip replaces the old row');
    assert.deepEqual((await p.locator('.ts-roles li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')), ['PM 4 min', 'Designer 12 min', 'Você 43 min', 'Dev 1 h 2 min', 'Reviewer 4 min', 'QA 16 min']);
    // Starts on the longest wait for the owner.
    assert.deepEqual(await said(p), ['43 min', 'O plano esperou o seu sim']);
    await measure(p, width, where);
    if (height === 900 && width === 1440) { const room = (await box(p, '.ta-pe')).y - (await box(p, '.ta-abas')).b; assert.ok(room >= 240, `room for the tab ${room}`); }
    await foto(p, `faixa-${width}-${theme}-voce`);
    // Both ends of the strip: the character and the text stay inside.
    for (const key of ['Home', 'End']) { await p.locator('.ts-track').press(key); await p.waitForTimeout(450); await measure(p, width, `${where} ${key}`); }
    await p.locator('.ts-track').press('Home'); for (let i = 0; i < 7; i++) await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(450); await measure(p, width, `${where} part 4`);
    assert.deepEqual(await said(p), ['Dev, 9 min', 'Parte 4 de 6', '6 min escrevendo, 3 min testando']);
    await foto(p, `faixa-${width}-${theme}-dev`);
    assert.deepEqual(estado.erros, []);
  }
});

test('choosing by pointer and keys, playing it again, and stopping it with a touch', sem, async (t) => {
  const { p, estado } = await open(t, { largura: 1440, altura: 900, movimento: 'no-preference' });
  const track = p.locator('.ts-track'), now = async () => Number(await track.getAttribute('aria-valuenow'));
  assert.equal(await track.getAttribute('role'), 'slider'); assert.equal(await track.getAttribute('aria-valuemax'), '17');
  const qa = await box(p, '.ts-track > span:nth-child(14)');
  await p.mouse.move(qa.x + qa.w / 2, qa.y + qa.h / 2);
  assert.equal(await now(), 14); assert.equal((await said(p))[0], 'QA, 14 min');
  assert.equal(await p.locator('.ts-who img').getAttribute('src'), '/characters/vendas.png');
  await track.focus(); await p.keyboard.press('ArrowLeft'); assert.equal(await now(), 13); assert.equal(await track.getAttribute('aria-valuetext'), 'Reviewer, 1 min, Aprovou');
  await p.getByRole('button', { name: 'Passar de novo' }).click();
  assert.equal(await now(), 1); assert.equal(await p.locator('.ts-track > .ahead').count(), 16);
  await p.waitForTimeout(1500); assert.ok([3, 4].includes(await now()), `about 600 ms a piece: ${await now()}`);
  const you = await box(p, '.ts-track > span:nth-child(4)'); await p.mouse.click(you.x + 10, you.y + 10);
  await p.waitForTimeout(900); assert.equal(await now(), 4, 'a touch stops it'); assert.equal(await p.locator('.ts-track > .ahead').count(), 0);
  assert.equal(await p.locator('.ts-who i').innerText(), 'Você');
  assert.equal(await p.locator('.ts-who.hop').count(), 1);
  assert.deepEqual(estado.erros, []);
  const calm = await open(t, { largura: 1440, altura: 900 });
  await calm.p.locator('.ts-track').press('ArrowRight'); assert.equal(await calm.p.locator('.ts-who.hop').count(), 0, 'reduced motion: no hop');
});

test('the replay pauses, goes on from the same piece and changes speed, on a computer and on a phone', sem, async (t) => {
  for (const [width, height, idioma] of [[1440, 900, 'en'], [360, 780, 'pt']]) {
    const { p, estado } = await open(t, { largura: width, altura: height, idioma }), where = `${width} ${idioma}`, en = idioma === 'en';
    const track = p.locator('.ts-track'), now = async () => Number(await track.getAttribute('aria-valuenow')), ahead = () => p.locator('.ts-track > .ahead').count();
    const replay = p.locator('.ts-replay'), pace = p.locator('.ts-pace'), on = (n) => p.waitForFunction((x) => Number(document.querySelector('.ts-track').getAttribute('aria-valuenow')) >= x, n);
    const fits = async (state) => {
      await measure(p, width, `${where} ${state}`);
      const [a, b, sum, track] = await Promise.all(['.ts-pace', '.ts-replay', '.ts-sum', '.ts-track'].map((s) => box(p, s)));
      assert.ok(a.x >= sum.r + 8 && b.x >= a.r + 4 && b.r <= track.r + 0.5 && a.h >= 38, `${where} ${state}: ${JSON.stringify([sum, a, b])}`);
    };
    assert.equal(await pace.isVisible(), width > 760, `${where}: speed before it plays`);
    await replay.click();
    assert.equal(await replay.innerText(), en ? 'Pause' : 'Pausar'); await fits('playing');
    await on(3); await replay.click();
    const held = await now(), left = await ahead();
    assert.ok(held >= 3 && left === 17 - held, `${where}: what has not played stays dim: ${held} ${left}`);
    assert.equal(await replay.innerText(), en ? 'Continue' : 'Continuar'); await fits('paused'); await foto(p, `faixa-pausa-${width}-${idioma}`);
    // Longer than a piece, with the pointer crossing the strip.
    const first = await box(p, '.ts-track > span:nth-child(14)'); await p.mouse.move(first.x + first.w / 2, first.y + first.h / 2);
    await p.waitForTimeout(800); assert.equal(await now(), held, `${where}: it stays on the piece`);
    await pace.click(); assert.equal(await pace.innerText(), '2×'); await p.waitForTimeout(700); assert.equal(await now(), held, `${where}: the speed does not start it`);
    await pace.click(); assert.equal(await pace.innerText(), en ? '0.5×' : '0,5×'); assert.equal(await pace.getAttribute('aria-label'), en ? 'Speed: 0.5×' : 'Velocidade: 0,5×'); await fits('slow');
    await replay.click(); assert.equal(await now(), held, `${where}: it goes on from the same piece`);
    await on(held + 1); assert.equal(await now(), held + 1);
    await pace.click(); await pace.click(); assert.equal(await pace.innerText(), '2×'); await on(17);
    await p.waitForFunction(() => !document.querySelector('.ts-play.on')); assert.equal(await ahead(), 0);
    assert.equal(await replay.innerText(), en ? 'Play it again' : 'Passar de novo');
    // A key on the strip ends a paused replay too, and the next one begins at the first piece.
    await replay.click(); await on(2); await replay.click(); await track.press('End');
    assert.equal(await ahead(), 0); assert.equal(await replay.innerText(), en ? 'Play it again' : 'Passar de novo');
    await replay.click(); assert.equal(await now(), 1); assert.equal(await pace.innerText(), '2×', `${where}: the speed stays`);
    assert.deepEqual(estado.erros, []);
  }
});

test('the speeds last as they say', sem, async (t) => {
  const { p } = await open(t, { largura: 1440, altura: 900 });
  await p.evaluate(() => {
    // A re-read of the task writes the same piece again: only a new one counts.
    const track = document.querySelector('.ts-track'); let last = '';
    new MutationObserver(() => { const now = track.getAttribute('aria-valuenow'); if (now !== last) { last = now; window.steps.push(performance.now()); } }).observe(track, { attributeFilter: ['aria-valuenow'] });
  });
  const pace = p.locator('.ts-pace'), replay = p.locator('.ts-replay');
  const each = async () => { await p.evaluate(() => { window.steps = []; }); await replay.click(); await p.waitForFunction(() => window.steps.length > 5); const s = await p.evaluate(() => window.steps.slice(1, 6)); await p.locator('.ts-track').press('End'); return (s.at(-1) - s[0]) / 4; };
  const one = await each(); await pace.click(); const two = await each(); await pace.click(); const half = await each();
  assert.ok(one > 540 && one < 900, `1x: ${one}`); assert.ok(two > 260 && two < 500, `2x: ${two}`); assert.ok(half > 1100 && half < 1700, `0.5x: ${half}`);
});

test('while the task runs the last piece grows on each re-read and the choice and the focus stay', sem, async (t) => {
  const { p, estado } = await open(t, { card: live(), detail: running('14:40:00'), largura: 1440, altura: 900 });
  assert.equal(await p.locator('.ts-replay').isVisible(), false);
  assert.deepEqual(await said(p), ['Dev, 7 min', 'Escrevendo o código, parte 1 de 6', '5 min escrevendo, 2 min testando']);
  assert.deepEqual((await p.locator('.ts-roles li.todo b').allTextContents()), ['Reviewer', 'QA']); assert.equal(await p.locator('.ts-roles li.todo small').count(), 0);
  assert.deepEqual(await p.locator('.ts-roles li.now b').allTextContents(), ['Dev']);
  const reread = async (detail, sum) => { estado.detalhes[32] = detail; await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForFunction((x) => document.querySelector('.ts-sum').textContent === x, sum); };
  const track = p.locator('.ts-track'), last = () => box(p, '.ts-track > span:last-child'), before = (await last()).w;
  await track.evaluate((e) => { e.dataset.same = '1'; });
  await reread(running('14:50:00'), '1 h 15 min');
  assert.ok((await last()).w > before); assert.equal((await said(p))[0], 'Dev, 17 min', 'the default follows the last piece');
  await track.focus(); await p.keyboard.press('Home'); assert.equal((await said(p))[0], 'PM, 1 min');
  await reread(running('15:00:00'), '1 h 25 min');
  assert.equal((await said(p))[0], 'PM, 1 min'); assert.equal(await track.getAttribute('data-same'), '1');
  assert.ok(await p.evaluate(() => document.activeElement?.classList.contains('ts-track')), 'focus stays');
  await foto(p, 'faixa-andando-1440');
  assert.deepEqual(estado.erros, []);
});

test('with too little to draw the old row stays; English; the chat opens the same popup', sem, async (t) => {
  const old = await abrirQuadro(t, nav ??= await navegar(CHROME), { cards: [done()], detalhes: { 32: { timeStrip: null } } });
  await old.p.evaluate(() => import('/task-popup.mjs').then((m) => m.abrirTarefa(32))); await old.p.locator('.ta-trilha').waitFor();
  assert.equal(await old.p.locator('.ts').count(), 0);
  const en = await open(t, { idioma: 'en', largura: 390, altura: 844 });
  assert.deepEqual(await said(en.p), ['43 min', 'The plan waited for your yes']); assert.equal(await en.p.locator('.ts-replay').innerText(), 'Play it again');
  await measure(en.p, 390, 'english 390'); await foto(en.p, 'faixa-390-english');
  const chat = await open(t, { caminho: '/conversa?agente=dev', esperar: false, largura: 1440, altura: 900 });
  assert.equal(await chat.p.locator('.ts-sum').innerText(), '2 h 20 min'); await measure(chat.p, 1440, 'chat');
  assert.deepEqual(en.estado.erros, []);
});

test('the owner has their photo in the strip; the plan gets the whole popup, scrolling or larger', sem, async (t) => {
  const { p, estado } = await open(t, { largura: 1440, altura: 900 });
  assert.equal(await p.locator('.ts-me').count(), 0, 'without a photo, the amber circle');
  // As the sidebar draws it for a person with a photo.
  await p.evaluate(() => { for (const a of document.querySelectorAll('.eu-av')) { const i = document.createElement('img'); i.src = '/characters/revy-face.png'; a.replaceChildren(i); } document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForFunction(() => document.querySelectorAll('.ts-me').length === 2);
  assert.deepEqual(await p.locator('.ts-me').evaluateAll((l) => l.map((i) => [i.getAttribute('src'), i.closest('.ts-who,.ts-you') !== null])), [['/characters/revy-face.png', true], ['/characters/revy-face.png', true]]);
  await measure(p, 1440, 'photo'); await foto(p, 'faixa-foto');
  await p.evaluate(() => { document.querySelector('.ta-aba').style.minHeight = '1500px'; });
  const popup = () => box(p, 'dialog.tarefa'), room = async () => { const tabs = await box(p, '.ta-abas'), foot = await box(p, '.ta-pe'); return { top: tabs.y - (await box(p, '.ta-meio')).y, h: foot.y - tabs.b }; };
  const before = await room(), small = await popup();
  await p.locator('.ta-meio').evaluate((e) => { e.scrollTop = 900; });
  const after = await room();
  assert.ok(Math.abs(after.top) < 2 && after.h > before.h + 180, `tabs stick and the tab grows: ${JSON.stringify([before, after])}`);
  await p.getByRole('tab', { name: /Revisão/ }).click(); assert.ok(Math.abs((await room()).top) < 2, 'the other tab begins under the tabs');
  await p.locator('.ta-meio').evaluate((e) => { e.scrollTop = 0; });
  await p.getByRole('button', { name: 'Ver maior' }).click(); await p.getByRole('tab', { name: /Plano/ }).click();
  const big = await popup(), wide = await room();
  assert.ok(big.w > small.w + 200 && big.h > small.h + 80 && wide.h > after.h + 80 && Math.abs(wide.top) < 2, `larger: ${JSON.stringify([small, big, wide])}`);
  assert.equal(await p.evaluate(() => document.activeElement?.closest('dialog.tarefa') !== null), true); await foto(p, 'faixa-grande');
  await p.getByRole('button', { name: 'Ver menor' }).click(); assert.deepEqual(await popup(), small);
  assert.deepEqual(estado.erros, []);
  // A short plan goes to the top too, instead of leaving half of the strip above it.
  await p.evaluate(() => { document.querySelector('.ta-aba').style.minHeight = ''; });
  await p.getByRole('button', { name: 'Ver maior' }).click(); assert.ok(Math.abs((await room()).top) < 2, `short plan: ${JSON.stringify(await room())}`);
  const phone = await open(t, { largura: 390, altura: 844 });
  assert.equal(await phone.p.locator('.ta-maior').isVisible(), false); assert.deepEqual(phone.estado.erros, []);
});

test('back from a ready PR: a short mark however long it waited, and playing it again only when it ends again', sem, async (t) => {
  // Three more days until it comes back.
  const DAYS = 3 * 86_400_000, later = (list) => list.map((e) => ({ ...e, quando: new Date(Date.parse(e.quando) + DAYS).toISOString() }));
  const again = { timeStrip: timeStrip({ ...CARD, estado: 'fazendo' }, [...EVENTS, ...later(BACK)], at('16:54:41') + DAYS), etapas: stages('review') };
  const ready = { timeStrip: timeStrip(CARD, [...EVENTS, ...later([...BACK, ...READY_AGAIN])], at('20:00:00') + DAYS), etapas: stages(null) };
  for (const [width, height, idioma, theme] of [[1440, 900, 'pt', 'dark'], [360, 780, 'en', 'light']]) {
    const where = `${width} ${idioma}`, first = await open(t, { card: live(), detail: again, largura: width, altura: height, idioma, tema: theme });
    assert.equal(await first.p.locator('.ts-sum').innerText(), '2 h 59 min'); assert.equal(await first.p.locator('.ts-replay').isVisible(), false, `${where}: still running`);
    assert.match((await said(first.p))[0], /^Reviewer, 7 min$/);
    const { p, estado } = await open(t, { detail: ready, largura: width, altura: height, idioma, tema: theme });
    assert.equal(await p.locator('.ts-sum').innerText(), '3 h 9 min'); assert.equal(await p.locator('.ts-replay').isVisible(), true, `${where}: it ended again`);
    const mark = await box(p, '.ts-track > .ts-ready');
    assert.ok(mark.w >= 4 && mark.w <= 16, `${where}: mark ${mark.w}`);
    await p.mouse.click(mark.x + mark.w / 2, mark.y + mark.h / 2); await p.waitForTimeout(450);
    assert.deepEqual(await said(p), ['72 h 21 min', idioma === 'en' ? 'The PR was ready, waiting' : 'A PR ficou pronta, esperando']);
    await measure(p, width, where); await foto(p, `faixa-volta-${width}-${idioma}`);
    assert.deepEqual([...first.estado.erros, ...estado.erros], []);
  }
});
