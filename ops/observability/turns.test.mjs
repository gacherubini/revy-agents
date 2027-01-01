// The per-reply line (turnos table, migration 043): what enters, what never, failure reason and retention.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { PULOU_PARA_O_MEIO } from "../../site/public/steps.mjs";
import { limparRegistros } from "../operations/timer.mjs";
import { RETENTION_DAYS, REASON_SENTENCES, REASONS, createCollector, failureReason, recordTurn, closedLabel, turnsOf, memoryTurns, databaseTurns, useTurns } from "./turns.mjs";

const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const T0 = Date.UTC(2026, 10, 3, 12, 0, 0);
const base = { quando: T0, pessoa: "ana", agente: "zq-inventado-7", canal: "painel", motor: "openclaw", modelo: "provedor-x/modelo-y", sessao: UUID, conversa: UUID, duracaoMs: 1200, resultado: "ok" };
const recordOne = async (record) => { const m = memoryTurns(); await m.registrar({ ...base, ...record }); return m.linhas[0]; };

test("the line: columns, names and numbers; what has no shape comes null", async () => {
  const l = await recordOne({ primeiraMs: 300.4, entrada: 10, saida: 2, cacheLido: 5, cacheEscrito: 0, custo: 0.0123, ferramentas: [{ nome: "Lendo arquivos", n: 2, erros: 1, ms: 40.6 }] });
  assert.deepEqual(l, {
    quando: new Date(T0), pessoa: "ana", agente: "zq-inventado-7", canal: "painel", motor: "openclaw", modelo: "provedor-x/modelo-y", sessao: UUID, conversa: UUID, rotina: null, card: null, etapa: null,
    duracao_ms: 1200, primeira_ms: 300, entrada: 10, saida: 2, cache_lido: 5, cache_escrito: 0, custo: 0.0123, ferramentas: [{ nome: "Lendo arquivos", n: 2, erros: 1, ms: 41 }], resultado: "ok", motivo: null, erro: null,
  });
  const crooked = await recordOne({ modelo: "um modelo com frase e C:\\segredo", conversa: "nao-e-uuid", rotina: "rm -rf / ; echo", card: "x", etapa: "dev && rm", duracaoMs: -5, primeiraMs: NaN, entrada: -1, custo: -1, ferramentas: "x" });
  for (const c of ["modelo", "conversa", "rotina", "card", "etapa", "duracao_ms", "primeira_ms", "entrada", "custo"]) assert.equal(crooked[c], null, c);
  assert.deepEqual(crooked.ferramentas, []);
});

test("`sessao` is steps file name, also when session has colon", async () => {
  assert.equal((await recordOne({ sessao: "agent:ana:telegram:direct:123" })).sessao, "agent_ana_telegram_direct_123");
});

test("wrong channel, engine, result and person do not enter; same answer enters once", async () => {
  const m = memoryTurns();
  for (const bad of [{ canal: "email" }, { motor: "outro" }, { resultado: "mais ou menos" }, { pessoa: "" }, { agente: "Nome Com Espaço" }, { sessao: "" }, { quando: "ontem" }]) await assert.rejects(m.registrar({ ...base, ...bad }), undefined, JSON.stringify(bad));
  assert.equal(await m.registrar(base), true);
  assert.equal(await m.registrar({ ...base, resultado: "falhou" }), false, "sessão e hora iguais: vale a primeira");
  assert.equal(m.linhas.length, 1);
});

test("reason and error only exist on failure; sentence comes clean, up to 200 letters and without secret", async () => {
  const ok = await recordOne({ motivo: "tempo", erro: "não devia estar aqui" });
  assert.deepEqual([ok.motivo, ok.erro], [null, null]);
  const stopped = await recordOne({ resultado: "parado", motivo: "tempo", erro: "x" });
  assert.deepEqual([stopped.motivo, stopped.erro], [null, null]);
  const failed = await recordOne({ resultado: "falhou", motivo: "invento", erro: `linha 1\nlinha 2 ${"a".repeat(400)}` });
  assert.equal(failed.motivo, "outro");
  assert.equal(failed.erro.length, 200);
  assert.ok(!failed.erro.includes("\n"));
  assert.equal((await recordOne({ resultado: "falhou", motivo: "outro" })).erro, null);
  const secret = `sk-ant-api03-${"A1b2C3d4".repeat(8)}`;
  assert.ok(!(await recordOne({ resultado: "falhou", motivo: "login", erro: `a chave ${secret} não vale` })).erro.includes("sk-ant"));
});

