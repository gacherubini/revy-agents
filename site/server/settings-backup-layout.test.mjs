// The Backup tab of Settings in the browser, with the real server and invented data: who sees it, the option in use, the warnings, the
// forms with the password, and the key that doesn't stay behind. FOTOS=<folder> keeps screenshots, to lay beside the approved design.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { lerVariaveis } from '../../ops/common/env-file.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { emMemoria } from '../../ops/approval/autonomy-database.mjs';
import { recordRun } from '../../ops/operations/backup-result.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), opts = { skip: CHROME ? false : 'no Chrome on this machine' };
const PASSWORD = 'senha-da-ana-123', KEY = Buffer.alloc(32, 7).toString('base64');
const S3 = 'BACKUP_S3_ENDPOINT=https://s3.example\nBACKUP_S3_BUCKET=copies\nBACKUP_S3_CHAVE=MARK-ACCESS\nBACKUP_S3_SEGREDO=MARK-SECRET\n';
const HERE = { endpoint: 'https://s3.example', bucket: 'copies' };
const today = (h, m) => new Date().setHours(h, m, 0, 0), MB = 1048576;
let browser;
test.after(async () => { await browser?.close(); });

// `env`: what the .env says besides the key; {disk} becomes a folder that exists. `result`: the saved result. `copies`: files in the
// standard folder. `server`: neither a local installation nor Docker. `app`: what the desktop app says about this computer (null: an app from before; absent: the browser).
async function open(t, { env = '', result = null, copies = 0, docker = false, server = false, app, owner = true, noPassword = false, language = null, width = 1280, height = 800, theme = 'dark', hash = '#backup' } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'backup-screen-')), raiz = join(base, 'ws'), home = join(base, 'home'), disk = join(base, 'disk');
  for (const d of [join(raiz, 'config'), join(raiz, 'estado'), join(home, 'Revy-backups'), disk]) mkdirSync(d, { recursive: true });
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ local: !docker && !server, modulos: { pessoas: true }, ...(language && { idioma: language }) }));
  writeFileSync(join(raiz, '.env'), `BACKUP_CHAVE=${KEY}\n${env.replaceAll('{disk}', disk)}`);
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: { dono: true } }));
  definirSenha(raiz, 'ana', PASSWORD);
  if (result) writeFileSync(join(raiz, 'estado', 'backup-result.json'), JSON.stringify(result));
  for (let i = 0; i < copies; i++) writeFileSync(join(home, 'Revy-backups', `openclaw-2026-10-0${i + 1}.tgz.gbb`), Buffer.alloc(3 * MB));
  // The bucket: `s3.answer` takes the place of every answer. The copy ends when the test says so, with `end`.
  const s3 = { answer: null, name: '' }, running = [];
  const buscar = async (url, op) => {
    if (s3.answer) return s3.answer();
    const { pathname } = new URL(url);
    if (op.method === 'PUT') { s3.name = pathname.split('/').pop(); s3.size = String((await new Response(op.body).arrayBuffer()).byteLength); return new Response(''); }
    if (op.method === 'HEAD') return new Response(null, { headers: { 'content-length': s3.size } });
    return op.method === 'DELETE' ? new Response(null, { status: 204 }) : new Response(`<Key>${s3.name}</Key>`);
  };
  const s = criarServidor({ raiz, senha: 'x', autonomia: emMemoria(), env: docker ? { BRAIN_SUPERVISOR: 'docker' } : {}, casaClaude: home, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, backup: { buscar, run: () => new Promise((ok) => running.push(ok)) } });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entered = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: PASSWORD }) });
  const [name, value] = entered.headers.get('set-cookie').split(';')[0].split('=');
  browser ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  t.after(async () => { await ctx.close(); s.closeAllConnections(); await new Promise((r) => s.close(r)); rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  await ctx.addCookies([{ name, value, url }]);
  await ctx.addInitScript((tm) => { try { localStorage.setItem('revy-tema', tm); } catch { /* about:blank */ } }, theme);
  if (app !== undefined) await ctx.addInitScript((d) => {
    window.revyApp = { abrirComOComputador: async () => false };
    if (d) window.revyApp.esteComputador = { ler: async () => ({ local: d.local, onde: null, pasta: '/x', versao: '1', busca: false }), fazer: async () => true, ...(d.old ? {} : { escolherPasta: async () => d.picks ?? null }) };
  }, app);
  const p = await ctx.newPage(); p.problems = []; p.bodies = [];
  p.on('pageerror', (x) => p.problems.push(x.message));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && p.problems.push(m.text()));
  p.on('response', async (r) => { if (r.url().includes('/api/backup')) p.bodies.push([r.url(), await r.text().catch(() => '')]); });
  // The server drops the session of who isn't the owner (backup.test.mjs); this is the screen's own part.
  if (!owner) await p.route('**/api/ajustes', async (r) => r.fulfill({ json: { ...await (await r.fetch()).json(), dono: false } }));
  if (noPassword) await p.route('**/api/backup', async (r) => r.fulfill({ json: { ...await (await r.fetch()).json(), noPassword: true } }));
  await p.goto(`${url}/ajustes${hash}`);
  await p.locator('.aj-folha:not([aria-busy]) .aj-cartao').first().waitFor();
  const end = (news) => { recordRun(raiz, { at: Date.now(), ...news }); running.shift()(); };
  return Object.assign(p, { raiz, home, disk, s3, running, end, env: () => lerVariaveis(raiz), standard: join(home, 'Revy-backups') });
}
const overflow = (p) => p.evaluate(() => { const m = document.querySelector('.aj'); return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth); });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const text = async (p, id) => (await p.locator(id).innerText()).replace(/\s+/g, ' ').trim();
const inUse = (p) => p.locator('.bk-item:has(.bk-uso) .bk-radio').evaluateAll((l) => l.map((r) => [r.value, r.checked]));
const password = async (p, value = PASSWORD) => { await p.locator('#dlg-backup[open]').waitFor(); if (value) await p.fill('#bk-senha', value); await p.locator('#dlg-backup [type=submit]').click(); };
async function photo(p, name) {
  if (!process.env.FOTOS) return;
  await p.evaluate(() => document.fonts.ready);
  for (const [device, width, height] of [['desktop', 1280, 800], ['celular', 390, 844]]) {
    await p.setViewportSize({ width, height });
    await p.screenshot({ path: join(process.env.FOTOS, `${name}-${device}.png`) });
  }
}

