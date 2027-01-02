// Person sheet in browser: no focus ring on edges, no timesheet when not configured, connected accounts
// grouped by email, usage log grouped by day and collapsed, no horizontal scroll on phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { criarServidor } from './server.mjs';
import { arquivoPessoas, arquivoIntegracoes } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { findChrome } from '../../ops/files/files.mjs';

const CHROME = findChrome();
// One Chrome per file and one context per test: opening Chrome per test was good part of check time.
let navegador;
test.after(async () => { await navegador?.close(); });
const AGORA = Date.parse('2026-12-10T15:00:00Z');
const resp = o => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(o) });
const foto = async (p, nome) => { if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, nome + '.png'), fullPage: true }); };

// Test usage, newest to oldest: 4 Gmail queries in a row today, a write, yesterday and earlier days.
const iso = (dia, hora) => `2026-12-${dia}T${hora}:00.000Z`;
const USO = [
  ...[40, 30, 20, 10].map(m => ({ tipo: 'tool', alvo: 'composio__GMAIL_FETCH_EMAILS', modo: 'leitura', resultado: 'ok', quando: iso('10', `14:${m}`) })),
  { tipo: 'tool', alvo: 'composio__GMAIL_SEND_EMAIL', modo: 'escrita', resultado: 'ok', passou: 'sozinho', conta: 'Pessoal', destino: 'maria@x.com', quando: iso('10', '13:00') },
  { tipo: 'tool', alvo: 'brain__ler', modo: 'leitura', resultado: 'ok', quando: iso('10', '12:00') },
  { tipo: 'tool', alvo: 'web_search', modo: 'leitura', resultado: 'erro', quando: iso('09', '18:00') },
  { tipo: 'tool', alvo: 'web_search', modo: 'leitura', resultado: 'ok', quando: iso('09', '17:00') },
  { tipo: 'tool', alvo: 'brain__ler', modo: 'leitura', resultado: 'ok', quando: iso('07', '12:00') },
  { tipo: 'tool', alvo: 'brain__ler', modo: 'leitura', resultado: 'ok', quando: iso('05', '12:00') },
  { tipo: 'tool', alvo: 'brain__ler', modo: 'leitura', resultado: 'ok', quando: iso('04', '12:00') },
  { tipo: 'tool', alvo: 'brain__ler', modo: 'leitura', resultado: 'ok', quando: iso('03', '12:00') },
];

async function subir(t, { env = {}, largura = 1440, tema, pessoa = 'ana', aba = 'acesso', aprovacoes, pessoas, regenerarConfig } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'pessoas-ficha-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { pessoas: true } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify(pessoas ?? { chefe: { dono: true, numero: '+5551900000009' }, ana: { numero: '+5551900000001' } }));
  await writeFile(arquivoIntegracoes(raiz), JSON.stringify({ composio: { ativa: true, modo: 'leitura', url: '${COMPOSIO_MCP_URL}', headers: { Authorization: 'Bearer ${COMPOSIO_MCP_TOKEN}' }, toolkits: { gmail: ['GMAIL_FETCH_EMAILS'] } } }));
  definirSenha(raiz, 'chefe', 'senha-do-chefe-123');
  const rede = async (u, o) => {
    const m = JSON.parse(o.body);
    if (m.method !== 'tools/call') return resp({ jsonrpc: '2.0', id: m.id, result: {} });
    const tk = m.params.arguments.toolkits[0];
    const conta = (id, alias, email) => ({ id, alias, status: 'active', user_info: { email } });
    const contas = { gmail: [conta('g1', 'pessoal', 'a@x.com'), conta('g2', '', 'a@x.com'), conta('g3', 'trabalho', 'b@x.com')], googlecalendar: [conta('c1', '', 'a@x.com')] };
    const r = tk.action === 'list' ? { data: { results: Object.fromEntries(Object.entries(contas).map(([k, v]) => [k, { status: 'active', accounts: v }])) } } : { data: {} };
    return resp({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(r) }] } });
  };
  const uso = { listar: async () => USO };
  const s = criarServidor({ raiz, senha: 'x', env: { COMPOSIO_MCP_URL: 'http://fake', COMPOSIO_MCP_TOKEN: 't', ...env }, agora: () => AGORA, sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso, buscarContas: rede, buscarFontes: rede, buscarMarcas: async () => ({ ok: false, headers: new Headers() }), ...(aprovacoes && { aprovacoes }), ...(regenerarConfig && { regenerarConfig }) });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  t.after(async () => { await ctx.close(); s.closeAllConnections(); await new Promise(r => s.close(r)); });
  if (tema) await ctx.addInitScript(v => localStorage.setItem('tema', v), tema);
  const page = await ctx.newPage();
  await page.goto(url + '/entrar');
  await page.fill('#usuario', 'chefe'); await page.fill('#senha', 'senha-do-chefe-123');
  await Promise.all([page.waitForURL(url + '/'), page.click('button[type=submit]')]);
  const csrf = (await (await page.request.get(url + '/api/agente')).json()).csrf;
  await page.request.post(url + '/api/composio/atualizar', { headers: { 'x-painel-csrf': csrf }, data: {} });
  await page.goto(`${url}/pessoas?pessoa=${pessoa}&aba=${aba}`);
  await page.waitForSelector('#ficha:not([hidden]) #ficha-nome:not(:empty)');
  page.raiz = raiz;
  return page;
}

