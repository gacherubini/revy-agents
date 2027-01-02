import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { criarServidor } from './server.mjs';
import { adicionarPessoa, salvarPessoa, salvarAgentesDaPessoa } from './people.mjs';
import { bancoDeTeste, semBanco } from '../../ops/tests/database-fixture.mjs';
import { writeTurns } from '../../ops/observability/reading-fixture.mjs';
import { definirSenha, lerSenhas } from '../../ops/people/password.mjs';
import { lerPessoas, remover } from '../../ops/people/person.mjs';
import { montarConfig } from '../../ops/agent/config.mjs';
import { arquivoAgentes, arquivoCrons, arquivoIntegracoes, arquivoPessoas, relativo } from '../../ops/common/paths.mjs';

const AGORA = Date.parse('2026-10-19T15:00:00Z');
async function fixture(t) {
 const raiz = await mkdtemp(join(tmpdir(), 'pessoas-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
 await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
 await writeFile(arquivoPessoas(raiz), JSON.stringify({
  gustavo: { dono: true, numero: '+5551900000009', telegram: { id: 1000000009 } },
  ana: { numero: '+5551900000001', telegram: { id: 1000000001 }, github: { usuario: 'SECRETO_EMAIL', id: 7, tokenId: 'SECRETO_TOKEN' }, liberado: [{ tool: 'linear__create_issue', modo: 'escrita', ate: '2026-10-18' }, { tool: 'linear__list_issues', modo: 'leitura' }] },
 }));
 await writeFile(arquivoIntegracoes(raiz), JSON.stringify({ linear: { url: 'https://mcp.linear.app/mcp', login: 'oauth', tools: ['list_issues'] } }));
 return raiz;
}
async function subir(t, raiz, extra = {}) {
 const sync = [];
 const s = criarServidor({ raiz, senha: 'x', agora: () => AGORA, sincronizar: a => { sync.push(a); return { status: 'ok' }; }, pausaSync: 0, ...extra });
 await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => s.close(r)));
 const url = `http://127.0.0.1:${s.address().port}`;
 const entrada = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'dono', senha: 'x' }) });
 const auth = { cookie: entrada.headers.get('set-cookie').split(';')[0] };
 const csrf = (await (await fetch(url + '/api/pessoas', { headers: auth })).json()).csrf;
 const post = (rota, corpo, h = { 'x-painel-csrf': csrf }) => fetch(url + rota, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', ...h }, body: JSON.stringify(corpo) });
 return { url, auth, post, sync };
}

test('People screen: session, csrf and origin; page with rail lit on People', async t => {
 const { url, auth, post } = await subir(t, await fixture(t));
 assert.equal((await fetch(url + '/api/pessoas')).status, 401);
 assert.equal((await post('/api/pessoas/salvar', {}, {})).status, 403);
 assert.equal((await post('/api/pessoas/salvar', {}, { 'x-painel-csrf': 'errado' })).status, 403);
 const html = await (await fetch(url + '/pessoas', { headers: auth })).text();
 assert.ok(html.includes('data-s="pessoas" aria-current="page"'));
 for (const a of ['/people.js', '/people.css']) assert.equal((await fetch(url + a, { headers: auth })).status, 200, a);
});

test('state: role, mark, exceptions with expiry and known tools, without number or token', async t => {
 const { url, auth } = await subir(t, await fixture(t));
 const d = await (await fetch(url + '/api/pessoas', { headers: auth })).json();
 assert.equal(d.hoje, '2026-10-19');
 assert.deepEqual(d.apps.map(a => [a.id, a.nome, a.tools]), [['linear:linear', 'Linear', ['linear__list_issues']]]);
 assert.deepEqual(d.pessoas.map(p => [p.id, p.papel, p.desenvolvedor, p.telegram]), [['ana', 'colaborador', false, true], ['gustavo', 'dono', false, true]]);
 assert.deepEqual(d.pessoas[0].liberado, [{ tool: 'linear__create_issue', modo: 'escrita', ate: '2026-10-18', vigente: false }, { tool: 'linear__list_issues', modo: 'leitura', ate: null, vigente: true }]);
 const texto = JSON.stringify(d);
 for (const segredo of ['SECRETO', '+5551', 'tokenId', 'usuario']) assert.ok(!texto.includes(segredo), segredo);
});

test('save writes role, mark and exceptions in config/pessoas.json and passes git', async t => {
 const raiz = await fixture(t); const { post, sync } = await subir(t, raiz);
 const r = await post('/api/pessoas/salvar', { pessoa: 'ana', papel: 'colaborador', desenvolvedor: true, liberado: [{ tool: ' linear__create_issue ', modo: 'escrita', ate: '2026-12-31' }, { tool: 'linear__list_issues', modo: 'leitura', ate: '' }] });
 assert.equal(r.status, 200);
 const d = await r.json();
 assert.equal(d.commit, 'ok');
 assert.equal(d.pessoa.desenvolvedor, true);
 assert.deepEqual(sync.map(s => s.apenas), [[relativo.pessoas]]);
 const gravado = JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8')).ana;
 assert.deepEqual(gravado.liberado, [{ tool: 'linear__create_issue', modo: 'escrita', ate: '2026-12-31' }, { tool: 'linear__list_issues', modo: 'leitura' }]);
 assert.equal(gravado.github.tokenId, 'SECRETO_TOKEN');
});

test('save refuses outsider, invalid exception and removing last owner, without writing', async t => {
 const raiz = await fixture(t); const { post, sync } = await subir(t, raiz);
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 const base = { papel: 'colaborador', desenvolvedor: false, liberado: [] };
 assert.equal((await post('/api/pessoas/salvar', { ...base, pessoa: 'bia' })).status, 404);
 assert.equal((await post('/api/pessoas/salvar', { ...base, pessoa: '../x' })).status, 404);
 const ruim = await post('/api/pessoas/salvar', { ...base, pessoa: 'ana', liberado: [{ tool: 'brain_gustavo__ler', modo: 'leitura' }] });
 assert.equal(ruim.status, 400);
 assert.match((await ruim.json()).erro, /não se libera por exceção/);
 assert.equal((await post('/api/pessoas/salvar', { ...base, pessoa: 'ana', liberado: [{ tool: 'linear__x', modo: 'tudo' }] })).status, 400);
 assert.equal((await post('/api/pessoas/salvar', { ...base, pessoa: 'gustavo' })).status, 400);
 assert.equal((await post('/api/pessoas/salvar', { ...base, pessoa: 'ana', desenvolvedor: 'sim' })).status, 400);
 assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes);
 assert.equal(sync.length, 0);
});