test("tool: only closed list label; what carries command becomes Trabalhando and sums there", async () => {
  const l = await recordOne({ ferramentas: [{ nome: "rm -rf /casa", n: 1, erros: 0, ms: 5 }, { nome: "Trabalhando", n: 2, erros: 1, ms: 5 }, { nome: "Procurando nos arquivos", n: 1, erros: 0, ms: 1 }, { nome: "Lendo arquivos", n: 0, erros: 0, ms: 0 }] });
  assert.deepEqual(l.ferramentas, [{ nome: "Trabalhando", n: 3, erros: 1, ms: 10 }, { nome: "Procurando nos arquivos", n: 1, erros: 0, ms: 1 }]);
});

test("closedLabel: list one, delegation without agent name, old steps tool name, and nothing else", () => {
  assert.equal(closedLabel("Lendo arquivos"), "Lendo arquivos");
  assert.equal(closedLabel("Seguindo um procedimento"), "Seguindo um procedimento");
  assert.equal(closedLabel("Perguntei ao Zé dos Testes"), "Perguntando a um agente");
  assert.equal(closedLabel("Não consegui perguntar ao zq"), "Perguntando a um agente");
  assert.equal(closedLabel("Rodando: cat /etc/passwd", "Bash"), "Rodando um comando");
  assert.equal(closedLabel("Rodando: cat /etc/passwd", "exec"), "Rodando um comando");
  assert.equal(closedLabel("cat /etc/passwd", "coisa_nova"), "Trabalhando");
  assert.equal(closedLabel(undefined, undefined), "Trabalhando");
});

test("failureReason: each engine raw text becomes one of seven words", () => {
  const cases = {
    limite: ["429 Too Many Requests", "You've hit your weekly limit · resets Monday", "HTTP 402: Insufficient Balance", "rate_limit_error", "O Claude bateu o limite semanal da assinatura."],
    login: ["API Error: 401 invalid x-api-key", "Please run /login · API Error: 403", "OAuth token has expired", "O login do Claude expirou."],
    modelo: ["410 Model deepseek-antigo has been deprecated", "API Error: 529 overloaded_error", "HTTP 503 Service Unavailable", "context_length_exceeded", "LLM request failed.", "There's an issue with the selected model (claude-x)."],
    tempo: ["Request timed out before a response was generated", "LLM idle timeout (120s): no response from model", "passou do tempo: a rotina não terminou em 30 min"],
    conexao: ["connect ECONNREFUSED 127.0.0.1:18789", "connect ETIMEDOUT 10.0.0.1:443", "fetch failed", "socket hang up", "getaddrinfo ENOTFOUND api.exemplo.com", "gateway closed (1006)"],
    teto: ["Seu limite de uso de hoje acabou. Amanhã eu volto a responder.", "Cheguei ao meu limite de gasto de hoje. Libere mais em Ajustes, Agentes, ou fale comigo amanhã."],
    outro: ["", null, "x is not a function", "algo 4291 estranho"],
  };
  assert.deepEqual(Object.keys(cases).sort(), [...REASONS].sort());
  for (const [reason, texts] of Object.entries(cases)) for (const x of texts) assert.equal(failureReason(x), reason, String(x));
  for (const m of REASONS) assert.ok(REASON_SENTENCES[m] && REASON_SENTENCES[m].length <= 200, m);
});

test("collector: tools by label, without envelope, yes-waiting one and one that jumped midway", () => {
  const c = createCollector({ inicio: 1000 });
  const end = (id, rotulo, extra = {}) => c.evento({ tipo: "passo", fase: "fim", id, rotulo, ms: 10, ok: true, ...extra }, 2000);
  c.evento({ tipo: "parcial", texto: "", pensamento: "hmm" }, 1100);
  c.evento({ tipo: "passo", fase: "inicio", id: "a", tool: "read", rotulo: "Lendo arquivos" }, 1400);
  end("a", "Lendo arquivos"); end("a", "Lendo arquivos"); // same end twice counts once
  end("b", "Lendo arquivos", { ok: false });
  end("c", "Mandando o e-mail", { ok: false, sim: "pedido-1" });
  end("d", "Trabalhando", { tool: "tool_call", ok: false });
  end("e", "Rodando um comando", { ok: false, saida: PULOU_PARA_O_MEIO });
  c.barrou("f"); end("f", "Mexendo na agenda", { ok: false });
  end("g", "Perguntei ao Financeiro da Ana", { ms: null });
  assert.deepEqual(c.ferramentas(), [{ nome: "Lendo arquivos", n: 2, erros: 1, ms: 20 }, { nome: "Mandando o e-mail", n: 1, erros: 0, ms: 10 }, { nome: "Mexendo na agenda", n: 1, erros: 0, ms: 10 }, { nome: "Perguntando a um agente", n: 1, erros: 0, ms: 0 }]);
  assert.equal(c.primeira(), 400, "o pensamento não é o primeiro sinal; o passo é");
});