test('record panel gains no focus ring on edges', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t);
  await p.keyboard.press('Tab'); // puts browser in keyboard mode: programmatic focus starts matching :focus-visible
  await p.evaluate(() => document.getElementById('ficha').focus());
  assert.equal(await p.evaluate(() => document.activeElement.id), 'ficha');
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('ficha')).boxShadow), 'none');
});

// Photos to check by eye (FOTOS=folder, FOTO=prefix). Asserts nothing.
for (const [nome, largura, pessoa] of [['1440', 1440, 'chefe'], ['390', 390, 'chefe'], ['1440-colab', 1440, 'ana']]) {
  test(`photos ${nome}`, { skip: !CHROME || !process.env.FOTOS, timeout: 60000 }, async t => {
    const p = await subir(t, { largura, pessoa });
    await p.setViewportSize({ width: largura, height: 2600 });
    await p.waitForTimeout(500);
    await foto(p, `${process.env.FOTO ?? 'depois'}-${nome}`);
  });
}

test('without TS_MCP_URL no Timesheet section; with it, section remains', { skip: !CHROME, timeout: 60000 }, async t => {
  const sem = await subir(t);
  assert.equal(await sem.locator('#ficha-timesheet').count(), 0);
  assert.equal(await sem.getByText('Timesheet', { exact: false }).count(), 0);
  const com = await subir(t, { env: { TS_MCP_URL: 'https://ts.exemplo/mcp' } });
  assert.equal(await com.locator('#ficha-timesheet #ts-usuario').count(), 1);
});

test('owner: linked accounts show one per email, with the other apps of the same account at the side; nothing to search nor connect here', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'chefe' });
  const linhas = p.locator('#contas-pessoa .linha-conta');
  await linhas.first().waitFor();
  // 3 Gmail connections + 1 Calendar, 2 emails: two lines (duplicate a@x.com joins), with nickname of who has.
  assert.deepEqual((await linhas.locator('strong').allTextContents()).sort(), ['pessoal', 'trabalho']);
  assert.equal(await linhas.filter({ hasText: 'pessoal' }).locator('small').textContent(), 'a@x.com');
  assert.equal(await linhas.filter({ hasText: 'pessoal' }).getByRole('img').getAttribute('aria-label'), 'Também em Google Calendar');
  assert.equal(await linhas.filter({ hasText: 'trabalho' }).locator('small').textContent(), 'b@x.com');
  assert.equal(await linhas.filter({ hasText: 'trabalho' }).getByRole('img').count(), 0);
  assert.equal(await p.locator('#painel-acesso input:not([type=checkbox])').count(), 0);
  assert.equal(await p.getByRole('link', { name: 'Abrir Conexões' }).getAttribute('href'), '/conexoes');
});

test('collaborator: without office account list', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana' });
  assert.equal(await p.locator('#contas-pessoa').isVisible(), false);
});

