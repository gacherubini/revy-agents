// Settings in browser, real server and invented data: tabs, collaborator, "Acts on its own" with
// password, "Me avisar" and text size. FOTOS=<folder> keeps screenshots light and dark in four widths.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';
import { emMemoria } from '../../ops/approval/autonomy-database.mjs';

const CHROME = findChrome();
const sem = { skip: CHROME ? false : 'sem Chrome nesta máquina' };
let navegador;
test.after(async () => { await navegador?.close(); });

const CONTAS = { padrao: 'trabalho', contas: [
  { nome: 'pessoal', estado: 'logado', limites: { lidoEm: Date.now(), janelas: { cincoHoras: { uso: 0.37, renovaEm: Date.now() + 7.2e6 }, seteDias: { uso: 0.84, renovaEm: Date.now() + 3e8 } } } },
  { nome: 'trabalho', estado: 'deslogado' }] };

async function subir(t, { largura = 1440, altura = 900, tema = 'light', hash = '', idioma = null, app = null, version } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'ajustes-tela-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { pessoas: true, rotinas: true, voz: true }, ...(idioma && { idioma }) }));
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { revy: { nome: 'Revy' }, financas: { nome: 'Finanças', personagem: 'financas' }, agenda: { nome: 'Agenda', personagem: 'agenda' }, dev: { nome: 'Desenvolvedor', personagem: 'trabalho', autonomia: 'sozinho' }, posts: { nome: 'Divulgação', personagem: 'divulgacao' } } }));
  await mkdir(join(raiz, 'Skills', 'resumo'), { recursive: true });
  await writeFile(join(raiz, 'SKILLS.md'), '# Skills\n\n| Skill | Quando usar |\n|---|---|\n| `resumo` | Resume o dia em poucas linhas |\n');
  await writeFile(join(raiz, 'Skills', 'resumo', 'SKILL.md'), '---\nname: resumo\ndescription: Resume o dia em poucas linhas\n---\n# Resumo do dia\n');
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ bruno: { dono: true, nome: 'Bruno Lima' }, clara: { dono: true, nome: 'Clara Souza' } }));
  definirSenha(raiz, 'bruno', 'senha-do-bruno-123');
  const s = criarServidor({ raiz, version, senha: 'x', autonomia: emMemoria(), env: {}, casaClaude: raiz, agora: () => Date.now(), sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, buscarApps: async () => { throw new Error('sem rede'); }, buscarMarcas: async () => ({ ok: false, headers: new Headers() }) });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entrada = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'bruno', senha: 'senha-do-bruno-123' }) });
  const cookie = entrada.headers.get('set-cookie').split(';')[0], [nome, valor] = cookie.split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  t.after(async () => { await ctx.close(); s.closeAllConnections(); await new Promise((r) => s.close(r)); });
  await ctx.addCookies([{ name: nome, value: valor, url }]);
  await ctx.addInitScript((tm) => { try { localStorage.setItem('revy-tema', tm); } catch {} }, tema);
  await ctx.route('**/api/perfil', async (r) => { const real = await (await r.fetch()).json(); await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...real, contasClaude: CONTAS }) }); });
  // `app`: bridge desktop app puts on page (desktop/preload.cjs); `antigo` is 0.4.0's, without esteComputador.
  if (app) await ctx.addInitScript((d) => {
    let ligado = false; window.feitas = [];
    window.revyApp = { abrirComOComputador: async (v) => { if (typeof v === 'boolean') ligado = v; return ligado; } };
    if (!d.antigo) window.revyApp.esteComputador = { ler: async () => d.aqui, fazer: async (x) => { window.feitas.push(x); return d.respostas?.[x] ?? true; } };
    // `main`: the "Follow main" bridge; `falha` makes the next save reject.
    if (d.main) {
      const m = { ...d.main };
      window.revyApp.atualizacao = {
        seguirMain: async (v) => { if (typeof v === 'boolean') { if (window.falha) { window.falha = false; throw new Error('no'); } m.ligado = v; } return { ...m }; },
        voltarALiberada: async () => { window.feitas.push('voltar'); return true; },
      };
    }
  }, app);
  const p = await ctx.newPage(); p.erros = [];
  p.on('pageerror', (x) => p.erros.push(x.message));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && p.erros.push(m.text()));
  await p.goto(`${url}/ajustes${hash}`);
  await p.locator('.aj-folha .aj-cartao, .aj-folha .cc-prov').first().waitFor();
  p.raiz = raiz; p.url0 = url;
  return p;
}
const largura = (p) => p.evaluate(() => { const m = document.querySelector('.aj'); return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth); });
const abrir = async (p, aba) => { await p.evaluate((a) => { location.hash = a; }, aba); await p.locator(`.aj-folha[data-aba="${aba.split('/')[0]}"] :is(.aj-cartao,.cc-prov)`).first().waitFor(); await p.waitForFunction(() => !document.querySelector('.aj-folha .aj-vazio')?.textContent.startsWith('Lendo') && !document.querySelector('.aj-folha[aria-busy=true]')); };
const ABAS = ['geral', 'notificacoes', 'modelos', 'agentes', 'skills', 'audio', 'backup', 'atualizacoes'];