test("collector: a command that answered no is counted apart, and a refused access stays an error", () => {
  const c = createCollector({ inicio: 0 });
  const end = (id, rotulo, failure) => c.evento({ tipo: "passo", fase: "fim", id, rotulo, ms: 1, ok: false, ...(failure && { failure }) }, 1);
  end("a", "Rodando um comando", "answered"); end("b", "Rodando um comando", "answered"); end("c", "Rodando um comando");
  end("d", "Olhando o GitHub", "login"); end("e", "Olhando o GitHub"); end("f", "Lendo arquivos", "anything else");
  assert.deepEqual(c.ferramentas(), [{ nome: "Rodando um comando", n: 3, erros: 1, ms: 3, answered: 2 }, { nome: "Olhando o GitHub", n: 2, erros: 2, ms: 2, login: 1 }, { nome: "Lendo arquivos", n: 1, erros: 1, ms: 1 }]);
});

test("collector: digest tokens; without it, from calls, once each", () => {
  const c = createCollector({ inicio: 0 });
  c.evento({ tipo: "modelo", fase: "fim", id: "modelo-1", desde: 1, ms: 1, entrada: 5, cacheLido: 100 }, 1);
  c.evento({ tipo: "modelo", fase: "fim", id: "modelo-1", desde: 1, ms: 2, entrada: 5, cacheLido: 100 }, 2);
  assert.deepEqual(c.tokens(), { entrada: 5, saida: 0, cacheLido: 100, cacheEscrito: 0 });
  c.evento({ tipo: "resumo", ms: 2, chamadas: 1, ferramentas: 0, erros: 0, entrada: 6, saida: 7, cacheLido: 100, cacheEscrito: 0 }, 3);
  c.evento({ tipo: "modelo", fase: "fim", id: "modelo-1", desde: 9, ms: 2, entrada: 1 }, 9);
  assert.deepEqual(c.tokens(), { entrada: 7, saida: 7, cacheLido: 100, cacheEscrito: 0 });
  assert.equal(createCollector({ inicio: 0 }).tokens(), null, "nada medido é nulo, não zero");
  assert.equal(createCollector({ inicio: 0 }).primeira(), null);
});

test("recordTurn never throws: without database does nothing, on error returns false", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "turnos-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(turnsOf(root), null);
  assert.equal(await recordTurn(root, base), false);
  useTurns(root, { registrar: async () => { throw new Error("banco fora"); } });
  assert.equal(await recordTurn(root, base), false);
  const m = memoryTurns();
  useTurns(root, m);
  assert.equal(await recordTurn(root, base), true);
  assert.equal(await recordTurn(root, { ...base, canal: "x" }), false);
  assert.equal(await recordTurn(root, undefined), false);
  assert.equal(m.linhas.length, 1);
});

test("memory: limparAntigos removes what passed retention", async () => {
  const m = memoryTurns({ agora: () => T0 });
  await m.registrar({ ...base, quando: T0 - (RETENTION_DAYS + 1) * 86_400_000 });
  await m.registrar({ ...base, quando: T0 - (RETENTION_DAYS - 1) * 86_400_000 });
  assert.equal(await m.limparAntigos(), 1);
  assert.equal(m.linhas.length, 1);
  assert.equal(await m.maisVelho(), T0 - (RETENTION_DAYS - 1) * 86_400_000);
});