test('use log: per day, collapsed, consecutive joined, detail in line', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana', aba: 'atividade' });
  const linhas = p.locator('#uso .uso-linha');
  assert.match(await linhas.nth(1).innerText(), /Fez algo em \S+ · agiu sozinho/);
  assert.equal(await linhas.nth(1).locator('.uso-destino').textContent(), 'maria@x.com · Pessoal');
  await linhas.first().waitFor();
  assert.deepEqual(await p.locator('#uso .uso-dia h4').allTextContents(), ['Hoje', 'Ontem']);
  assert.equal(await linhas.count(), 5, 'só as 5 mais recentes');
  // 4 queries in a row to same app become a line with count; write stays apart.
  const gmail = linhas.filter({ hasText: 'Consultou' }).first();
  assert.match(await gmail.locator('summary').textContent(), /4 vezes/);
  assert.equal(await gmail.locator('.uso-detalhe li').count(), 4);
  assert.equal(await gmail.locator('.uso-detalhe').isVisible(), false, 'detalhe fechado');
  await gmail.locator('summary').click();
  assert.equal(await gmail.locator('.uso-detalhe').isVisible(), true);
  assert.match(await gmail.locator('.uso-detalhe').first().textContent(), /GMAIL_FETCH_EMAILS/);
  // One line per action: none breaks in two inside summary on desktop.
  const alturas = await linhas.locator('summary').evaluateAll(l => l.map(s => s.getBoundingClientRect().height));
  assert.ok(alturas.every(h => h < 64), `linhas curtas: ${alturas}`);
  const mais = p.locator('#uso-mais');
  assert.equal(await mais.textContent(), 'Ver mais (4)');
  await mais.click();
  assert.equal(await linhas.count(), 9);
  assert.deepEqual(await p.locator('#uso .uso-dia h4').allTextContents(), ['Hoje', 'Ontem', '7 de dezembro', '5 de dezembro', '4 de dezembro', '3 de dezembro']);
  assert.equal(await mais.textContent(), 'Ver menos');
  await mais.click();
  assert.equal(await linhas.count(), 5);
  // Update keeps reading again.
  await p.click('#uso-atualizar');
  await linhas.first().waitFor();
  assert.equal(await linhas.count(), 5);
});

test('390 px phone: record does not scroll sideways, accounts and log open', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { largura: 390, pessoa: 'chefe' });
  await p.locator('#contas-pessoa .linha-conta').first().waitFor();
  const medir = () => p.evaluate(() => ({ rolagem: document.documentElement.scrollWidth, largura: document.documentElement.clientWidth }));
  const acesso = await medir();
  assert.ok(acesso.rolagem <= acesso.largura, `acesso: scrollWidth ${acesso.rolagem} > ${acesso.largura}`);
  await p.click('#aba-atividade');
  await p.locator('#uso .uso-linha').first().waitFor();
  await p.locator('#uso-mais').click();
  for (const s of await p.locator('#uso .uso-linha summary').all()) await s.click();
  const { rolagem, largura } = await p.evaluate(() => ({ rolagem: document.documentElement.scrollWidth, largura: document.documentElement.clientWidth }));
  assert.ok(rolagem <= largura, `scrollWidth ${rolagem} > ${largura}`);
  const fora = await p.evaluate(() => [...document.querySelectorAll('.ficha *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 ).map(e => e.tagName + '.' + e.className).slice(0, 5));
  assert.deepEqual(fora, []);
});

test('390 px phone: with change, save bar sits at screen bottom (without old bottom bar gap)', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { largura: 390, pessoa: 'ana' });
  await p.locator('#chave-agir .chave-trilho').click();
  await p.evaluate(() => scrollTo(0, 0));
  const caixa = await p.locator('#barra').boundingBox(), vista = p.viewportSize();
  assert.ok(vista.height - (caixa.y + caixa.height) <= 4, `a barra termina em ${caixa.y + caixa.height}, a tela em ${vista.height}`);
});