test('owner sees all tabs, no side overflow, on phone and computer', sem, async (t) => {
  for (const [w, h] of [[390, 844], [1440, 900], [1920, 1080], [1909, 820]]) {
    for (const tema of ['light', 'dark']) {
      const p = await subir(t, { largura: w, altura: h, tema });
      assert.equal(await p.locator('#aj-abas a').count(), 8);
      for (const aba of ABAS) {
        await abrir(p, aba);
        assert.ok(await largura(p) <= 0, `${aba} ${w} ${tema} sobra para o lado`);
        if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}x${h}-${tema}-${aba.replace('/', '-')}.png`) });
      }
      assert.deepEqual(p.erros, []);
    }
  }
});

test('Acts alone asks dashboard password; notice level and text size stored', sem, async (t) => {
  const p = await subir(t);
  await abrir(p, 'agentes');
  const chave = p.locator('[data-a="sozinho:financas"]');
  const gravado = () => p.evaluate(async () => (await (await fetch('/api/agentes')).json()).agentes.find((a) => a.id === 'financas').autonomia);
  await chave.click();
  await p.locator('#dlg-certeza[open]').waitFor();
  assert.match(await p.locator('#dlg-certeza-p').textContent(), /sem perguntar/);
  if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, '1440-light-sozinho.png') });
  await p.fill('#cf-senha', 'senha-errada');
  await p.locator('#dlg-certeza [data-sim]').click();
  await p.locator('#dlg-certeza .cf-erro:not([hidden])').waitFor();
  assert.notEqual(await gravado(), 'sozinho');
  await p.fill('#cf-senha', 'senha-do-bruno-123');
  await p.locator('#dlg-certeza [data-sim]').click();
  await p.locator('[data-a="sozinho:financas"][aria-checked="true"]').waitFor();
  assert.equal(await gravado(), 'sozinho');
  await chave.click();
  await p.locator('[data-a="sozinho:financas"][aria-checked="false"]').waitFor();

  await abrir(p, 'notificacoes');
  const salvo = p.waitForResponse((r) => r.url().endsWith('/api/avisos/me-avisar') && r.request().method() === 'POST');
  await p.selectOption('[data-m="nivel:agenda"]', 'nada');
  assert.ok((await salvo).status() < 600);

  await abrir(p, 'geral');
  await p.locator('[data-tamanho="1"]').click();
  assert.equal(await p.locator('[data-tamanho="0"]').textContent(), '106%');
  assert.equal(await p.evaluate(() => localStorage.getItem('revy-tamanho')), '18');
  assert.deepEqual(p.erros, []);
});

test('skills: who uses is stored and new skill opens conversation prefilled', sem, async (t) => {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const p = await subir(t, { largura: w, altura: h });
    await abrir(p, 'skills');
    await p.locator('[data-v="resumo"]').click();
    await p.locator('.aj-escolhe[data-v="dev"]').click();
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}-skill-quem-usa.png`) });
    await p.locator('#dlg-skill [data-ok]').click();
    await p.locator('#dlg-skill[open]').waitFor({ state: 'detached' }).catch(() => {});
    await p.locator('.aj-pilha').waitFor();
    const gravado = JSON.parse(await readFile(join(p.raiz, 'config', 'skills-agentes.json'), 'utf8')).resumo;
    assert.deepEqual(gravado, ['agenda', 'financas', 'posts', 'revy']);
    assert.ok(await largura(p) <= 0);
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}-skills-com-rostos.png`) });
    await p.locator('[data-a="nova"]').click();
    await p.fill('#aj-nova-nome', 'Ata de Reunião');
    await p.fill('#aj-nova-faz', 'Escreve a ata da reunião.');
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}-skill-nova.png`) });
    await p.locator('#dlg-skill [type="submit"]').click();
    await p.waitForURL(/conversa\?criar=skill/);
    await p.waitForFunction(() => document.getElementById('criar-nome')?.value === 'ata-de-reuniao');
    assert.equal(await p.inputValue('#pedido'), 'Escreve a ata da reunião.');
  }
});