test('activity: per registered person and allowed period; English only touches our failure sentence; database down becomes 503', async t => {
 const raiz = await fixture(t), asked = [], items = [{ tipo: 'conversa', titulo: 'O modelo demorou demais.', erro: 'O modelo demorou demais.' }];
 const { url, auth } = await subir(t, raiz, { activity: async o => { asked.push(o); return items; } }), read = (q, h = auth) => fetch(url + '/api/pessoas/activity?' + q, { headers: h });
 assert.deepEqual((await (await read('pessoa=ana')).json()).items, items);
 const en = (await (await read('pessoa=ana&dias=30', { cookie: auth.cookie + '; painel_idioma=en' })).json()).items[0];
 assert.equal(en.titulo, 'O modelo demorou demais.', 'the title belongs to the person'); assert.notEqual(en.erro, en.titulo);
 assert.deepEqual(asked, [7, 30].map(days => ({ person: 'ana', days, now: AGORA })));
 assert.equal((await read('pessoa=bia')).status, 404);
 assert.equal((await read('pessoa=ana&dias=400')).status, 400);
 const fora = await subir(t, raiz, { activity: async () => { throw Object.assign(new Error('Banco fora do ar. Avise o Gustavo.'), { status: 503 }); } });
 const r = await fetch(fora.url + '/api/pessoas/activity?pessoa=ana', { headers: fora.auth });
 assert.equal(r.status, 503);
 assert.match((await r.json()).erro, /Banco fora do ar/);
});

test('activity: read from the database, with the name the routine has today', { skip: semBanco }, async t => {
 const raiz = await fixture(t), database = await bancoDeTeste(t, { migrado: true });
 await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { rotinas: true } }));
 await writeFile(arquivoCrons(raiz), JSON.stringify([{ id: 'posts', pessoa: 'ana', nome: 'Ideias de posts', horario: '0 9 * * *', mensagem: 'x', canal: 'whatsapp' }]));
 await writeTurns(database, [{ quando: new Date(AGORA - 36e5).toISOString(), canal: 'rotina', rotina: 'posts' }, { quando: new Date(AGORA - 72e5).toISOString(), canal: 'whatsapp' }]);
 const { url, auth } = await subir(t, raiz, { banco: async () => database });
 const { items } = await (await fetch(url + '/api/pessoas/activity?pessoa=ana', { headers: auth })).json();
 assert.deepEqual(items.map(i => [i.tipo, i.titulo]), [['rotina', 'Ideias de posts'], ['conversa', null]]);
});

test('adding by screen: name becomes unaccented profile, mobile with area code becomes +55, repeated refused', async t => {
 const raiz = await fixture(t); const { post, sync } = await subir(t, raiz);
 const r = await post('/api/pessoas/adicionar', { nome: 'Vanusa Moinhos', celular: '(51) 900000099' });
 assert.equal(r.status, 200); const d = await r.json();
 assert.equal(d.pessoa.id, 'vanusa-moinhos'); assert.equal(d.pessoa.nome, 'Vanusa Moinhos'); assert.equal(d.pessoa.papel, 'colaborador');
 const registro = JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8'));
 assert.equal(registro['vanusa-moinhos'].numero, '+5551900000099');
 assert.ok(sync.some(s => s.apenas?.includes(relativo.pessoas)));
 assert.equal((await post('/api/pessoas/adicionar', { nome: 'Vanusa Moinhos', celular: '51 98033 0000' })).status, 409);
 assert.equal((await post('/api/pessoas/adicionar', { nome: 'Enio', celular: '(51) 900000099' })).status, 400, 'celular de outra pessoa');
 assert.equal((await post('/api/pessoas/adicionar', { nome: 'Enio', celular: '123' })).status, 400);
 assert.equal((await post('/api/pessoas/adicionar', { nome: '  ', celular: '51980330000' })).status, 400);
});

test('my profile: session person name and photo; photo only png, jpg or webp', async t => {
 const raiz = await fixture(t); const { url, auth, post } = await subir(t, raiz);
 const p = await (await fetch(url + '/api/perfil', { headers: auth })).json();
 assert.deepEqual([p.id, p.nome, p.papel, p.foto], ['gustavo', 'Gustavo', 'dono', false]);
 assert.equal((await (await post('/api/perfil/salvar', { nome: 'Gustavo C.' })).json()).nome, 'Gustavo C.');
 assert.equal((await post('/api/perfil/salvar', { nome: '' })).status, 400);
 const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
 assert.equal((await (await post('/api/perfil/foto', { base64: png.toString('base64') })).json()).foto, true);
 const foto = await fetch(url + '/api/perfil/foto?pessoa=gustavo', { headers: auth });
 assert.equal(foto.headers.get('content-type'), 'image/png');
 assert.equal((await post('/api/perfil/foto', { base64: Buffer.from('GIF89a').toString('base64') })).status, 400);
 assert.equal((await (await post('/api/perfil/remover-foto', {})).json()).foto, false);
 assert.equal((await post('/api/perfil/senha', { atual: 'errada', nova: 'uma-senha-nova' })).status, 400);
 assert.equal((await (await fetch(url + '/api/pessoas', { headers: auth })).json()).pessoas.find(x => x.id === 'gustavo').nome, 'Gustavo C.');
});

test('delete skill and routine: only by POST with csrf; folder and SKILLS.md line leave', async t => {
 const raiz = await fixture(t);
 await mkdir(join(raiz, 'Skills/anotar'), { recursive: true }); await writeFile(join(raiz, 'Skills/anotar/SKILL.md'), '# anotar');
 await writeFile(join(raiz, 'SKILLS.md'), '| Skill | Quando |\n|---|---|\n| `anotar` | "anota" |\n| `lint` | saúde |\n');
 await writeFile(arquivoCrons(raiz), JSON.stringify([{ id: 'c1', pessoa: 'gustavo', horario: '0 9 * * 1', pedido: 'x' }]));
 const { post } = await subir(t, raiz);
 assert.equal((await post('/api/skills/remover', { skill: 'anotar' }, {})).status, 403);
 assert.equal((await post('/api/skills/remover', { skill: 'anotar' })).status, 200);
 assert.ok(!(await readFile(join(raiz, 'SKILLS.md'), 'utf8')).includes('anotar'));
 await assert.rejects(readFile(join(raiz, 'Skills/anotar/SKILL.md')));
 assert.equal((await post('/api/skills/remover', { skill: 'anotar' })).status, 404);
 assert.equal((await post('/api/rotinas/remover', { id: 'c1' })).status, 200);
 assert.deepEqual(JSON.parse(await readFile(arquivoCrons(raiz), 'utf8')), []);
 assert.equal((await post('/api/rotinas/remover', { id: 'c1' })).status, 404);
});

test('People screen: saving and adding erase nobody\'s timesheet', async t => {
 const raiz = await fixture(t);
 await writeFile(arquivoPessoas(raiz), JSON.stringify({
  gustavo: { dono: true },
  ana: { numero: '+5551900000001', timesheet: { usuario: 'u@x.com', id: '11111111-2222-4333-8444-555555555555', tokenId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }, timesheetAcoes: true, extra: { a: 1 } },
 }));
 salvarPessoa(raiz, { pessoa: 'ana', papel: 'colaborador', desenvolvedor: false, liberado: [] }, AGORA);
 adicionarPessoa(raiz, { nome: 'Bia', celular: '(51) 90000-0002' }, AGORA);
 assert.deepEqual(lerPessoas(raiz).ana.timesheet, { usuario: 'u@x.com', id: '11111111-2222-4333-8444-555555555555', tokenId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' });
 assert.equal(lerPessoas(raiz).ana.timesheetAcoes, true);
});

// Timesheet per person: login on sheet, token only in .env; restart and regenerate are mocks (nothing real restarts).
const UID = '11111111-2222-4333-8444-555555555555';
const ENV_TS = { TS_MCP_URL: 'https://ts.exemplo/mcp' };
async function comTimesheet(t, { env = ENV_TS, regenerar, reiniciar, envArquivo = '# chaves\nOUTRA=1\n' } = {}) {
 const raiz = await fixture(t);
 await writeFile(join(raiz, '.env'), envArquivo);
 await writeFile(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true, timesheet: { usuario: 'gustavo@x.com' } }, ana: { numero: '+5551900000001' } }));
 const chamadas = [];
 const s = await subir(t, raiz, { env, reiniciar: reiniciar ?? ((nomes, o) => { chamadas.push(['reiniciar', nomes, o.raiz]); return []; }), regenerarConfig: regenerar ?? (async () => { chamadas.push(['config']); }) });
 return { raiz, chamadas, ...s };
}