test('collaborator: team accounts by email with box per app, "Pode agir sem aprovação" and no Owner option; saves', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana' });
  const lista = p.locator('#contas-equipe-lista');
  await lista.locator('.conta-caixa').first().waitFor();
  assert.equal(await p.locator('#contas-equipe').isVisible(), true);
  // two emails; a@x.com has Gmail (both connections in one box) and Calendar; b@x.com, only Gmail. Nothing checked: ana has no agents.
  assert.deepEqual((await lista.locator('.linha-conta strong').allTextContents()).sort(), ['pessoal', 'trabalho']);
  const caixas = lista.locator('input[type=checkbox]');
  assert.equal(await caixas.count(), 3);
  assert.deepEqual(await caixas.evaluateAll(cs => cs.map(c => c.checked)), [false, false, false]);
  assert.equal(await p.getByText('Nenhuma conexão ligada no escritório ainda.').count(), 0, 'there are team accounts: nothing to say about having none');
  assert.equal(await p.locator('[data-papel=dono]').isVisible(), false, 'um dono por instalação');
  assert.equal(await p.locator('#chave-agir').isVisible(), true);
  assert.match(await p.locator('#agir-explica').textContent(), /sem o seu cartão/);
  await lista.locator('.linha-conta', { hasText: 'pessoal' }).locator('xpath=..').locator('.conta-caixa', { hasText: 'Gmail' }).click();
  await p.locator('#chave-agir .chave-trilho').click();
  assert.equal(await p.locator('#barra').isVisible(), true);
  await p.click('#salvar');
  // "Saved" is notice (toast), inside screen, even with long sheet: before it was line at card end, out of view.
  const aviso = p.locator('.toast', { hasText: 'Salvo. O agente passa a seguir em alguns minutos.' });
  await aviso.waitFor();
  const caixa = await aviso.boundingBox(), vista = p.viewportSize();
  assert.ok(caixa.y >= 0 && caixa.y + caixa.height <= vista.height, `aviso na tela (${caixa.y}..${caixa.y + caixa.height})`);
  assert.equal(await p.locator('#salvo').count(), 0);
  const ficha = JSON.parse(await readFile(join(p.raiz, 'config', 'pessoas.json'), 'utf8')).ana;
  assert.deepEqual([ficha.contas, ficha.agirSemAprovacao], [['g1', 'g2'], true]);
  assert.equal(await p.locator('#agir-sem-aprovacao').isChecked(), true);
});

test('collaborator with other owner: role is text, not one-option radio', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana' });
  assert.equal(await p.locator('.papeis').isVisible(), false, 'sem o grupo de rádio');
  assert.equal(await p.locator('#papel-texto').isVisible(), true);
  assert.match(await p.locator('#papel-texto').textContent(), /^Colaborador/);
});

test('owner: both roles stay as option, without text line', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'chefe' });
  assert.equal(await p.locator('.papeis').isVisible(), true);
  assert.equal(await p.locator('[data-papel=colaborador]').isVisible(), true);
  assert.equal(await p.locator('#papel-texto').isVisible(), false);
  // The chosen role is read in both themes: dark text on the light pill.
  for (const theme of ['dark', 'light']) {
    await p.evaluate(v => { if (v === 'light') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; }, theme);
    assert.deepEqual(await p.locator('[data-papel=dono]').evaluate(e => { const c = getComputedStyle(e); return [c.color, c.backgroundColor]; }), ['rgb(10, 10, 10)', 'rgb(255, 255, 255)'], theme);
  }
});

test('an account nobody named shows its app, never the id of the connection', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'chefe' });
  await p.route('**/api/estado', async r => {
    const res = await r.fetch(), json = await res.json();
    json.conexoes = [{ id: 'googledrive', nome: 'Google Drive', toolkit: 'googledrive', estado: 'configurado', contas: [{ id: 'googledrive_blue-river', apelido: 'googledrive_blue-river', conta: '', dona: 'empresa' }] }];
    await r.fulfill({ response: res, json });
  });
  await p.reload();
  const linha = p.locator('#contas-pessoa .linha-conta');
  await linha.waitFor();
  assert.equal(await linha.innerText(), 'Google Drive');
});