test('quiet and per-agent limit stored; who blew it can release more', sem, async (t) => {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const p = await subir(t, { largura: w, altura: h });
    const gravado = async (arq) => JSON.parse(await readFile(join(p.raiz, 'config', arq), 'utf8'));
    await abrir(p, 'notificacoes');
    await p.locator('[data-a="silencio"]').click();
    await p.locator('[data-m="silencio:de"]').waitFor();
    await p.selectOption('[data-m="silencio:de"]', '23');
    await p.locator('[data-m="silencio:de"] option:checked[value="23"]').waitFor({ state: 'attached' });
    await p.waitForTimeout(300);
    assert.deepEqual((await gravado('silencio.json')).bruno, { ligado: true, de: 23, ate: 7 });
    assert.ok(await largura(p) <= 0);
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}-silencio.png`) });
    await abrir(p, 'agentes');
    await p.selectOption('[data-m="limite:financas"]', '2');
    await p.getByText('Hoje: US$').waitFor();
    assert.equal((await gravado('tetos.json')).agentes.financas.usdPorDia, 2);
    assert.ok(await largura(p) <= 0);
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}-limite.png`) });
    await p.route('**/api/ajustes', async (r) => { const real = await (await r.fetch()).json(); await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...real, limites: { financas: { usdPorDia: 2, base: 2, hoje: 2.1 } } }) }); });
    await p.reload();
    await p.locator('[data-a="mais:financas"]').waitFor();
    assert.ok(await largura(p) <= 0);
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `${w}-limite-parou.png`) });
    await p.locator('[data-a="mais:financas"]').click();
    await p.getByText('de US$ 2,50').waitFor();
    assert.deepEqual(p.erros, []);
  }
});