test('timesheet: login repeated on other person refused with 409, without writing or restarting', async t => {
 const { raiz, post, chamadas, sync } = await comTimesheet(t);
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'Gustavo@X.com', token: 'abc' });
 assert.equal(r.status, 409);
 assert.equal((await r.json()).erro, 'Esse login do timesheet já é de Gustavo.');
 assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes);
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\n');
 assert.deepEqual([chamadas, sync], [[], []]);
});

test('timesheet: writes login on record and token in .env, regenerates and restarts only when needed, only pessoas.json committed', async t => {
 const { raiz, post, chamadas, sync } = await comTimesheet(t);
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'segredo-123' });
 assert.equal(r.status, 200);
 const d = await r.json();
 assert.equal(d.commit, 'ok');
 assert.deepEqual(d.pessoa.timesheet, { usuario: 'ana@x.com' });
 assert.equal(d.pessoa.tokenSalvo, true);
 assert.ok(!JSON.stringify(d).includes('segredo-123'));
 assert.deepEqual(chamadas, [['config'], ['reiniciar', ['gateway'], raiz]]);
 assert.deepEqual(sync.map(s => s.apenas), [[relativo.pessoas]]);
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\nTS_TOKEN_ANA=segredo-123\n');
 const ficha = JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8')).ana;
 assert.deepEqual(ficha.timesheet, { usuario: 'ana@x.com' });
 assert.ok(!JSON.stringify(ficha).includes('segredo-123'));
 // new token: rewrites line and restarts, without regenerate (server already existed)
 chamadas.length = 0;
 await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'novo' });
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\nTS_TOKEN_ANA=novo\n');
 assert.deepEqual(chamadas.map(c => c[0]), ['reiniciar']);
 // without token the .env one stays, and nothing reaches config: neither regenerates nor restarts
 chamadas.length = 0;
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com' })).status, 200);
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', timesheetAcoes: true })).status, 200);
 assert.equal(lerPessoas(raiz).ana.timesheetAcoes, true);
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\nTS_TOKEN_ANA=novo\n');
 assert.deepEqual(chamadas, []);
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'nao-e-email' })).status, 400);
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', id: 'x' })).status, 400);
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', id: UID })).status, 200);
 assert.equal(lerPessoas(raiz).ana.timesheet.id, UID);
 assert.deepEqual(chamadas, []);
});

test('timesheet: no token in .env nor request gives 400, nothing written', async t => {
 const { raiz, post, chamadas } = await comTimesheet(t);
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com' });
 assert.equal(r.status, 400);
 assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes);
 assert.deepEqual(chamadas, []);
});

test('timesheet: token with .env-safe characters only; rest 400 "Token inválido."', async t => {
 const { raiz, post, chamadas } = await comTimesheet(t);
 for (const ruim of ['a b', 'a$(x)', 'a"b', "a'b", 'a;b', 'a`b`', 'a\\b', 'a#b', 'x'.repeat(2001)]) {
  const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: ruim });
  assert.equal(r.status, 400, ruim);
  assert.equal((await r.json()).erro, 'Token inválido.');
 }
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\n');
 assert.deepEqual(chamadas, []);
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'aB3._~+/=-' })).status, 200);
});

test('timesheet: changing login asks new token; token equal to another person\'s gives 409', async t => {
 const { raiz, post } = await comTimesheet(t, { envArquivo: 'TS_TOKEN_GUSTAVO=igual-1\n' });
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'igual-1' })).status, 409);
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 't-ana' })).status, 200);
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'outra@x.com' });
 assert.equal(r.status, 400);
 assert.equal(lerPessoas(raiz).ana.timesheet.usuario, 'ana@x.com');
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'outra@x.com', token: 't-ana-2' })).status, 200);
 assert.equal(lerPessoas(raiz).ana.timesheet.usuario, 'outra@x.com');
});

test('timesheet: without TS_MCP_URL route gives 409 and nothing changes', async t => {
 const { raiz, post, chamadas } = await comTimesheet(t, { env: {} });
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 assert.equal((await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'x1' })).status, 409);
 assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes);
 assert.deepEqual(chamadas, []);
});

test('timesheet: usuario null removes login, token and timesheetAcoes', async t => {
 const { raiz, post, chamadas } = await comTimesheet(t);
 await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'x1', timesheetAcoes: true });
 assert.equal(lerPessoas(raiz).ana.timesheetAcoes, true);
 chamadas.length = 0;
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: null });
 assert.equal(r.status, 200);
 assert.equal(lerPessoas(raiz).ana.timesheet, undefined);
 assert.equal(lerPessoas(raiz).ana.timesheetAcoes, undefined);
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\n');
 assert.deepEqual(chamadas.map(c => c[0]), ['config', 'reiniciar']);
});

test('timesheet: gateway refuses config, so record and .env return, regenerates again, 500, no restart or commit', async t => {
 const chamadas = [];
 let falhar = true;
 const { raiz, post, sync } = await comTimesheet(t, {
  envArquivo: '# chaves\nOUTRA=1\nTS_TOKEN_ANA=antigo-1\n',
  regenerar: async () => { chamadas.push('config'); if (falhar) { falhar = false; throw new Error('config não passou'); } },
  reiniciar: () => { chamadas.push('reiniciar'); return []; },
 });
 await writeFile(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: { numero: '+5551900000001' } }));
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'segredo-9' });
 assert.equal(r.status, 500);
 assert.equal((await r.json()).erro, 'O gateway recusou a mudança; nada foi salvo.');
 assert.deepEqual(chamadas, ['config', 'config'], 'regenera de novo, sem reiniciar');
 assert.deepEqual(sync, [], 'não commita');
 assert.deepEqual(lerPessoas(raiz), JSON.parse(antes));
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\nTS_TOKEN_ANA=antigo-1\n');
});

test('timesheet: failure without old token removes written .env line', async t => {
 const { raiz, post } = await comTimesheet(t, { regenerar: async () => { throw new Error('não passou'); } });
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'segredo-9' });
 assert.equal(r.status, 500);
 assert.equal(lerPessoas(raiz).ana.timesheet, undefined);
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\n');
});

test('timesheet: restart not coming up becomes notice, not "salvo"', async t => {
 const { post } = await comTimesheet(t, { reiniciar: () => [{ nome: 'gateway', mortos: [], subiu: false }] });
 const r = await post('/api/pessoas/timesheet', { pessoa: 'ana', usuario: 'ana@x.com', token: 'segredo-1' });
 assert.equal(r.status, 200);
 assert.match((await r.json()).aviso, /gateway não subiu/);
});