test('adding person with empty field: error shows in form, not browser bubble', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana' });
  await p.click('#abrir-novo');
  assert.equal(await p.locator('#novo').evaluate(f => f.noValidate), true, 'sem validação nativa');
  await p.locator('#novo [type=submit]').click();
  assert.equal(await p.locator('#novo-msg').textContent(), 'Preencha o nome.');
  assert.equal(await p.locator('#novo-msg').evaluate(n => n.classList.contains('erro')), true);
  assert.equal(await p.locator('#novo-nome').getAttribute('aria-invalid'), 'true');
  assert.equal(await p.locator('#novo-nome').evaluate(n => n === document.activeElement), true, 'o foco vai para o campo');
  await p.fill('#novo-nome', 'Bia');
  // Typing in field already removes error mark and message, without waiting next send.
  assert.equal(await p.locator('#novo-nome').getAttribute('aria-invalid'), null);
  assert.equal(await p.locator('#novo-msg').textContent(), '');
  await p.locator('#novo [type=submit]').click();
  assert.equal(await p.locator('#novo-msg').textContent(), 'Preencha o celular.');
  assert.equal(await p.locator('#novo-nome').getAttribute('aria-invalid'), null);
  assert.equal(await p.locator('#novo-cel').getAttribute('aria-invalid'), 'true');
});

test('owner: record stays as was, no team accounts or "agir sem aprovação"', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'chefe' });
  await p.locator('#contas-pessoa .linha-conta').first().waitFor();
  assert.equal(await p.locator('#contas-equipe').isVisible(), false);
  assert.equal(await p.locator('#chave-agir').isVisible(), false);
  assert.equal(await p.locator('[data-papel=dono]').isVisible(), true);
});

test('390 px phone: team accounts list does not scroll sideways', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { largura: 390, pessoa: 'ana' });
  await p.locator('#contas-equipe-lista .conta-caixa').first().waitFor();
  const { rolagem, largura } = await p.evaluate(() => ({ rolagem: document.documentElement.scrollWidth, largura: document.documentElement.clientWidth }));
  assert.ok(rolagem <= largura, `scrollWidth ${rolagem} > ${largura}`);
});

test('collaborator with "agir sem aprovação": record lists, read only, what they confirmed without owner', { skip: !CHROME, timeout: 60000 }, async t => {
  const { registroEmMemoria, avaliarChamada, decidir } = await import('../../ops/approval/approval.mjs');
  // real time: other dashboard routes read requests with Date.now(), and old request would expire
  const agora = Date.now(), aprovacoes = registroEmMemoria(), pessoas = { chefe: { dono: true, numero: '+5551900000009' }, ana: { numero: '+5551900000001', agirSemAprovacao: true } };
  const envio = (subject) => ({ toolName: 'composio_ana--financas__GMAIL_SEND_EMAIL', params: { recipient_email: 'x@y.com', subject } });
  const a = await avaliarChamada(aprovacoes, { entrada: 'ana', pessoas, agentes: {}, chamada: { chave: 'k1', sessao: 's', ...envio('A') } }, agora - 120_000);
  await decidir(aprovacoes, { id: a.aprovacao.id, pessoa: 'ana', decisao: 'aceitar' }, agora - 110_000);
  await avaliarChamada(aprovacoes, { entrada: 'ana', pessoas, agentes: {}, chamada: { chave: 'k2', sessao: 's', ...envio('B') } }, agora - 60_000);
  const p = await subir(t, { pessoa: 'ana', aba: 'atividade', aprovacoes, pessoas });
  const linhas = p.locator('#sozinha-lista .pedido');
  await linhas.first().waitFor();
  assert.equal(await linhas.count(), 2);
  assert.deepEqual(await linhas.locator('.res').allTextContents(), ['Esperando a pessoa', 'Confirmou']);
  assert.match(await linhas.first().textContent(), /pela Revy/);
  assert.equal(await p.locator('#sozinha button:not(#sozinha-atualizar)').count(), 0, 'só leitura: sem Aceitar nem Recusar');
  assert.match(await p.locator('#agir-explica').textContent(), /scripts que rodam um programa no computador onde o Revy Agents está/);
  const dono = await subir(t, { pessoa: 'chefe', aba: 'atividade', aprovacoes, pessoas });
  assert.equal(await dono.locator('#sozinha').isVisible(), false);
});