test('line titles start at same x, limit header aligns with box and on phone title stays', sem, async (t) => {
  const p = await subir(t);
  const xs = () => p.locator('.aj-folha .aj-cartao .aj-linha:not(.aj-titulos) .aj-txt b').evaluateAll((e) => [...new Set(e.map((x) => Math.round(x.getBoundingClientRect().x)))]);
  assert.equal((await xs()).length, 1, `geral: ${await xs()}`);
  await abrir(p, 'agentes');
  const x = (s) => p.locator(s).first().evaluate((e) => Math.round(e.getBoundingClientRect().x));
  assert.equal(await x('.aj-titulos .aj-limite'), await x('.aj-agente .aj-escolha'));
  // Header text (not only column) starts where box starts.
  const doTexto = await p.locator('.aj-titulos .aj-limite').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return Math.round(r.getBoundingClientRect().x); });
  assert.equal(doTexto, await x('.aj-agente .aj-escolha'));

  const m = await subir(t, { largura: 390, altura: 844 });
  const caixa = (s) => m.locator(s).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y + scrollY), r: Math.round(innerWidth - r.right) }; });
  const titulos = [];
  for (const aba of ABAS) {
    await abrir(m, aba);
    const t1 = await caixa('.aj-cabeca h1'), c = await caixa('.aj-folha :is(.aj-cartao,.cc-prov)');
    titulos.push(`${t1.x},${t1.y}`);
    assert.equal(c.x, c.r, `${aba}: margens do cartão ${c.x} e ${c.r}`);
  }
  assert.equal(new Set(titulos).size, 1, titulos.join(' | '));
  await m.goto(`${m.url0}/agentes/novo`);
  await m.locator('#t-novo').waitFor();
  const outro = await caixa('#t-novo');
  console.log('título 390: ajustes', titulos[0], 'agentes/novo', `${outro.x},${outro.y}`);
  if (process.env.FOTOS) await m.screenshot({ path: join(process.env.FOTOS, '390-agentes-novo-comparar.png') });
  assert.equal(titulos[0], `${outro.x},${outro.y}`);
});

test('in English no Portuguese sentence left in tabs', sem, async (t) => {
  const p = await subir(t, { idioma: 'en' });
  for (const aba of ABAS) {
    await abrir(p, aba);
    const texto = await p.locator('.aj').innerText();
    const sobra = texto.split('\n').filter((l) => !/^(Agente|Avisos)$/.test(l) && /\b(você|não|agente|ligad[oa]|hoje|avisos|conta|senha)\b/i.test(l) && !/Finanças|Divulgação|Resumo|Resume o dia|Respondendo|Uma |celular|aparelho|Conectado|tempo esgotado|Rotinas/.test(l));
    assert.deepEqual(sobra, [], aba);
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `1440-en-${aba.replace('/', '-')}.png`) });
  }
  assert.deepEqual(p.erros, []);
});

// ---- "On this computer": only inside desktop app ----
const LOCAL = { local: true, onde: null, pasta: 'C:\\Users\\bruno\\Documents\\Revy', versao: '0.4.1', busca: true };
const linhasDe = (p) => p.locator('.aj-folha .aj-linha .aj-txt').evaluateAll((l) => l.map((x) => [...x.children].map((c) => c.textContent)));

test('This computer does not exist in browser, and its address falls to General', sem, async (t) => {
  const p = await subir(t, { hash: '#computador' });
  assert.equal(await p.locator('#aj-abas a[href="#computador"]').count(), 0);
  assert.equal(await p.locator('.aj-folha').getAttribute('data-aba'), 'geral');
});

test('local app: where it runs, folder and browser; each button asks only its action', sem, async (t) => {
  for (const [w, h, tema] of [[1440, 900, 'light'], [390, 844, 'dark']]) {
    const p = await subir(t, { largura: w, altura: h, tema, hash: '#computador', app: { aqui: LOCAL, respostas: { 'pasta': false } } });
    assert.deepEqual(await linhasDe(p), [['Abrir quando o computador ligar'], ['Onde os agentes rodam', 'Neste computador'], ['Pasta da Revy', LOCAL.pasta], ['Usar no navegador']]);
    if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `computador-${tema}-${w}.png`) });
    assert.ok(await largura(p) <= 0);
    // All aligned: buttons end on same edge, and texts start on same column.
    const medidas = await p.locator('.aj-folha .aj-linha').evaluateAll((l) => l.map((x) => [Math.round(x.querySelector('.aj-txt').getBoundingClientRect().left), Math.round(x.lastElementChild.getBoundingClientRect().right)]));
    assert.equal(new Set(medidas.map(String)).size, 1, JSON.stringify(medidas));
    const chave = p.getByRole('switch', { name: 'Abrir quando o computador ligar' });
    await chave.click(); assert.equal(await chave.getAttribute('aria-checked'), 'true');
    await p.getByRole('button', { name: 'Abrir no navegador' }).click();
    await p.getByRole('button', { name: 'Trocar de modo' }).click();
    await p.getByRole('button', { name: 'Abrir a pasta da Revy' }).click();
    await p.getByText('Não consegui abrir a pasta.').waitFor();
    assert.deepEqual(await p.evaluate(() => window.feitas), ['navegador', 'modo', 'pasta']);
    assert.deepEqual(p.erros, []);
  }
});