test('timesheet: tokenSalvo comes from .env variable, never value', async t => {
 const { auth, url } = await comTimesheet(t, { envArquivo: 'TS_TOKEN_ANA=segredo-x\n' });
 const j = await (await fetch(url + '/api/pessoas', { headers: auth })).json();
 assert.equal(j.pessoas.find(x => x.id === 'ana').tokenSalvo, true);
 assert.equal(j.pessoas.find(x => x.id === 'gustavo').tokenSalvo, false);
 assert.ok(!JSON.stringify(j).includes('segredo-x'));
});

test('timesheet: non-owner refused, nothing written or restarted', async t => {
 const raiz = await fixture(t);
 await writeFile(join(raiz, '.env'), '# chaves\nOUTRA=1\n');
 const inicial = { gustavo: { dono: true }, ana: { dono: true, numero: '+5551900000001' }, bia: { numero: '+5551900000002' } };
 await writeFile(arquivoPessoas(raiz), JSON.stringify(inicial));
 const chamadas = [];
 const { url, sync } = await subir(t, raiz, { env: ENV_TS, reiniciar: () => { chamadas.push('reiniciar'); return []; }, regenerarConfig: async () => { chamadas.push('config'); } });
 definirSenha(raiz, 'ana', 'senha-da-ana-123'); // after start: with per-person password login 'dono' stops counting
 const entrada = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
 const cookie = entrada.headers.get('set-cookie').split(';')[0];
 const csrf = (await (await fetch(url + '/api/pessoas', { headers: { cookie } })).json()).csrf;
 await writeFile(arquivoPessoas(raiz), JSON.stringify({ ...inicial, ana: { numero: '+5551900000001' } })); // ana loses role with session open
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 const r = await fetch(url + '/api/pessoas/timesheet', { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify({ pessoa: 'bia', usuario: 'bia@x.com', token: 'segredo-1' }) });
 assert.equal(r.status, 401);
 assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes);
 assert.equal(await readFile(join(raiz, '.env'), 'utf8'), '# chaves\nOUTRA=1\n');
 assert.deepEqual([chamadas, sync], [[], []]);
});

test('Composio apps come from stored toolkit, custom_* ones too', async t => {
  const { estadoPessoas } = await import('./people.mjs');
  const raiz = await mkdtemp(join(tmpdir(), 'apps-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true });
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  await writeFile(arquivoIntegracoes(raiz), JSON.stringify({ composio: { ativa: true, modo: 'leitura', url: '${COMPOSIO_MCP_URL}', toolkits: { custom_rd_station_crm: ['CUSTOM_RD_STATION_CRM_DEALS_LIST'], gmail: ['GMAIL_FETCH_EMAILS'] } } }));
  const apps = estadoPessoas(raiz).apps;
  assert.deepEqual(apps.map(a => [a.id, a.nome, a.tools]), [['composio:gmail', 'Gmail', ['composio__GMAIL_FETCH_EMAILS']], ['composio:custom_rd_station_crm', 'RD Station CRM', ['composio__CUSTOM_RD_STATION_CRM_DEALS_LIST']]]);
});

test('people on: exception list offers no Composio apps', async t => {
  const { estadoPessoas } = await import('./people.mjs');
  const raiz = await mkdtemp(join(tmpdir(), 'apps-lig-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true });
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { pessoas: true } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  await writeFile(arquivoIntegracoes(raiz), JSON.stringify({ composio: { ativa: true, modo: 'leitura', url: '${COMPOSIO_MCP_URL}', toolkits: { gmail: ['GMAIL_FETCH_EMAILS'] } }, linear: { url: 'https://mcp.linear.app/mcp', login: 'oauth', tools: ['list_issues'] } }));
  assert.deepEqual(estadoPessoas(raiz, AGORA).apps.map(a => a.id), ['linear:linear']);
  await rm(join(raiz, 'config', 'cliente.json'));
  assert.deepEqual(estadoPessoas(raiz, AGORA).apps.map(a => a.id), ['composio:gmail', 'linear:linear']);
});

// /api/estado (owner only): with WhatsApp channel active each person says if has valid number; without, no new key.
async function estadoComModulos(t, modulos) {
 const raiz = await mkdtemp(join(tmpdir(), 'pessoas-zap-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
 await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
 await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true }, bia: { numero: '+5551900000002' }, caio: { numero: 'sem-formato' } }));
 await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos }));
 const pronto = async () => ({ json: async () => ({ ready: true, failing: [] }) });
 const { url, auth } = await subir(t, raiz, { buscar: pronto });
 return (await (await fetch(url + '/api/estado', { headers: auth })).json()).pessoas;
}

test('/api/estado: person gains whatsapp only with channel active', async t => {
 for (const modulos of [{}, { whatsapp: false }]) {
  const pessoas = await estadoComModulos(t, modulos);
  assert.deepEqual(pessoas.map(p => p.id), ['ana', 'bia', 'caio']);
  for (const p of pessoas) assert.ok(!('whatsapp' in p), JSON.stringify(p));
 }
 const ativo = await estadoComModulos(t, { whatsapp: true });
 assert.deepEqual(ativo.map(p => [p.id, p.whatsapp]), [['ana', false], ['bia', true], ['caio', false]]);
 assert.ok(!JSON.stringify(ativo).includes('+5551'), 'o número não sai no /api/estado');
});

// /api/pessoas is what sheet reads: same rule as /api/estado, and number never leaves.
test('/api/pessoas: person gains whatsapp only with channel active, read each request', async t => {
 const raiz = await mkdtemp(join(tmpdir(), 'pessoas-zap-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
 await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
 await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true }, bia: { numero: '+5551900000002' }, caio: { numero: 'sem-formato' } }));
 const { url, auth } = await subir(t, raiz);
 const ler = async () => (await (await fetch(url + '/api/pessoas', { headers: auth })).json()).pessoas;
 for (const modulos of [{}, { whatsapp: false }]) {
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos }));
  for (const p of await ler()) assert.ok(!('whatsapp' in p), JSON.stringify(p));
 }
 await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { whatsapp: true } }));
 const ativo = await ler();
 assert.deepEqual(ativo.map(p => [p.id, p.whatsapp]), [['ana', false], ['bia', true], ['caio', false]]);
 assert.ok(!JSON.stringify(ativo).includes('+5551'));
});