test('Activity: line starts with agent face, in its color, badge says type; unnoted agent keeps app mark', { skip: !CHROME, timeout: 60000 }, async t => {
  USO.unshift({ tipo: 'tool', alvo: 'composio__GMAIL_SEND_EMAIL', modo: 'escrita', resultado: 'ok', agente: 'revy', quando: iso('10', '14:50') });
  t.after(() => { USO.shift(); });
  const p = await subir(t, { pessoa: 'ana', aba: 'atividade' });
  const linhas = p.locator('#uso .uso-linha');
  await linhas.first().waitFor();
  assert.equal(await linhas.first().locator('.rosto.tom-revy img').getAttribute('src'), '/characters/revy-face.png');
  assert.equal(await linhas.first().locator('.tipo-escrita').count(), 1);
  assert.match(await linhas.first().textContent(), /Fez algo em Gmail/);
  assert.equal(await linhas.nth(1).locator('.brand-chip').count(), 1);
});

test('edit: window shows only the end of the phone, empty name stays in the form, new name and phone show on the sheet', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana', regenerarConfig: async () => {} });
  assert.equal(await p.textContent('#record-phone'), 'Celular terminado em 0001');
  await p.click('#edit-open');
  assert.deepEqual([await p.inputValue('#edit-name'), await p.inputValue('#edit-phone')], ['Ana', '']);
  assert.equal(await p.textContent('#edit-hint'), 'O celular salvo termina em 0001. Deixe em branco para manter.');
  await p.fill('#edit-name', ''); await p.click('#edit [type=submit]');
  assert.equal(await p.textContent('#edit-msg'), 'Preencha o nome.');
  await p.fill('#edit-name', 'Ana Lima'); await p.fill('#edit-phone', '(51) 98000-1234'); await p.click('#edit [type=submit]');
  await p.waitForSelector('#edit-window', { state: 'hidden' });
  assert.equal(await p.textContent('#elenco [aria-current] b'), 'Ana Lima');
  assert.equal(await p.textContent('#record-phone'), 'Celular terminado em 1234');
  assert.equal(JSON.parse(await readFile(arquivoPessoas(p.raiz), 'utf8')).ana.numero, '+5551980001234');
});

test('remove: confirmation says what stays, a refusal shows in it, then the person leaves the screen; owner has no button', { skip: !CHROME, timeout: 60000 }, async t => {
  let calls = 0; // the first removal is refused; the second call is the config of the registry put back
  const p = await subir(t, { pessoa: 'ana', regenerarConfig: async () => { if (++calls === 1) throw new Error('não'); } });
  await p.click('#remove-open');
  assert.equal(await p.textContent('#remove-title'), 'Remover Ana?');
  assert.match(await p.textContent('#remove-text'), /pasta privada e as rotinas dela continuam guardadas/);
  await p.click('#remove-cancel'); assert.equal(calls, 0);
  await p.click('#remove-open'); await p.click('#remove [type=submit]');
  await p.waitForFunction(() => document.getElementById('remove-msg').classList.contains('erro'));
  assert.equal(await p.textContent('#remove-msg'), 'O gateway recusou a mudança; nada foi salvo.');
  await p.click('#remove [type=submit]');
  await p.waitForSelector('#remove-window', { state: 'hidden' });
  assert.deepEqual(await p.locator('#elenco b').allTextContents(), ['Chefe']);
  assert.equal(await p.textContent('#ficha-nome'), 'Chefe');
  assert.equal(await p.isVisible('#remove-open'), false); assert.equal(await p.isVisible('#edit-open'), true);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(arquivoPessoas(p.raiz), 'utf8'))), ['chefe']);
});

test('390 px phone: name and phone line and its windows do not scroll sideways', { skip: !CHROME, timeout: 60000 }, async t => {
  const p = await subir(t, { pessoa: 'ana', largura: 390 });
  const fits = (id) => p.evaluate(i => { const e = document.getElementById(i); return e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth; }, id);
  assert.equal(await fits('record'), true);
  await p.click('#edit-open'); assert.equal(await fits('edit-window'), true); await p.click('#edit-cancel');
  await p.click('#remove-open'); assert.equal(await fits('remove-window'), true);
});
