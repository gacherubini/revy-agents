// Settings on server: what each role gets and what collaborator cannot do even calling route by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarServidor } from './server.mjs';
import { notaDaSkill } from './conversation-context.mjs';
import { readWhoUses } from '../../ops/skills/who-uses.mjs';
import { emMemoria } from '../../ops/approval/autonomy-database.mjs';
import { arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';

async function subir(t, extra = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'ajustes-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { revy: { nome: 'Revy' }, horta: { nome: 'Horta', personagem: 'financas' }, obra: { nome: 'Obra', personagem: 'trabalho' } } }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: { dono: true } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const s = criarServidor({ raiz, senha: 'x', autonomia: emMemoria(), env: {}, agora: () => Date.now(), sincronizar: () => ({ status: 'ok' }), pausaSync: 0, uso: { listar: async () => [] }, ...extra });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); return new Promise((r) => s.close(r)); });
  const url = `http://127.0.0.1:${s.address().port}`;
  const r = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const ler = (rota) => fetch(url + rota, { headers: { cookie }, redirect: 'manual' });
  const escrever = (rota, csrf, corpo) => fetch(url + rota, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(corpo) });
  const virarColaborador = () => writeFile(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: { agentes: ['horta'] } }));
  return { url, raiz, ler, escrever, virarColaborador };
}

test('/ajustes opens for owner with all agents; who stops being goes to entrance', async (t) => {
  const { ler, virarColaborador } = await subir(t);
  assert.equal((await ler('/ajustes')).status, 200);
  const dono = await (await ler('/api/ajustes')).json();
  assert.equal(dono.dono, true);
  assert.deepEqual(dono.agentes.map((a) => a.id).sort(), ['horta', 'obra', 'revy']);
  assert.equal(dono.agentes[0].id, 'revy');
  assert.equal(dono.niveis.horta, 'precisa');
  assert.match(dono.versao, /^[\w-]{1,7}$/);

  await virarColaborador();
  assert.equal((await ler('/ajustes')).status, 302);
  assert.equal((await ler('/api/ajustes')).status, 401);
});

test('who stopped being owner neither reads nor changes anything by tab routes', async (t) => {
  const { ler, escrever, virarColaborador } = await subir(t);
  const { csrf } = await (await ler('/api/ajustes')).json();
  await virarColaborador();
  for (const rota of ['/api/agentes', '/api/estado', '/api/skills/lista']) assert.equal((await ler(rota)).status, 401, `GET ${rota}`);
  assert.equal((await ler('/configuracoes')).status, 302);
  for (const [rota, corpo] of [['/api/agentes/autonomia', { id: 'horta', autonomia: 'sozinho', senha: 'senha-da-ana-123' }], ['/api/consumo/liberar', { pessoa: 'ana', modo: 'teto', usd: 100 }], ['/api/perfil/fuso', { fuso: 'Europe/Lisbon' }], ['/api/ajustes/skill', { skill: 'ata', agentes: [] }], ['/api/ajustes/silencio', { ligado: true, de: 22, ate: 7 }], ['/api/ajustes/limite', { agente: 'horta', usd: 100 }]]) {
    assert.equal((await escrever(rota, csrf, corpo)).status, 401, `POST ${rota}`);
  }
});

test('who uses each skill: owner writes, missing agent refused and outside skill not called', async (t) => {
  const { raiz, ler, escrever } = await subir(t);
  await mkdir(join(raiz, 'Skills', 'ata'), { recursive: true });
  await writeFile(join(raiz, 'Skills', 'ata', 'SKILL.md'), '# Ata\n');
  await writeFile(join(raiz, 'SKILLS.md'), '| Skill | Quando |\n|---|---|\n| `ata` | ata |\n');
  const { csrf } = await (await ler('/api/ajustes')).json();
  assert.equal((await escrever('/api/ajustes/skill', csrf, { skill: 'ata', agentes: ['fantasma'] })).status, 400);
  assert.equal((await escrever('/api/ajustes/skill', csrf, { skill: '../x', agentes: [] })).status, 400);
  assert.equal((await escrever('/api/ajustes/skill', csrf, { skill: 'ata', agentes: ['horta'] })).status, 200);
  assert.deepEqual(readWhoUses(raiz), { ata: ['horta'] });
  assert.deepEqual((await (await ler('/api/ajustes')).json()).quemUsa, { ata: ['horta'] });
  assert.match(notaDaSkill(raiz, 'ata', { agente: 'horta' }), /ata/);
  assert.throws(() => notaDaSkill(raiz, 'ata', { agente: 'obra' }), /não é deste agente/);
  assert.throws(() => notaDaSkill(raiz, 'ata'), /não é deste agente/);
  assert.equal((await escrever('/api/ajustes/skill', csrf, { skill: 'ata', agentes: null })).status, 200);
  assert.deepEqual(readWhoUses(raiz), {});
});

test('agent limit and quiet: owner writes, crooked value refused and /api/ajustes returns both', async (t) => {
  const { ler, escrever } = await subir(t);
  const { csrf } = await (await ler('/api/ajustes')).json();
  assert.equal((await escrever('/api/ajustes/limite', csrf, { agente: 'fantasma', usd: 1 })).status, 400);
  assert.equal((await escrever('/api/ajustes/limite', csrf, { agente: 'horta', usd: -1 })).status, 400);
  assert.equal((await escrever('/api/ajustes/limite', csrf, { agente: 'horta', usd: 2 })).status, 200);
  assert.equal((await escrever('/api/ajustes/silencio', csrf, { ligado: true, de: 23, ate: 8 })).status, 200);
  const d = await (await ler('/api/ajustes')).json();
  assert.deepEqual(d.limites.horta, { usdPorDia: 2, base: 2, hoje: 0 });
  assert.deepEqual(d.silencio, { ligado: true, de: 23, ate: 8 });
});

test('provider reasons server sends to Consumption have English', async () => {
  const { traduzirFrase } = await import('./language.mjs');
  for (const frase of ['provedor não informa saldo', 'provedor sem conferência', 'ainda não medido', 'sem saldo ou cota esgotada', 'chave recusada', 'conferência com erro', 'sem resposta', 'chave ausente']) assert.notEqual(traduzirFrase('en', frase), frase, frase);
});

test('version check: only the owner, only by POST with the page key, and reading Settings does not trigger it', async (t) => {
  let asked = 0;
  const build = { commit: 'a'.repeat(40), date: '2026-12-01T00:00:00Z' }, answer = { build, kind: 'docker', command: 'ops/docker/update.sh', state: 'current' };
  const { url, ler, escrever, virarColaborador } = await subir(t, { version: { build: async () => build, check: async () => { asked++; return answer; } } });
  const settings = await (await ler('/api/ajustes')).json();
  assert.deepEqual(settings.build, build);
  assert.equal((await ler('/api/versao-painel')).status, 200);
  assert.equal((await ler('/api/version/check')).status, 405);
  assert.equal((await escrever('/api/version/check', 'wrong', {})).status, 403);
  assert.equal((await fetch(url + '/api/version/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal(asked, 0);
  const r = await escrever('/api/version/check', settings.csrf, {});
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), answer); assert.equal(asked, 1);
  await virarColaborador();
  assert.equal((await escrever('/api/version/check', settings.csrf, {})).status, 401);
  assert.equal(asked, 1);
});