test('/api/pessoas: without module no new key; with it, telegramMultipessoa and telegramEditavel, without id', async t => {
  const raiz = await fixture(t); const { url, auth } = await subir(t, raiz);
  const ler = async () => (await (await fetch(url + '/api/pessoas', { headers: auth })).json());
  const sem = await ler();
  assert.ok(!('telegramMultipessoa' in sem)); for (const p of sem.pessoas) assert.ok(!('telegramEditavel' in p));
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true } }));
  const com = await ler();
  assert.equal(com.telegramMultipessoa, true);
  assert.deepEqual(com.pessoas.map(p => [p.id, p.telegramEditavel]), [['ana', true], ['gustavo', false]]);
  assert.ok(!JSON.stringify(com).includes('1000000001'));
});
test('/api/pessoas/telegram: off 404 before csrf; on writes, swaps and removes, regenerates and passes git', async t => {
  const raiz = await fixture(t); let n = 0; const { post, sync } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id: '990000000002' }, {})).status, 404);
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true, telegramAgentes: true } }));
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id: '990000000002' }, {})).status, 403);
  const r = await post('/api/pessoas/telegram', { pessoa: 'ana', id: '990000000002' });
  assert.equal(r.status, 200); assert.equal((await r.json()).pessoa.telegram, true);
  assert.equal(lerPessoas(raiz).ana.telegram.id, 990000000002);
  assert.deepEqual(sync.map(s => s.apenas), [[relativo.pessoas]]);
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id: null })).status, 200);
  assert.equal(lerPessoas(raiz).ana.telegram, undefined);
  assert.equal(n, 2);
});
test('/api/pessoas/telegram without telegramAgentes module: writes as before, no new config', async t => {
  const raiz = await fixture(t); let n = 0; const { post } = await subir(t, raiz, { regenerarConfig: async () => { n++; throw new Error('não deveria rodar'); } });
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true } }));
  const r = await post('/api/pessoas/telegram', { pessoa: 'ana', id: '990000000002' });
  assert.equal(r.status, 200); assert.equal((await r.json()).pessoa.telegram, true);
  assert.equal(lerPessoas(raiz).ana.telegram.id, 990000000002);
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id: null })).status, 200);
  assert.equal(lerPessoas(raiz).ana.telegram, undefined);
  assert.equal(n, 0);
});
test('/api/pessoas/telegram with gateway refusing: previous id returns and config regenerated', async t => {
  const raiz = await fixture(t); let n = 0;
  const { post } = await subir(t, raiz, { regenerarConfig: async () => { if (++n === 1) throw new Error('não'); } });
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true, telegramAgentes: true } }));
  const antes = await readFile(arquivoPessoas(raiz), 'utf8');
  const r = await post('/api/pessoas/telegram', { pessoa: 'ana', id: '990000000002' });
  assert.equal(r.status, 500); assert.equal((await r.json()).erro, 'O gateway recusou a mudança; nada foi salvo.');
  assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes); assert.equal(n, 2);
});
test('/api/pessoas/telegram with gateway refusing: what other screen wrote meanwhile stays', async t => {
  const raiz = await fixture(t);
  const regenerarConfig = async () => { const p = JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8')); if (p.ana.desenvolvedor) return; p.ana.desenvolvedor = true; await writeFile(arquivoPessoas(raiz), JSON.stringify(p)); throw new Error('não'); };
  const { post } = await subir(t, raiz, { regenerarConfig });
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true, telegramAgentes: true } }));
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id: null })).status, 500);
  const ana = lerPessoas(raiz).ana;
  assert.equal(ana.desenvolvedor, true); assert.equal(ana.telegram.id, 1000000001);
});
test('saving role or release with module: returned person still carries telegramEditavel', async t => {
  const raiz = await fixture(t); const { post } = await subir(t, raiz);
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true } }));
  const d = await (await post('/api/pessoas/salvar', { pessoa: 'ana', papel: 'colaborador', desenvolvedor: false, liberado: [] })).json();
  assert.equal(d.pessoa.telegramEditavel, true);
  const g = await (await post('/api/pessoas/salvar', { pessoa: 'gustavo', papel: 'dono', desenvolvedor: false, liberado: [] })).json();
  assert.equal(g.pessoa.telegramEditavel, false);
});
test('/api/pessoas/telegram refuses without writing: bot owner, other\'s id, crooked id, outsider', async t => {
  const raiz = await fixture(t); let n = 0; const { post } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos: { telegramMultipessoa: true, telegramAgentes: true } }));
  const antes = await readFile(arquivoPessoas(raiz), 'utf8');
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'gustavo', id: '990000000009' })).status, 400);
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id: '1000000009' })).status, 409);
  for (const id of ['@ana', '-5', '1.5', '', '007', '1234567890123456', 990000000002]) assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ana', id })).status, 400, String(id));
  assert.equal((await post('/api/pessoas/telegram', { pessoa: 'ze', id: '990000000005' })).status, 404);
  assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes); assert.equal(n, 0);
});

// Each person's agents (delivery 6): writes, regenerates and reverts if gateway refuses.
async function comAgentes(t) {
 const raiz = await fixture(t);
 const ag = { nome: 'Finanças', personagem: 'financas', faz: 'x', instrucoes: '', modelo: 'claude', contas: [], criadoEm: '2026-12-01T00:00:00.000Z' };
 await writeFile(arquivoAgentes(raiz), JSON.stringify({ agentes: { financas: ag, agenda: { ...ag, nome: 'Agenda', personagem: 'agenda' } } }));
 return raiz;
}

test('salvarAgentesDaPessoa writes list and regenerates config', async t => {
 const raiz = await comAgentes(t); let n = 0;
 const r = await salvarAgentesDaPessoa({ raiz, pessoa: 'ana', agentes: ['financas'], regenerar: async () => { n++; } });
 assert.equal(n, 1);
 assert.deepEqual(lerPessoas(raiz).ana.agentes, ['financas']);
 assert.deepEqual(r.pessoa.agentes, ['financas']); assert.deepEqual(r.mexidos, [relativo.pessoas]);
});

test('gateway refused access: config/pessoas.json returns byte for byte and config regenerated', async t => {
 const raiz = await comAgentes(t), antes = await readFile(arquivoPessoas(raiz), 'utf8'); let n = 0;
 await assert.rejects(salvarAgentesDaPessoa({ raiz, pessoa: 'ana', agentes: ['financas'], regenerar: async () => { n++; throw new Error('não'); } }),
  e => e.status === 500 && e.message === 'O gateway recusou a mudança; nada foi salvo.');
 assert.equal(n, 2);
 assert.deepEqual(JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8')), JSON.parse(antes));
});

test('gateway refused access: what other screen wrote meanwhile stays', async t => {
 const raiz = await comAgentes(t);
 const regenerar = async () => { const p = JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8')); p.ana.desenvolvedor = true; await writeFile(arquivoPessoas(raiz), JSON.stringify(p)); throw new Error('não'); };
 await assert.rejects(salvarAgentesDaPessoa({ raiz, pessoa: 'ana', agentes: ['financas'], regenerar }), e => e.status === 500);
 const ana = lerPessoas(raiz).ana;
 assert.equal(ana.desenvolvedor, true); assert.equal(ana.agentes, undefined);
});

test('POST /api/pessoas/agentes: missing person 404, owner writes and regenerates', async t => {
 const raiz = await comAgentes(t); let n = 0;
 const { post } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
 assert.equal((await post('/api/pessoas/agentes', { pessoa: 'zé', agentes: [] })).status, 404);
 const ok = await post('/api/pessoas/agentes', { pessoa: 'ana', agentes: ['financas'] });
 assert.equal(ok.status, 200); assert.deepEqual((await ok.json()).pessoa.agentes, ['financas']); assert.equal(n, 1);
 assert.deepEqual(lerPessoas(raiz).ana.agentes, ['financas']);
});

test('owner access: 400; missing person: 404; wrong format: 400', async t => {
 const raiz = await comAgentes(t), regenerar = async () => {};
 await assert.rejects(salvarAgentesDaPessoa({ raiz, pessoa: 'gustavo', agentes: 'todos', regenerar }), e => e.status === 400 && e.message === 'O dono usa todos os agentes.');
 await assert.rejects(salvarAgentesDaPessoa({ raiz, pessoa: 'zé', agentes: [], regenerar }), e => e.status === 404);
 await assert.rejects(salvarAgentesDaPessoa({ raiz, pessoa: 'ana', agentes: 'financas', regenerar }), e => e.status === 400);
 await assert.rejects(salvarAgentesDaPessoa({ raiz, pessoa: 'ana', agentes: [1], regenerar }), e => e.status === 400);
});

// ---- One owner per installation, team accounts and "act without approval" (11 Dec 2026) ----
async function comContasDaEquipe(t) {
 const raiz = await fixture(t);
 const ag = { nome: 'Finanças', personagem: 'financas', faz: 'x', instrucoes: '', modelo: 'claude', contas: ['ca_equipe', 'ca_minha', 'timesheet'], criadoEm: '2026-12-01T00:00:00.000Z' };
 await writeFile(arquivoAgentes(raiz), JSON.stringify({ agentes: { financas: ag } }));
 await writeFile(join(raiz, 'config', 'composio-contas.json'), JSON.stringify({ migrado: true, pendentes: [], contas: {
  ca_equipe: { toolkit: 'gmail', dona: 'empresa', apelido: 'Equipe' }, ca_outra: { toolkit: 'notion', dona: 'empresa', apelido: 'Notion' }, ca_minha: { toolkit: 'gmail', dona: 'gustavo', apelido: 'Minha' },
 } }));
 const pessoas = JSON.parse(await readFile(arquivoPessoas(raiz), 'utf8'));
 await writeFile(arquivoPessoas(raiz), JSON.stringify({ ...pessoas, ana: { ...pessoas.ana, agentes: ['financas'] } }));
 return raiz;
}

test('save refuses second owner with sentence, without writing', async t => {
 const raiz = await fixture(t); const { post } = await subir(t, raiz);
 const antes = await readFile(arquivoPessoas(raiz), 'utf8');
 const r = await post('/api/pessoas/salvar', { pessoa: 'ana', papel: 'dono', desenvolvedor: false, liberado: [] });
 assert.equal(r.status, 400);
 assert.match((await r.json()).erro, /^Esta instalação já tem um dono \(gustavo\)\. Só pode haver um\.$/);
 assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), antes);
});