test('only the owner has the tab; everyone else falls on General', opts, async (t) => {
  const ana = await open(t);
  assert.deepEqual(await ana.locator('#aj-abas a').allInnerTexts(), ['Geral', 'Notificações', 'Modelos', 'Agentes', 'Skills', 'Áudio', 'Backup', 'Atualizações']);
  assert.equal(await ana.locator('#aj-abas a[aria-current]').innerText(), 'Backup');
  const other = await open(t, { owner: false });
  assert.equal(await other.locator('#aj-abas a[href="#backup"]').count(), 0);
  assert.equal(await other.locator('.aj-folha').getAttribute('data-aba'), 'geral');
});

test('the option in use is marked, also when the .env was written by hand; in Docker there is no folder, and a line leads to the guide', opts, async (t) => {
  for (const [env, docker, expected] of [['', false, 'here'], [S3, false, 'cloud'], ['BACKUP_DESTINO={disk}\n', false, 'folder'], [S3 + 'BACKUP_DESTINO=/backups\n', true, 'cloud'], ['BACKUP_DESTINO=/backups\n', true, 'here']]) {
    const p = await open(t, { env, docker });
    assert.deepEqual(await inUse(p), [[expected, true]], `${expected} ${docker}`);
    assert.deepEqual(await p.locator('.bk-radio').evaluateAll((l) => l.map((r) => r.value)), docker ? ['cloud', 'here'] : ['cloud', 'folder', 'here']);
    assert.match(await text(p, '#bk-onde'), /Nuvem ?Recomendada/);
    assert.equal(await p.getByRole('link', { name: 'Ver como trocar' }).count(), docker ? 1 : 0);
    if (expected === 'folder') assert.ok((await text(p, '#bk-onde')).includes(p.disk));
    assert.doesNotMatch(await p.content() + JSON.stringify(p.bodies), /MARK-/);
    assert.deepEqual(p.problems, []);
  }
  const p = await open(t, { docker: true, env: 'BACKUP_DESTINO=/backups\n' });
  assert.match(await p.getByRole('link', { name: 'Ver como trocar' }).getAttribute('href'), /^https:\/\/github\.com\/.+\/blob\/main\/docs\/backup\.md#/);
});

test('"Escolher pasta" only in the app running on this computer; what it returns goes to the field, and giving up changes nothing', opts, async (t) => {
  for (const [name, app, has] of [['browser', undefined, 0], ['old app', null, 0], ['app without the function', { local: true, old: true }, 0], ['connected to a server', { local: false }, 0], ['this computer', { local: true, picks: '/Volumes/HD Externo/Revy' }, 1], ['gives up', { local: true }, 1]]) {
    const p = await open(t, { app });
    await p.locator('.bk-radio[value=folder]').check();
    assert.equal(await button(p, 'Escolher pasta').count(), has, name);
    assert.equal(await p.getByText('O caminho completo, no computador onde').count(), has ? 0 : 1, name);
    if (!has) continue;
    await p.fill('#bk-path', '/typed');
    await button(p, 'Escolher pasta').click();
    if (app.picks) { await p.waitForFunction((v) => document.querySelector('#bk-path').value === v, app.picks); await photo(p, 'pasta'); }
    else assert.equal(await p.inputValue('#bk-path'), '/typed');
    assert.deepEqual(await inUse(p), [['here', false]], 'opening the form changes nothing');
  }
});

const GOOD = { at: today(0, 1), bytes: 248 * MB }, OLD = { at: Date.now() - 3 * 86_400_000, bytes: 246 * MB };
const ran = (over) => ({ at: GOOD.at, ok: true, reason: null, cloud: 'off', cloudReason: null, ...over });
const ONLY = 'Seu backup existe só neste computador';
const STATES = {
  'so-aqui': [{ copies: 1, result: { lastRun: ran(), lastGood: GOOD } }, [ONLY, 'Se o disco quebrar'], [/Última cópia Hoje às 00:01 248,?0? MB Testar agora/, /Neste computador .+ Guardada$/]],
  'nada-enviado': [{ env: S3, copies: 1, result: { changedAt: GOOD.at + 1, lastRun: ran(), lastGood: GOOD } }, [ONLY, 'nenhuma cópia chegou lá ainda'], [/Bucket copies Nada enviado/]],
  'envio-falhou': [{ env: S3, copies: 1, result: { lastRun: ran({ cloud: 'failed', cloudReason: 'bad-keys' }), lastGood: GOOD, lastSent: { ...HERE, at: OLD.at } } }, [ONLY, 'O último envio para a nuvem falhou'], [/Guardada/, /não reconheceu as chaves.+Não chegou/]],
  interrompido: [{ env: S3, copies: 1, result: { running: { since: GOOD.at, step: 'sending', made: GOOD }, lastRun: ran({ at: OLD.at, cloud: 'sent' }), lastGood: OLD, lastSent: { ...HERE, at: OLD.at } } }, [ONLY, 'O último envio para a nuvem falhou'], [/Hoje às 00:01 248/, /O envio parou no meio.+Não chegou/]],
  'nuvem-de-volta': [{ env: S3, copies: 1, result: { changedAt: GOOD.at + 1, lastRun: ran(), lastGood: GOOD, lastSent: { ...HERE, at: OLD.at } } }, [ONLY, 'a última cópia ainda não chegou lá'], [/Bucket copies Não chegou/]],
  nuvem: [{ env: S3, copies: 1, result: { lastRun: ran({ cloud: 'sent' }), lastGood: GOOD, lastSent: { ...HERE, at: GOOD.at } } }, null, [/Hoje às 00:01/, /Guardada/, /Na nuvem Bucket copies Enviada/]],
  'pasta-em-uso': [{ env: 'BACKUP_DESTINO={disk}\n', result: { lastRun: ran(), lastGood: GOOD } }, null, [/Na pasta escolhida/]],
  'pasta-sumiu': [{ env: 'BACKUP_DESTINO=/gone/disk\n', result: { lastRun: ran({ ok: false, reason: 'folder-not-found', cloud: null }), lastGood: OLD } }, ['A cópia de hoje falhou', 'A pasta /gone/disk não está disponível'], [/Última cópia que deu certo \d+ de .+ 246,?0? MB/, /Não abre/]],
  antiga: [{ env: S3, copies: 2 }, null, [/Última cópia .+ 3,?0? MB/, /A próxima cópia diz se chegou\. Sem informação/]],
  vazio: [{}, ['Seu backup vai ficar só neste computador', 'Se o disco quebrar'], [/Nenhuma cópia ainda\. Teste agora para fazer a primeira\./]],
};
test('each state has its warning, the last copy that worked and only one "Testar agora"; nothing overflows on a computer or on a phone', opts, async (t) => {
  // Both sizes at once, in the same browser.
  for (const [name, [state, warns, copy]] of Object.entries(STATES)) await Promise.all([['desktop', 1280, 800], ['celular', 390, 844]].map(async ([device, width, height]) => {
    const p = await open(t, { ...state, width, height });
    const box = await text(p, '#bk-aviso'), last = await text(p, '#bk-copia');
    if (warns) for (const w of warns) assert.ok(box.includes(w), `${name}: ${box}`); else assert.equal(box, '', name);
    for (const c of copy) assert.match(last, c, name);
    if (name === 'pasta-em-uso') assert.match(await text(p, '#bk-onde'), /Só protege se a pasta for de outro disco ou sincronizada com a nuvem\./);
    assert.equal(await button(p, 'Testar agora').count(), 1, name);
    assert.ok(await overflow(p) <= 0, `${name} ${device}`);
    assert.deepEqual(await p.evaluate(() => ['400 1rem Manrope', '700 2rem Sora'].map((f) => document.fonts.check(f) && [...document.fonts].some((x) => x.status === 'loaded' && f.includes(x.family.replaceAll('"', ''))))), [true, true]);
    if (device === 'desktop') await photo(p, name);
    assert.deepEqual(p.problems, []);
  }));
});

test('turning the cloud on: what is missing shows before the password; a refusal goes under its field, keeps the form and the password; then it saves, copies and says so', opts, async (t) => {
  const p = await open(t, { copies: 1, result: { lastRun: ran(), lastGood: GOOD } });
  await button(p, 'Ligar a nuvem').first().click();
  assert.equal(await p.evaluate(() => document.activeElement.id), 'bk-endpoint');
  assert.equal(await p.getByRole('link', { name: 'Ver o passo a passo' }).count(), 1);
  const submit = p.locator('#bk-onde [type=submit]');
  for (const [field, value, says] of [['endpoint', 'http://s3.example', 'Preencha o endereço.'], ['endpoint', 'https://s3.example/', 'O endereço precisa começar com https://'], ['bucket', 'copies', 'Preencha o nome do bucket.'], ['accessKey', 'MARK-ACCESS', 'Preencha a chave de acesso.'], ['secretKey', 'MARK-SECRET', 'Preencha a chave secreta.']]) {
    await submit.click();
    assert.ok((await p.locator(`#bk-e-${field}`).innerText()).startsWith(says));
    assert.equal(await p.evaluate(() => document.activeElement.id), `bk-${field}`);
    await p.fill(`#bk-${field}`, value);
  }
  await photo(p, 'ligar');
  // Wrong password: the window says so, and the service isn't asked.
  await submit.click(); await password(p, 'errada-errada');
  await p.locator('#bk-senha-erro').getByText('A senha não confere.').waitFor();
  p.s3.answer = () => new Response('<Error><Code>InvalidAccessKeyId</Code></Error>', { status: 403 });
  await password(p);
  await p.locator('#bk-e-accessKey').getByText('O serviço não reconheceu essas chaves.').waitFor();
  assert.match(await text(p, '#bk-onde'), /Nada foi salvo\. O backup continua como estava\./);
  await p.waitForFunction(() => document.activeElement.id === 'bk-accessKey');
  assert.deepEqual(await p.locator('#bk-onde [aria-invalid]').evaluateAll((l) => l.map((i) => [i.id, i.value])), [['bk-accessKey', 'MARK-ACCESS'], ['bk-secretKey', 'MARK-SECRET']]);
  assert.deepEqual([await inUse(p), await p.locator('#dlg-backup[open]').count()], [[['here', false]], 0]);
  p.s3.answer = () => new Response('', { status: 503 });
  await submit.click();
  assert.equal(await p.inputValue('#bk-senha'), PASSWORD, 'the window comes back with it typed');
  await password(p, null);
  await p.getByText('O serviço recusou o teste (erro 503).').waitFor();
  p.s3.answer = null;
  await p.fill('#bk-endpoint', 'https://s3.example');
  await submit.click();
  assert.equal(await p.inputValue('#bk-senha'), '', 'other details are another change: the password is asked again');
  await password(p);
  await p.getByText('Nuvem ligada. A primeira cópia já começou.').waitFor();
  assert.deepEqual(await inUse(p), [['cloud', true]]);
  assert.match(await text(p, '#bk-copia'), /Fazendo uma cópia agora Começou às .+ Você pode sair desta tela\./);
  assert.match(await text(p, '#bk-aviso'), /nenhuma cópia chegou lá ainda/);
  assert.equal(p.env().BACKUP_S3_SEGREDO, 'MARK-SECRET');
  assert.doesNotMatch(await p.content() + JSON.stringify(p.bodies), /MARK-|senha-da-ana/);

  // The form open while the copy ends: what was typed and the focus stay.
  await button(p, 'Trocar os dados').click();
  assert.deepEqual([await p.inputValue('#bk-bucket'), await p.inputValue('#bk-accessKey'), await p.inputValue('#bk-secretKey')], ['copies', '', '']);
  await p.fill('#bk-region', 'half-typed');
  p.end({ bytes: 251 * MB, cloud: 'sent', sentTo: HERE });
  await p.getByText('Cópia pronta e enviada').waitFor();
  assert.deepEqual([await p.inputValue('#bk-region'), await p.evaluate(() => document.activeElement.id), await text(p, '#bk-aviso')], ['half-typed', 'bk-region', '']);
  assert.match(await text(p, '#bk-copia'), /251,?0? MB .+ Enviada/);
  await button(p, 'Cancelar').click();
  await button(p, 'Trocar os dados').click();
  assert.equal(await p.inputValue('#bk-region'), '');
  assert.deepEqual(p.problems, []);
});

test('a folder that can\'t be used says why; back to only this computer warns that the keys leave; "Testar agora" shows how it ended', opts, async (t) => {
  const p = await open(t, { env: S3, copies: 1, result: { lastRun: ran({ cloud: 'sent' }), lastGood: GOOD, lastSent: { ...HERE, at: GOOD.at } } });
  await p.locator('.bk-radio[value=folder]').check();
  await p.fill('#bk-path', 'half/path'); await p.locator('#bk-onde [type=submit]').click();
  await p.locator('#bk-e-path').getByText('Cole o caminho completo').waitFor();
  await p.fill('#bk-path', join(p.disk, 'none')); await p.locator('#bk-onde [type=submit]').click(); await password(p);
  await p.locator('#bk-e-path').getByText('Essa pasta não existe no computador onde o Revy Agents roda.').waitFor();
  // The dashboard left open after a refusal: the password typed for it confirms nothing else.
  await button(p, 'Ver a chave').click();
  assert.equal(await p.inputValue('#bk-senha'), '');
  await password(p, null); await p.locator('#bk-senha-erro').getByText('Digite a sua senha.').waitFor();
  assert.equal(await p.locator('.bk-a-chave').count(), 0);
  await p.locator('#dlg-backup').getByRole('button', { name: 'Cancelar' }).click();
  await p.locator('#bk-onde [type=submit]').click(); await password(p);
  await p.waitForFunction(() => document.activeElement.id === 'bk-path');
  await p.locator('.bk-radio[value=here]').check(); await p.locator('#bk-onde [type=submit]').click();
  assert.equal(await p.inputValue('#bk-senha'), '', 'nor another option');
  await p.locator('#dlg-backup').getByRole('button', { name: 'Cancelar' }).click();
  await p.locator('.bk-radio[value=folder]').check();
  await p.fill('#bk-path', p.disk); await p.locator('#bk-onde [type=submit]').click(); await password(p);
  await p.getByText('Pasta salva. A primeira cópia já começou.').waitFor();
  assert.deepEqual([await inUse(p), p.env()], [[['folder', true]], { BACKUP_CHAVE: KEY, BACKUP_DESTINO: p.disk }]);
  p.end({ reason: 'disk-full' });
  await p.locator('#bk-aviso').getByText('O disco está cheio. Libere espaço e teste de novo.').waitFor();
  assert.match(await text(p, '#bk-copia'), /Última cópia que deu certo Hoje às 00:01 .+ Vazia$/, 'the last good one was in the other folder');
  await button(p, 'Testar agora').click();
  await p.getByText('Fazendo uma cópia agora').waitFor();
  assert.equal(await button(p, 'Testar agora').count(), 0);
  writeFileSync(join(p.disk, 'openclaw-2026-10-09.tgz.gbb'), 'x');
  p.end({ bytes: MB, cloud: 'off' });
  await p.getByText('Cópia pronta', { exact: true }).waitFor();
  assert.equal(await text(p, '#bk-aviso'), '');
  await p.locator('.bk-radio[value=here]').check();
  assert.match(await text(p, '#bk-onde'), /voltam para a pasta padrão/);
  await button(p, 'Deixar só neste computador').click(); await password(p);
  await p.getByText('Salvo. Uma cópia já começou.').waitFor();
  assert.deepEqual(p.env(), { BACKUP_CHAVE: KEY });

  const cloud = await open(t, { env: S3 });
  await cloud.locator('.bk-radio[value=here]').check();
  assert.match(await text(cloud, '#bk-onde'), /as chaves do bucket saem deste computador/);
});

test('a server that never chose a place: the tab says the backup is off, no option is in use, and "only this computer" can be saved', opts, async (t) => {
  const p = await open(t, { server: true });
  assert.match(await text(p, '#bk-aviso'), /O backup está desligado Nenhuma cópia está sendo feita\./);
  assert.deepEqual([await inUse(p), await p.locator('.bk-radio:checked').count(), await button(p, 'Testar agora').count()], [[], 0, 0]);
  await p.locator('.bk-radio[value=here]').check();
  assert.ok((await text(p, '#bk-onde')).includes(p.standard));
  await button(p, 'Cancelar').click();
  assert.equal(await p.locator('.bk-radio:checked').count(), 0);
  await p.locator('.bk-radio[value=here]').check();
  await button(p, 'Deixar só neste computador').click(); await password(p);
  await p.getByText('Salvo. Uma cópia já começou.').waitFor();
  assert.deepEqual([await inUse(p), p.env().BACKUP_DESTINO, p.running.length], [[['here', true]], p.standard, 1]);
  assert.match(await text(p, '#bk-aviso'), /Seu backup vai ficar só neste computador/);
  assert.deepEqual(p.problems, []);
});

test('the key shows and is copied in the three options, after the password, and is gone from the page on closing or leaving the tab', opts, async (t) => {
  for (const [i, env] of ['', S3, 'BACKUP_DESTINO={disk}\n'].entries()) {
    const p = await open(t, { env, copies: 1, result: { lastRun: ran({ cloud: env === S3 ? 'sent' : 'off' }), lastGood: GOOD, lastSent: { ...HERE, at: GOOD.at } } });
    const held = () => p.evaluate(async (key) => { const kept = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).matchAll()) kept.push(await r.text()); return [document.documentElement.outerHTML, JSON.stringify([localStorage, sessionStorage]), ...kept].some((x) => x.includes(key)); }, KEY);
    await button(p, 'Ver a chave').click();
    await password(p, 'errada-errada'); await p.locator('#bk-senha-erro').getByText('A senha não confere.').waitFor();
    assert.equal(await held(), false);
    await password(p);
    const code = p.locator('.bk-a-chave'); await code.waitFor();
    assert.equal(await code.innerText(), KEY);
    assert.match(await text(p, '#dlg-backup'), /Guarde esta chave fora deste computador/);
    if (i === 1) await photo(p, 'chave');
    await button(p, 'Copiar a chave').click(); await button(p, 'Chave copiada').waitFor();
    assert.equal(await p.evaluate(() => navigator.clipboard.readText()), KEY);
    if (i) await button(p, 'Fechar').last().click(); else await p.evaluate(() => { location.hash = 'geral'; });
    await code.waitFor({ state: 'detached' });
    assert.equal(await held(), false);
    if (!i) { await p.locator('.aj-folha[data-aba="geral"]').waitFor(); assert.equal(await p.locator('#dlg-backup').count(), 0); continue; }
    await button(p, 'Ver a chave').click();
    assert.equal(await p.inputValue('#bk-senha'), '', 'and the password is asked again');
    assert.deepEqual(p.problems, []);
  }
});

