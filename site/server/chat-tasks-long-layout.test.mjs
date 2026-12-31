// The Developer chat (site/public/chat-tasks.mjs) in a long conversation, which opens with its newest messages (chat-window.mjs).
// The same harness as chat-tasks-layout.test.mjs, apart so that file does not grow. /api/esteira answers are test ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { findChrome } from '../../ops/files/files.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/common/paths.mjs';
import { definirSenha } from '../../ops/people/password.mjs';
import { criarServidor } from './server.mjs';

const CHROME = findChrome(), sem = { skip: !CHROME, timeout: 180_000 };
const MIN = 60_000, AGORA = Date.now(), em = (min) => new Date(AGORA + min * MIN).toISOString();
const CHAT = '11111111-1111-4111-8111-111111111111', OUTRA = '22222222-2222-4222-8222-222222222222', DO_CARD = '33333333-3333-4333-8333-333333333333', DA_TAREFA = '44444444-4444-4444-8444-000000000001';
const PAPEL = { pm: 'PM', designer: 'Designer', dev: 'Dev', reviewer: 'Reviewer', seguranca: 'Segurança', qa: 'QA' };
const T = (numero, titulo, x = {}) => ({ numero, titulo, repo: 'acme/loja', conversa: `44444444-4444-4444-8444-${String(numero).padStart(12, '0')}`, estado: 'fazendo', etapa: 'dev', atualizado: em(numero - 30), acao: null, motivo: null, pr: null, progresso: { frase: 'Escrevendo o código, parte 3 de 4' }, esperandoVoce: Boolean(x.acao), ...x, papeis: (x.papeis ?? ['dev']).map((id) => ({ id, nome: PAPEL[id] })) });
const criada = (t, min) => ({ id: `criada-${t.numero}`, numero: t.numero, titulo: t.titulo, tipo: 'criada', quando: em(min), aberto: false });
const PLANO = { versao: 'v1', partes: ['Guardar no navegador', 'Juntar com a conta ao entrar', 'Aviso de carrinho salvo'] };
const PERGUNTA = (id, ...qs) => ({ id, perguntas: qs });
const FRETE = { header: 'Frete', question: 'Qual frete usar no Norte?', options: [{ label: 'Tabela fixa', description: 'Um valor por estado, você edita quando quiser' }, { label: 'Direto dos Correios', description: 'Preço exato, depende do serviço deles no ar' }] };
const conf = (x) => ({ id: '55555555-5555-4555-8555-555555555555', tipo: 'aprovar', numero: 3, titulo: 'Guardar o carrinho de quem não entrou', pergunta: 'Aprovar o plano da tarefa #3?', texto: null, vale: null, parte: null, retoma: false, respostas: [], tarefas: [], sim: 'Ver o plano', nao: 'Agora não', quando: em(-1), vence: em(1439), ...x });
const tarefas = [
  T(1, 'Cupom de desconto no fim da compra', { estado: 'fazendo', papeis: ['dev'] }),
  T(2, 'Frete por faixa de CEP', { estado: 'fazendo', etapa: 'qa', papeis: ['qa'], progresso: { frase: 'Testando como um usuário' } }),
  T(3, 'Guardar o carrinho de quem não entrou', { estado: 'spec-para-aprovar', papeis: ['pm'], acao: { tipo: 'aprovar' }, plano: PLANO }),
  T(4, 'Entrar com o Google', { estado: 'grill', papeis: ['pm'], acao: { tipo: 'responder', pergunta: PERGUNTA('q4', FRETE) } }),
];
const FALAS = [
  { role: 'user', texto: 'preciso de cupom, frete por CEP, carrinho salvo e login com Google', quando: AGORA - 30 * MIN },
  { role: 'assistant', texto: 'Criei quatro tarefas. O Dev começa pelo cupom.', quando: AGORA - 29 * MIN },
  { role: 'user', texto: 'como está o frete?', quando: AGORA - 12 * MIN },
  { role: 'assistant', texto: 'A tabela de faixas está pronta e o cálculo está em teste. Faltam uns 20 a 40 min.', quando: AGORA - 11 * MIN },
  { role: 'user', texto: 'deixa o cupom para depois e passa o login na frente', quando: AGORA - 5 * MIN, tarefa: 4 },
  { role: 'assistant', texto: 'Feito. O login é o próximo e o cupom ficou por último.', quando: AGORA - 4 * MIN },
];
const DADOS = { tarefas, avisos: tarefas.map((t) => criada(t, -29.5)), confirmacoes: [] };
const vazio = { tarefas: [], avisos: [], confirmacoes: [] };