test('app linked to server: its address and swap, without folder; old app, only open with computer', sem, async (t) => {
  const p = await subir(t, { hash: '#computador', app: { aqui: { local: false, onde: 'brain.exemplo.com', pasta: null, versao: '0.4.1', busca: true } } });
  assert.deepEqual(await linhasDe(p), [['Abrir quando o computador ligar'], ['Onde os agentes rodam', 'brain.exemplo.com']]);
  const velho = await subir(t, { hash: '#computador', app: { antigo: true } });
  assert.deepEqual(await linhasDe(velho), [['Abrir quando o computador ligar']]);
  await abrir(velho, 'atualizacoes'); assert.equal(await velho.locator('.aj-folha .aj-linha').count(), 1);
});

test('app Updates shows its version, and checking says what it found', sem, async (t) => {
  const p = await subir(t, { hash: '#atualizacoes', app: { aqui: LOCAL, respostas: { atualizacao: 'O Revy Agents já está na versão mais nova (0.4.1).' } } });
  assert.deepEqual((await linhasDe(p))[0], ['Versão do app', '0.4.1']);
  if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, 'computador-versao.png') });
  await p.getByRole('button', { name: 'Procurar atualização' }).click();
  await p.getByText('já está na versão mais nova (0.4.1)').waitFor();
});

test('Follow main: off by default, on warns of unreleased versions, off offers going back, a failed save returns the switch', sem, async (t) => {
  const main = { pode: true, ligado: false, versao: { canal: 'main', commit: 'a41e9d2', data: '2026-12-29T22:12:00Z' } };
  const p = await subir(t, { hash: '#atualizacoes', app: { aqui: LOCAL, main } });
  const chave = p.getByRole('switch', { name: 'Seguir a main' });
  assert.equal(await chave.getAttribute('aria-checked'), 'false');
  await chave.click();
  await p.getByText('Você está numa versão ainda não liberada:').waitFor();
  assert.equal(await p.getByRole('switch', { name: 'Seguir a main' }).getAttribute('aria-checked'), 'true');
  assert.match(await p.locator('#aj-main code').textContent(), /main a41e9d2/);
  if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, 'seguir-main.png') });
  await p.getByRole('switch', { name: 'Seguir a main' }).click();
  await p.getByRole('button', { name: 'Voltar à liberada ao reiniciar' }).click();
  await p.getByText('Na próxima abertura o app usa a versão liberada.').waitFor();
  assert.deepEqual(await p.evaluate(() => window.feitas), ['voltar']);
  await p.evaluate(() => { window.falha = true; });
  await p.getByRole('switch', { name: 'Seguir a main' }).click();
  await p.getByText('Não deu para salvar: o app não respondeu.').waitFor();
  assert.equal(await p.getByRole('switch', { name: 'Seguir a main' }).getAttribute('aria-checked'), 'false');
  assert.deepEqual(p.erros, []);
  const fora = await subir(t, { hash: '#atualizacoes', app: { aqui: LOCAL, main: { ...main, pode: false } } });
  assert.equal(await fora.getByRole('switch', { name: 'Seguir a main' }).count(), 0, 'without the light updater, the line is not there');
});