test('whoever has no password creates one there; a read that failed can be tried again', opts, async (t) => {
  const p = await open(t, { noPassword: true });
  await button(p, 'Ver a chave').click();
  await p.locator('#dlg-backup').getByText('Você ainda não tem uma senha no painel.').waitFor();
  const send = async (a, b, says) => { await p.fill('#bk-senha', a); await p.fill('#bk-senha-2', b); await p.locator('#dlg-backup [type=submit]').click(); if (says) assert.equal(await p.locator('#bk-senha-erro').innerText(), says); };
  await send('curta', 'curta', 'A senha precisa ter 10 caracteres ou mais.');
  await send(PASSWORD, 'outra-senha-1', 'As duas senhas não são iguais.');
  await send(PASSWORD, PASSWORD);
  await p.locator('.bk-a-chave').waitFor();
  await button(p, 'Fechar').last().click();
  await button(p, 'Ver a chave').click();
  assert.equal(await p.locator('#bk-senha-2').count(), 0, 'now there is one');

  let broken = true;
  const q = await open(t, { hash: '#geral' });
  await q.route('**/api/backup', (r) => (broken ? r.fulfill({ status: 500, json: { erro: 'x' } }) : r.continue()));
  await q.evaluate(() => { location.hash = 'backup'; });
  await q.getByText('Não consegui ler o estado do backup. As cópias que já existem continuam guardadas.').waitFor();
  broken = false;
  await button(q, 'Tentar de novo').click();
  await q.getByText('Onde o backup fica').waitFor();
});