let navegador;
test.after(async () => { await navegador?.close(); });
async function subir(t, { chat = true } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'chat-tarefas-')); t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado/openclaw', 'privado/ana/agentes/dev']) mkdirSync(join(raiz, d), { recursive: true });
  writeFileSync(join(raiz, '.env'), '');
  writeFileSync(join(raiz, 'config', 'cliente.json'), JSON.stringify({ nome: 'Loja', terminal: true, modulos: { desenvolvedor: true } }));
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true, nome: 'Ana' } }));
  writeFileSync(arquivoAgentes(raiz), JSON.stringify({ agentes: { dev: { nome: 'Desenvolvedor', personagem: 'trabalho', faz: 'Do pedido à PR', instrucoes: '', contas: [], criadoEm: '2026-12-01T00:00:00Z', esteira: { etapas: {}, chat } } } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const envios = [];
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [], mensagemNoMeio: () => ({ entregue: false }), naFrente: () => ({ entregue: false }), enviar: async () => ({ mensagem: 'Certo.', modelo: 'claude-code' }) };
  const s = criarServidor({ raiz, senha: 'x', env: {}, agente: { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true, enviar: async () => ({ mensagem: '' }) }, claudeCode, estadoOpenClaw: join(raiz, 'estado', 'openclaw'), regenerarConfig: async () => {}, sincronizar: () => ({ status: 'ok' }), pausaSync: 0,
    conversas: { ocultar: async () => ({ ocultas: 0 }), donaDe: async () => 'ana', daPessoa: async (id) => ({ id, agente: 'dev' }), registrar: async () => ({}), salvar: async (_, c) => ({ id: c.id, quando: new Date().toISOString() }), listar: async () => [] } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(`${url}/entrar`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [name, value] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  return { url, cookie: { name, value, url }, envios };
}
/** Page with test answers. `mundo` is mutable: { dados, cards, falas, posts, gets, responder(rota, corpo) }. */
async function pagina(t, casa, mundo, { largura = 1440, altura = 900, tema = 'dark', idioma = 'pt', id = CHAT, abrir = true, ctx = null } = {}) {
  if (!ctx) {
    ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, reducedMotion: 'reduce', hasTouch: largura < 600, serviceWorkers: 'block' });
    t.after(() => ctx.close());
    await ctx.addCookies([casa.cookie, { name: 'painel_idioma', value: idioma, url: casa.url }]);
    await ctx.addInitScript((x) => localStorage.setItem('revy-tema', x), tema);
  }
  mundo.posts ??= []; mundo.gets ??= []; mundo.dados ??= structuredClone(DADOS); mundo.falas ??= FALAS; mundo.erros = [];
  const p = await ctx.newPage(); p.setDefaultTimeout(15_000);
  p.on('pageerror', (e) => mundo.erros.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) mundo.erros.push(m.text()); });
  const conversas = () => [{ id: CHAT, titulo: 'Loja de dezembro', agente: 'dev', quando: em(-4), mensagens: mundo.falas }, { id: OUTRA, titulo: 'App do motorista', agente: 'dev', quando: em(-90), mensagens: FALAS.slice(0, 2) }, { id: DO_CARD, titulo: 'Um card antigo', agente: 'dev', quando: em(-200), mensagens: [{ role: 'user', texto: 'faz isso', quando: AGORA - 200 * MIN }, { role: 'assistant', texto: 'Entendi.', quando: AGORA - 199 * MIN }] }];
  // Task 1 own conversation, born in chat: list brings only for who has it open (`com`), or with chat deleted.
  const daTarefa = () => ({ id: DA_TAREFA, titulo: tarefas[0].titulo, agente: 'dev', quando: em(-20), mensagens: [{ role: 'user', texto: 'cupom', quando: AGORA - 20 * MIN }], ...(!mundo.semChat && { doChat: CHAT }) });
  const listar = (com) => [...conversas().filter((x) => !mundo.semChat || x.id !== CHAT), ...(mundo.semChat || com === DA_TAREFA ? [daTarefa()] : [])];
  await p.route(/\/api\/(esteira|conversas|claude-code\/mensagem)/, async (r) => {
    const req = r.request(), u = new URL(req.url()), rota = u.pathname;
    const json = (corpo, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ csrf: 'x', ...corpo }) });
    if (req.method() === 'POST') { const corpo = req.postDataJSON(); mundo.posts.push([rota, corpo]); const x = await mundo.responder?.(rota, corpo); return json(x?.corpo ?? { ok: true, id: corpo?.id }, x?.status); }
    mundo.gets.push(rota + u.search);
    const c = u.searchParams.get('conversa') ?? u.searchParams.get('id');
    const daConversa = () => (c === CHAT ? mundo.dados : c === DO_CARD || c === DA_TAREFA ? { ...vazio, deCard: true } : vazio);
    if (rota === '/api/esteira/conversa') return json({ agora: new Date().toISOString(), ...daConversa() });
    if (rota === '/api/esteira/app') return json({ app: mundo.dados.apps.find((x) => x.numero === Number(u.searchParams.get('numero'))) ?? null });
    if (rota === '/api/esteira/cards') return json({ cards: mundo.cards ?? [...mundo.dados.tarefas.map((x) => ({ ...x, origem: CHAT })), { ...T(9, 'Um card antigo', { estado: 'feito' }), conversa: DO_CARD }] });
    if (rota === '/api/esteira/card' && u.searchParams.get('numero')) return json(mundo.card);
    if (rota === '/api/esteira/card' && c === DA_TAREFA) return json({ card: { ...tarefas[0], origem: CHAT, agente: 'dev' }, etapas: [], respostas: 1 });
    if (rota === '/api/esteira/card') return c === DO_CARD ? json({ card: { ...T(9, 'Um card antigo', { estado: 'feito' }), conversa: DO_CARD, agente: 'dev' }, etapas: [], respostas: 1 }) : json({ erro: 'Card não encontrado.' }, 404);
    if (rota === '/api/esteira/opcoes') return json({ modelos: [], semAcesso: mundo.semAcesso ?? null });
    if (rota === '/api/conversas') return c ? json({ conversa: { id: c, agente: 'dev', ...(mundo.comTarefas !== false && { agora: new Date().toISOString(), ...daConversa() }) } }) : json({ conversas: mundo.semConversas ? [] : listar(u.searchParams.get('com')) });
    if (rota === '/api/esteira/esperando') return json({ itens: mundo.esperando ?? [] });
    return json({ ok: true });
  });
  mundo.ir = async (x = id) => { await p.goto(`${casa.url}/conversa?agente=dev${x ? `&abrir=${x}` : ''}`); await p.waitForSelector('#workspace:not(.carregando)', { state: 'attached' }); };
  if (abrir) { await mundo.ir(); if (id === CHAT && mundo.comTarefas !== false && mundo.dados.avisos.length) await p.waitForSelector('.ch-ct'); }
  await p.evaluate(() => document.fonts.ready);
  return p;
}
const ordem = (p) => p.evaluate(() => [...document.querySelectorAll('#conversa > :is(.cv-msg,.ch-criadas,.ch-nota)')].map((n) => (n.matches('.cv-msg') ? (n.classList.contains('user') ? 'eu' : 'dele') : n.matches('.ch-nota') ? 'nota' : `cartoes ${n.children.length}`)));