// What the check (version-check.mjs) answers for each state, and what the screen says about it.
const BUILD = { commit: 'b1e6581c842d880d415e1261ae8a575d69330abf', date: '2026-10-03T12:00:00-03:00' };
const DOCKER = { kind: 'docker', command: 'ops/docker/update.sh' };
const VERSIONS = [
  ['current', BUILD, { state: 'current', ...DOCKER }, 'Você está na versão mais nova.', false],
  ['behind', BUILD, { state: 'behind', latest: '2026-12-27T22:33:35Z', ...DOCKER }, 'Saiu uma versão mais nova, de 27 de dez. de 2026.', true],
  ['offline', BUILD, { state: 'unavailable', reason: 'offline', ...DOCKER }, 'Não consegui conferir: o GitHub não respondeu.', false],
  ['refused', BUILD, { state: 'unavailable', reason: 'refused', ...DOCKER }, 'Não consegui conferir: o GitHub recusou o pedido', false],
  ['no-build', null, { state: 'unknown', reason: 'no-build', ...DOCKER }, 'Não dá para saber: esta instalação não guarda de que versão ela é.', true],
  ['not-published', BUILD, { state: 'unknown', reason: 'not-published', ...DOCKER }, 'Não dá para saber: a versão daqui não está entre as publicadas no GitHub.', false],
  ['no-release', BUILD, { state: 'unknown', reason: 'no-release', kind: 'local', command: 'node ops/operations/install.mjs --atualizar' }, 'Não dá para saber: ainda não há uma versão estável publicada.', false],
  ['checkout', BUILD, { state: 'behind', latest: '2026-12-27T22:33:35Z', kind: 'checkout', command: 'git pull' }, 'Saiu uma versão mais nova', true, 'Depois, pare o painel e abra de novo'],
  ['registry', BUILD, { state: 'behind', latest: '2026-12-27T22:33:35Z', ...DOCKER, kind: 'registry' }, 'Saiu uma versão mais nova', true, 'Monte e envie a nova'],
  ['registry-no-build', null, { state: 'unknown', reason: 'no-build', ...DOCKER, kind: 'registry' }, 'Não dá para saber: esta instalação não guarda de que versão ela é.', false, 'foi montada sem o REVY_COMMIT'],
  ['app', null, { state: 'unknown', reason: 'no-build', kind: 'app', command: null }, 'Não dá para saber por aqui: esta versão veio com o app e muda quando ele atualiza.', false],
];
for (const [name, build, answer, says, withCommand, also] of VERSIONS) {
  test(`dashboard version, ${name}: asks only on the click and says only what was confirmed`, sem, async (t) => {
    for (const [tema, largura, altura] of [['dark', 1440, 900], ['light', 390, 844]]) {
      let asked = 0;
      const p = await subir(t, { hash: '#atualizacoes', tema, largura, altura, version: { build: async () => build, check: async () => { asked++; return { build, ...answer }; } } });
      const page = () => p.locator('.aj-folha').innerText();
      assert.equal(asked, 0); assert.doesNotMatch(await page(), /mais nova|Quando sai uma nova/);
      if (build) assert.match(await page(), /Você está usando a b1e6581, de 3 de out\. de 2026\./);
      await p.getByRole('button', { name: 'Procurar versão nova' }).click();
      await p.locator('#aj-version').getByText(says).waitFor();
      assert.equal(asked, 1);
      if (also) await p.locator('#aj-version').getByText(also).waitFor();
      if (name !== 'current') assert.doesNotMatch(await p.locator('body').innerText(), /Você está na versão mais nova/);
      assert.deepEqual(await p.locator('#aj-version code').allTextContents(), withCommand ? [answer.command] : []);
      assert.ok(await p.evaluate(() => document.querySelector('.aj').scrollWidth <= document.querySelector('.aj').clientWidth));
      if (process.env.FOTOS) await p.screenshot({ path: join(process.env.FOTOS, `235-${name}-${tema}-${largura}.png`) });
      assert.deepEqual(p.erros, []);
    }
  });
}