test('in English no form, window or refusal is left in Portuguese, on a phone too', opts, async (t) => {
  const p = await open(t, { env: S3, language: 'en', theme: 'light', width: 390, height: 844, app: { local: true }, copies: 1, result: { lastRun: ran({ cloud: 'failed', cloudReason: 'no-permission' }), lastGood: GOOD } });
  const seen = async () => (await p.locator('.aj').innerText()) + (await p.locator('#dlg-backup').innerText()) + (await p.locator('input').evaluateAll((l) => l.map((i) => i.placeholder).join('\n')));
  const clean = async (where) => { assert.doesNotMatch(await seen(), /[ãõçáéíóúâêô]|\b(cópia|nuvem|pasta|chave|senha|você|para|dados|hoje|conta|externo)\b/i, where); assert.ok(await overflow(p) <= 0, where); };
  await clean('cloud in use');
  assert.match(await p.locator('#aj-abas').innerText(), /Backup/);
  await button(p, 'Change details').click(); await clean('cloud form');
  assert.match(await p.getByRole('link', { name: 'See the step-by-step guide' }).getAttribute('href'), /docs\/en\/backup\.md/);
  await p.fill('#bk-accessKey', 'a'); await p.fill('#bk-secretKey', 'b');
  p.s3.answer = () => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
  await p.locator('#bk-onde [type=submit]').click(); await clean('password window'); await password(p);
  await p.getByText('Nothing was saved.').waitFor(); await clean('refusal'); await photo(p, 'ingles-claro'); await p.setViewportSize({ width: 390, height: 844 });
  await p.locator('.bk-radio[value=folder]').check(); await p.locator('#bk-onde [type=submit]').click(); await clean('folder form');
  await p.locator('.bk-radio[value=here]').check(); await clean('only here');
  await button(p, 'See the key').click(); await password(p); await p.locator('.bk-a-chave').waitFor(); await clean('key');
  assert.deepEqual(p.problems, []);
});