// A long conversation opens with its 50 newest messages (chat-window.mjs): the cards born at an old reply wait for it, and take their place
// right after it when the owner scrolls up and it loads.
test('long conversation: cards of an old reply show after it once it loads', sem, async (t) => {
  const casa = await subir(t), recheio = Array.from({ length: 120 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', texto: i % 2 ? `Resposta ${i}` : `Pergunta ${i}`, quando: AGORA - 28 * MIN + i * 10_000 }));
  const falas = [...FALAS.slice(0, 2), ...recheio, ...FALAS.slice(2)].map((x, k) => ({ ...x, mid: k + 1 })), m = { falas }, paginas = [];
  const p = await pagina(t, casa, m, { abrir: false });
  await p.route('**/api/conversas/mensagens**', (r) => {
    const antes = Number(new URL(r.request().url()).searchParams.get('antes')), ate = antes ? falas.findIndex((x) => x.mid === antes) : falas.length;
    paginas.push(antes);
    return r.fulfill({ json: { mensagens: falas.slice(Math.max(0, ate - 50), ate), maisAntigas: ate > 50, maisNovas: Boolean(antes) } });
  });
  await m.ir();
  await p.getByText('Feito. O login é o próximo e o cupom ficou por último.').waitFor();
  assert.equal(await p.locator('#conversa > .cv-msg').count(), 50);
  assert.equal(await p.locator('.ch-criadas').count(), 0, 'their reply is not on screen yet');
  for (let i = 0; i < 3 && !(await p.getByText('Criei quatro tarefas. O Dev começa pelo cupom.').count()); i++) {
    const n = await p.locator('#conversa > .cv-msg').count();
    await p.locator('#conversa').evaluate((c) => { c.scrollTop = 0; });
    await p.waitForFunction((k) => document.querySelectorAll('#conversa > .cv-msg').length > k, n);
  }
  await p.waitForSelector('.ch-criadas');
  assert.deepEqual((await ordem(p)).slice(0, 3), ['eu', 'dele', 'cartoes 4']);
  assert.equal(await p.locator('#conversa > .cv-msg').count(), falas.length);
  assert.deepEqual(m.erros, []);
});