test("in database: writes same as memory, does not repeat, and retention deletes only old", { skip: semBanco }, async (t) => {
  const database = await bancoDeTeste(t, { migrado: true });
  const inDatabase = databaseTurns(async () => database), m = memoryTurns();
  assert.equal(await inDatabase.maisVelho(), null);
  const now = Date.now();
  const lines = [
    { ...base, quando: now - 60_000, entrada: 12_345_678_901, custo: 0.001234, ferramentas: [{ nome: "Lendo arquivos", n: 1, erros: 0, ms: 3 }] },
    { ...base, quando: now - 50_000, canal: "fabrica", motor: "claude-code", card: 12, etapa: "dev", resultado: "falhou", motivo: "limite", erro: "O Claude bateu o limite." },
    { ...base, quando: now - 40_000, canal: "rotina", rotina: "r-1", conversa: null, resultado: "parado" },
    { ...base, quando: now - (RETENTION_DAYS + 2) * 86_400_000, sessao: "velha" },
  ];
  for (const l of lines) { assert.equal(await inDatabase.registrar(l), true); await m.registrar(l); }
  assert.equal(await inDatabase.registrar(lines[0]), false);
  const { rows } = await database.consultar("select * from turnos order by id");
  const toNumber = (v) => (v === null ? null : Number(v));
  const same = rows.map(({ id, ...r }) => ({ ...r, ...Object.fromEntries(["card", "entrada", "saida", "cache_lido", "cache_escrito", "custo"].map((c) => [c, toNumber(r[c])])) }));
  assert.deepEqual(same, m.linhas);
  assert.equal(await inDatabase.maisVelho(), lines[3].quando);
  assert.equal(await inDatabase.limparAntigos(), 1);
  assert.equal(Number((await database.consultar("select count(*) as n from turnos")).rows[0].n), 3);
  // Where someone spoke last: only the messengers, and only theirs.
  for (const t of [inDatabase, m]) {
    for (const [quando, more] of [[now - 9000, { canal: "telegram", agente: "revy" }], [now - 8000, { canal: "whatsapp" }], [now - 7000, {}], [now - 6000, { canal: "telegram", pessoa: "caio" }]]) await t.registrar({ ...base, ...more, quando });
    assert.deepEqual([await t.lastChat("ana"), await t.lastChat("ninguem")], [{ agente: base.agente, canal: "whatsapp" }, null]);
  }
});

test("timer cleanup deletes both registries, each at own age, and one failing does not hold other", async () => {
  const deleted = [];
  const database = (broken) => async () => ({ consultar: async (sql, [days]) => { const table = /from (\w+)/.exec(sql)[1]; if (table === broken) throw new Error("fora"); deleted.push([table, days]); return { rowCount: 1 }; } });
  await limparRegistros(database());
  assert.deepEqual(deleted.splice(0).sort(), [["registro_uso", 90], ["turnos", 400]]);
  await assert.rejects(limparRegistros(database("registro_uso")), /fora/);
  assert.deepEqual(deleted, [["turnos", 400]]);
});

// Gateway loads record from a copy of ops/ without the .sql. Child process does same path: copy, BRAIN_MOTOR and a reply.
test("registry writes from a code copy, as on gateway, and failure goes to log once", { skip: semBanco }, async (t) => {
  const database = await bancoDeTeste(t), engine = join(import.meta.dirname, "..", "..");
  const copy = mkdtempSync(join(engine, ".copia-turnos-")); t.after(() => rmSync(copy, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  for (const part of ["ops", "site"]) cpSync(join(engine, part), join(copy, part), { recursive: true, filter: (from) => statSync(from).isDirectory() || (/\.(mjs|json)$/.test(from) && !/\.test\.mjs$/.test(from)) });
  rmSync(join(copy, "ops", "common", "database"), { recursive: true }); // in OpenClaw copy this folder does not even exist
  const program = `
    const { createGatewayTurns } = await import(${JSON.stringify(pathToFileURL(join(copy, "ops", "observability", "gateway-turns.mjs")).href)});
    const { recordTurn } = await import(${JSON.stringify(pathToFileURL(join(copy, "ops", "observability", "turns.mjs")).href)});
    let written = null; const raiz = ${JSON.stringify(copy)}, ctx = { sessionId: "s1", sessionKey: "agent:revy:explicit:s1", agentId: "revy" };
    const g = createGatewayTurns({ raiz, registrar: (x) => (written = Promise.all([recordTurn(raiz, x), recordTurn(raiz, { ...x, sessao: "s2" })])) });
    g.abrir("s1", ctx, { provider: "p", model: "m", prompt: "oi" }); g.acabou("s1", ctx, { success: true, messages: [] }); g.fechar("s1");
    while (!written) await new Promise((r) => setTimeout(r, 5));
    console.log(JSON.stringify(await written)); process.exit(0);`;
  const run = (extra) => spawnSync(process.execPath, ["--input-type=module", "-e", program], { encoding: "utf8", timeout: 30_000, env: { ...process.env, NODE_TEST_CONTEXT: "", BRAIN_TESTE_ISOLADO: "", BRAIN_DB_URL: process.env.BRAIN_DB_URL_TESTE, BRAIN_DB_ESQUEMA: database.esquema, BRAIN_MOTOR: "", ...extra } });
  const right = run({ BRAIN_MOTOR: engine });
  assert.deepEqual([right.stdout.trim(), right.stderr.trim()], ["[true,true]", ""]);
  assert.equal((await database.consultar("select count(*)::int as n from turnos")).rows[0].n, 2);
  const withoutEngine = run({});
  assert.equal(withoutEngine.stdout.trim(), "[false,false]");
  assert.equal(withoutEngine.stderr.match(/Monitor: a resposta não foi registrada/g)?.length, 1, withoutEngine.stderr);
});