test('state: collaborator brings team accounts of their agents (no record list) and agirSemAprovacao; owner null', async t => {
 const { url, auth } = await subir(t, await comContasDaEquipe(t));
 const d = await (await fetch(url + '/api/pessoas', { headers: auth })).json();
 const ana = d.pessoas.find(p => p.id === 'ana'), dono = d.pessoas.find(p => p.id === 'gustavo');
 assert.deepEqual([ana.contas, ana.agirSemAprovacao], [['ca_equipe'], false]);
 assert.equal(dono.contas, null);
});

test('save writes contas (team only) and agirSemAprovacao; [] explicit; absent stay', async t => {
 const raiz = await comContasDaEquipe(t); const { post } = await subir(t, raiz);
 const base = { pessoa: 'ana', papel: 'colaborador', desenvolvedor: false, liberado: [] };
 const r = await post('/api/pessoas/salvar', { ...base, contas: ['ca_outra', 'ca_minha', 'ca_sumida', 'ca_equipe'], agirSemAprovacao: true });
 assert.equal(r.status, 200);
 const d = await r.json();
 assert.deepEqual([d.pessoa.contas, d.pessoa.agirSemAprovacao], [['ca_equipe', 'ca_outra'], true]);
 assert.deepEqual([lerPessoas(raiz).ana.contas, lerPessoas(raiz).ana.agirSemAprovacao], [['ca_equipe', 'ca_outra'], true]);
 assert.equal((await post('/api/pessoas/salvar', base)).status, 200);
 assert.deepEqual([lerPessoas(raiz).ana.contas, lerPessoas(raiz).ana.agirSemAprovacao], [['ca_equipe', 'ca_outra'], true]);
 assert.equal((await post('/api/pessoas/salvar', { ...base, contas: [], agirSemAprovacao: false })).status, 200);
 assert.deepEqual(lerPessoas(raiz).ana.contas, []);
 assert.equal(lerPessoas(raiz).ana.agirSemAprovacao, undefined);
 for (const ruim of [{ contas: 'todas' }, { contas: [1] }, { agirSemAprovacao: 'sim' }]) assert.equal((await post('/api/pessoas/salvar', { ...base, ...ruim })).status, 400, JSON.stringify(ruim));
});

test('/api/pessoas/pedidos: owner reads what collaborator confirmed alone, but does not decide', async t => {
 const { registroEmMemoria, avaliarChamada } = await import('../../ops/approval/approval.mjs');
 const raiz = await fixture(t), aprovacoes = registroEmMemoria();
 const pessoas = { gustavo: { dono: true }, ana: { agirSemAprovacao: true } };
 const envio = { toolName: 'composio_ana--financas__GMAIL_SEND_EMAIL', params: { recipient_email: 'x@y.com', subject: 'Oi' } };
 const r = await avaliarChamada(aprovacoes, { entrada: 'ana--financas', pessoas, agentes: {}, chamada: { chave: 'k', sessao: 's', ...envio } }, AGORA - 60_000);
 await avaliarChamada(aprovacoes, { entrada: 'gustavo', pessoas, agentes: {}, chamada: { chave: 'k2', sessao: 's', ...envio } }, AGORA - 30_000);
 const { url, auth, post } = await subir(t, raiz, { aprovacoes });
 const d = await (await fetch(url + '/api/pessoas/pedidos?pessoa=ana', { headers: auth })).json();
 assert.deepEqual(d.pedidos.map(p => [p.id, p.agente, p.estado]), [[r.aprovacao.id, 'financas', 'pendente']]);
 assert.equal(JSON.stringify(d).includes('"chave"'), false);
 assert.deepEqual((await (await fetch(url + '/api/pessoas/pedidos?pessoa=gustavo', { headers: auth })).json()).pedidos, []);
 assert.equal((await fetch(url + '/api/pessoas/pedidos?pessoa=ze', { headers: auth })).status, 404);
 const decide = await post('/api/aprovacoes/decidir', { id: r.aprovacao.id, decisao: 'aceitar' });
 assert.equal(decide.status, 409);
 assert.equal((await decide.json()).erro, 'Pedido não encontrado.');
 assert.equal((await aprovacoes.ler(r.aprovacao.id)).estado, 'pendente');
 const fora = await subir(t, raiz, { aprovacoes: { listar: async () => { throw new Error('banco fora'); } } });
 assert.equal((await fetch(fora.url + '/api/pessoas/pedidos?pessoa=ana', { headers: fora.auth })).status, 503);
});

test('changing password on profile disconnects person\'s other devices and keeps this one', async t => {
 const raiz = await fixture(t); const { url, auth: antigo } = await subir(t, raiz);
 definirSenha(raiz, 'gustavo', 'senha-velha-123');
 const entrar = async (senha) => { const r = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'gustavo', senha }) }); return { cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' }; };
 const estado = async (auth) => (await fetch(url + '/api/perfil', { headers: auth })).status;
 const pc = await entrar('senha-velha-123'), celular = await entrar('senha-velha-123');
 assert.deepEqual([await estado(antigo), await estado(pc), await estado(celular)], [401, 200, 200], 'o login antigo cai quando a pessoa ganha senha');
 const csrf = (await (await fetch(url + '/api/pessoas', { headers: pc })).json()).csrf;
 const troca = (atual) => fetch(url + '/api/perfil/senha', { method: 'POST', headers: { ...pc, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify({ atual, nova: 'senha-nova-1234' }) });
 assert.equal((await troca('errada')).status, 400);
 assert.equal(await estado(celular), 200, 'senha atual errada não derruba ninguém');
 assert.equal((await troca('senha-velha-123')).status, 200);
 assert.deepEqual([await estado(pc), await estado(celular), await estado(await entrar('senha-nova-1234'))], [200, 401, 200]);
 definirSenha(raiz, 'gustavo', 'senha-do-terminal-1');
 assert.equal(await estado(pc), 401, 'trocada no terminal, todas caem');
});

test('old login: who creates first password stays as person, next change drops them; new PAINEL_SENHA drops too', async t => {
 const raiz = await fixture(t); const { url, auth, post } = await subir(t, raiz);
 const estado = async (base) => (await fetch(base + '/api/perfil', { headers: auth })).status;
 const outro = async (senha) => { const s = criarServidor({ raiz, senha, agora: () => AGORA }); await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => s.close(r))); return `http://127.0.0.1:${s.address().port}`; };
 assert.equal(await estado(await outro('x')), 200, 'reiniciar com a mesma senha não derruba');
 assert.equal(await estado(await outro('y')), 401);
 assert.equal((await post('/api/perfil/senha', { atual: 'x', nova: 'primeira-senha-1' })).status, 200);
 assert.equal(await estado(url), 200);
 definirSenha(raiz, 'gustavo', 'senha-do-terminal-1');
 assert.equal(await estado(url), 401);
});

test('removed person: password leaves and session falls', async t => {
 const raiz = await fixture(t); const { url } = await subir(t, raiz);
 definirSenha(raiz, 'gustavo', 'senha-do-gustavo');
 const r = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'gustavo', senha: 'senha-do-gustavo' }) });
 const headers = { cookie: r.headers.get('set-cookie').split(';')[0] };
 assert.equal((await fetch(url + '/api/perfil', { headers })).status, 200);
 remover(raiz, { pessoa: 'gustavo' });
 assert.equal((await fetch(url + '/api/perfil', { headers })).status, 401);
});

// The WhatsApp allowlist the gateway would get from the registry as it is now.
const allowed = (raiz) => montarConfig(lerPessoas(raiz), {}, undefined, {}, AGORA, false, {}, [], { whatsapp: true }).channels.whatsapp.allowFrom;
test('/api/pessoas/edit: new number gets in on WhatsApp and the old one is out; screen only gets the last 4 digits', async t => {
  const raiz = await fixture(t), seen = []; const { url, auth, post, sync } = await subir(t, raiz, { regenerarConfig: async () => { seen.push(allowed(raiz)); } });
  assert.ok(allowed(raiz).includes('+5551900000001'));
  const r = await post('/api/pessoas/edit', { pessoa: 'ana', nome: ' Ana Lima ', celular: '(51) 98000-1234' });
  assert.equal(r.status, 200);
  const text = await r.text(), d = JSON.parse(text);
  assert.deepEqual([d.pessoa.id, d.pessoa.nome, d.pessoa.phoneEnd, d.commit], ['ana', 'Ana Lima', '1234', 'ok']);
  assert.equal(seen.length, 1, 'config asked for once');
  assert.ok(seen[0].includes('+5551980001234')); assert.ok(!seen[0].includes('+5551900000001'));
  const ana = lerPessoas(raiz).ana;
  assert.deepEqual([ana.numero, ana.telegram.id, ana.github.tokenId, ana.liberado.length], ['+5551980001234', 1000000001, 'SECRETO_TOKEN', 2]);
  assert.deepEqual(sync.map(s => s.apenas), [[relativo.pessoas, relativo.perfis + '/']]);
  const list = await (await fetch(url + '/api/pessoas', { headers: auth })).text();
  for (const answer of [text, list]) assert.ok(!answer.includes('5198000'), 'whole number never goes out');
  assert.deepEqual(JSON.parse(list).pessoas.map(p => [p.id, p.phoneEnd]), [['ana', '1234'], ['gustavo', '0009']]);
});
test('/api/pessoas/edit: empty phone keeps the saved one and does not touch the gateway', async t => {
  const raiz = await fixture(t); let n = 0; const { post } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
  const before = await readFile(arquivoPessoas(raiz), 'utf8');
  for (const celular of ['', '  ', undefined, '51 90000-0001']) assert.equal((await post('/api/pessoas/edit', { pessoa: 'ana', nome: 'Aninha', celular })).status, 200, String(celular));
  assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), before);
  assert.equal(n, 0);
});
test('/api/pessoas/edit refuses without writing: outsider, empty name, bad phone, another\'s phone', async t => {
  const raiz = await fixture(t); let n = 0; const { url, auth, post, sync } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
  const before = await readFile(arquivoPessoas(raiz), 'utf8');
  const ok = { pessoa: 'ana', nome: 'Outra', celular: '51980001234' };
  assert.equal((await post('/api/pessoas/edit', ok, {})).status, 403, 'without csrf');
  assert.equal((await post('/api/pessoas/edit', { ...ok, pessoa: 'bia' })).status, 404);
  assert.equal((await post('/api/pessoas/edit', { ...ok, nome: ' ' })).status, 400);
  assert.equal((await post('/api/pessoas/edit', { ...ok, celular: '123' })).status, 400);
  const taken = await post('/api/pessoas/edit', { ...ok, celular: '51 90000-0009' });
  assert.deepEqual([taken.status, (await taken.json()).erro], [409, 'Este celular já é de gustavo']);
  assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), before);
  assert.equal((await (await fetch(url + '/api/pessoas', { headers: auth })).json()).pessoas[0].nome, 'Ana');
  assert.deepEqual([n, sync.length], [0, 0]);
});
test('/api/pessoas/edit with gateway refusing: old number and name stay, and so does what another screen wrote', async t => {
  const raiz = await fixture(t); let n = 0;
  const regenerarConfig = async () => { if (++n > 1) return; const p = lerPessoas(raiz); p.ana.desenvolvedor = true; await writeFile(arquivoPessoas(raiz), JSON.stringify(p)); throw new Error('não'); };
  const { url, auth, post } = await subir(t, raiz, { regenerarConfig });
  const r = await post('/api/pessoas/edit', { pessoa: 'ana', nome: 'Outra', celular: '51980001234' });
  assert.deepEqual([r.status, (await r.json()).erro], [500, 'O gateway recusou a mudança; nada foi salvo.']);
  const { numero, desenvolvedor } = lerPessoas(raiz).ana;
  assert.deepEqual([numero, desenvolvedor, n], ['+5551900000001', true, 2]);
  assert.equal((await (await fetch(url + '/api/pessoas', { headers: auth })).json()).pessoas[0].nome, 'Ana');
});
const signIn = (url, usuario, senha) => fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha }) });
// Only an owner can create a password: this one is from when ana was the owner.
const oldPassword = async (raiz) => {
  const before = await readFile(arquivoPessoas(raiz), 'utf8');
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } })); definirSenha(raiz, 'ana', 'senha-da-ana-123');
  await writeFile(arquivoPessoas(raiz), before);
};
// With a password per person the 'dono' sign-in of `subir` stops counting: gustavo signs in with his.
const ownerPost = async (raiz, url) => {
  definirSenha(raiz, 'gustavo', 'senha-do-gustavo-123');
  const cookie = (await signIn(url, 'gustavo', 'senha-do-gustavo-123')).headers.get('set-cookie').split(';')[0];
  const csrf = (await (await fetch(url + '/api/pessoas', { headers: { cookie } })).json()).csrf;
  return (route, body) => fetch(url + route, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) });
};
test('/api/pessoas/remove: out of registry and WhatsApp, password and token gone, cannot sign in; folder and routines stay', async t => {
  const raiz = await fixture(t), seen = []; const { url, sync } = await subir(t, raiz, { regenerarConfig: async () => { seen.push(allowed(raiz)); } });
  await writeFile(join(raiz, '.env'), 'OUTRA=1\nTS_TOKEN_ANA=segredo\n');
  await mkdir(join(raiz, 'privado', 'ana'), { recursive: true }); await writeFile(join(raiz, 'privado', 'ana', 'MEMORY.md'), 'nota');
  await mkdir(dirname(arquivoCrons(raiz)), { recursive: true });
  const crons = JSON.stringify([{ id: 'c1', pessoa: 'ana' }, { id: 'c2', pessoa: 'gustavo' }]); await writeFile(arquivoCrons(raiz), crons);
  await oldPassword(raiz);
  const r = await (await ownerPost(raiz, url))('/api/pessoas/remove', { pessoa: 'ana' });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { removed: 'ana', routines: 1, commit: 'ok' });
  assert.deepEqual(Object.keys(lerPessoas(raiz)), ['gustavo']);
  assert.equal(seen.length, 1); assert.ok(!seen[0].includes('+5551900000001'));
  assert.deepEqual(Object.keys(lerSenhas(raiz)), ['gustavo']);
  assert.equal((await signIn(url, 'ana', 'senha-da-ana-123')).headers.get('set-cookie'), null);
  assert.equal(await readFile(join(raiz, '.env'), 'utf8'), 'OUTRA=1\n');
  assert.equal(await readFile(join(raiz, 'privado', 'ana', 'MEMORY.md'), 'utf8'), 'nota');
  assert.equal(await readFile(arquivoCrons(raiz), 'utf8'), crons);
  assert.deepEqual(sync.map(s => s.apenas), [[relativo.pessoas]]);
});
test('/api/pessoas/remove refuses the owner and an outsider, without writing', async t => {
  const raiz = await fixture(t); let n = 0; const { post, sync } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
  const before = await readFile(arquivoPessoas(raiz), 'utf8');
  const owner = await post('/api/pessoas/remove', { pessoa: 'gustavo' });
  assert.deepEqual([owner.status, (await owner.json()).erro], [409, 'O dono não pode ser removido.']);
  assert.equal((await post('/api/pessoas/remove', { pessoa: 'bia' })).status, 404);
  assert.equal((await post('/api/pessoas/remove', { pessoa: 'ana' }, {})).status, 403, 'without csrf');
  assert.equal(await readFile(arquivoPessoas(raiz), 'utf8'), before);
  assert.deepEqual([n, sync.length], [0, 0]);
});
test('/api/pessoas/remove with gateway refusing: person, password and token stay', async t => {
  const raiz = await fixture(t); let n = 0; const { url } = await subir(t, raiz, { regenerarConfig: async () => { if (++n === 1) throw new Error('não'); } });
  await writeFile(join(raiz, '.env'), 'TS_TOKEN_ANA=segredo\n'); await oldPassword(raiz);
  const before = lerPessoas(raiz);
  const r = await (await ownerPost(raiz, url))('/api/pessoas/remove', { pessoa: 'ana' });
  assert.deepEqual([r.status, (await r.json()).erro], [500, 'O gateway recusou a mudança; nada foi salvo.']);
  assert.deepEqual(lerPessoas(raiz), before);
  assert.deepEqual([Object.keys(lerSenhas(raiz)), await readFile(join(raiz, '.env'), 'utf8'), n], [['ana', 'gustavo'], 'TS_TOKEN_ANA=segredo\n', 2]);
});
test('two changes at once: they wait their turn, one number ends up with one person, and a refused edit gives the old one back', async t => {
  const raiz = await fixture(t); let refuse = false;
  const { post } = await subir(t, raiz, { regenerarConfig: async () => { const no = refuse; refuse = false; await new Promise(r => setTimeout(r, 50)); if (no) throw new Error('não'); } });
  const edit = (pessoa, celular) => post('/api/pessoas/edit', { pessoa, nome: pessoa, celular });
  const add = (nome, celular) => post('/api/pessoas/adicionar', { nome, celular });
  const until = async (ok) => { for (let i = 0; !ok(); i++) { assert.ok(i < 500, 'took too long'); await new Promise(r => setTimeout(r, 2)); } };
  const status = async (...calls) => (await Promise.all(calls)).map(r => r.status);
  assert.deepEqual((await status(edit('ana', '51980001234'), edit('gustavo', '51980001234'))).sort(), [200, 409]);
  await edit('gustavo', '51900000009'); await edit('ana', '51900000001');
  // The gateway refuses ana's new number while someone new asks for her old one.
  refuse = true;
  const refused = edit('ana', '51980001234');
  await until(() => lerPessoas(raiz).ana.numero === '+5551980001234');
  assert.deepEqual(await status(refused, add('Bia', '51900000001')), [500, 400]);
  assert.deepEqual([lerPessoas(raiz).ana.numero, lerPessoas(raiz).bia], ['+5551900000001', undefined]);
  assert.ok(allowed(raiz).includes('+5551900000001'), 'the registry still makes a valid config');
  // Editing who is being removed does not bring them back.
  const removing = post('/api/pessoas/remove', { pessoa: 'ana' });
  await until(() => !lerPessoas(raiz).ana);
  assert.deepEqual(await status(removing, edit('ana', '51980001234')), [200, 404]);
  assert.deepEqual(Object.keys(lerPessoas(raiz)), ['gustavo']);
});
test('/api/pessoas/edit and /remove: who is not the owner is refused, nothing written', async t => {
  const raiz = await fixture(t); let n = 0; const { url } = await subir(t, raiz, { regenerarConfig: async () => { n++; } });
  const people = { gustavo: { dono: true }, ana: { numero: '+5551900000001' }, bia: { numero: '+5551900000002' } };
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ...people, ana: { ...people.ana, dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const cookie = (await signIn(url, 'ana', 'senha-da-ana-123')).headers.get('set-cookie').split(';')[0];
  const csrf = (await (await fetch(url + '/api/pessoas', { headers: { cookie } })).json()).csrf;
  await writeFile(arquivoPessoas(raiz), JSON.stringify(people)); // ana loses the role with the session open
  for (const [route, body] of [['edit', { pessoa: 'bia', nome: 'Outra', celular: '51980001234' }], ['remove', { pessoa: 'bia' }]]) {
    const r = await fetch(`${url}/api/pessoas/${route}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(body) });
    assert.equal(r.status, 401, route);
  }
  assert.deepEqual([lerPessoas(raiz), n], [people, 0]);
});
