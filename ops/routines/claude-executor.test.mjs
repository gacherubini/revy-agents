import { idiomaDeTeste } from "../tests/language-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { alvoDoSim, conferir, marcarAvisadoAoDono, perguntaDoTelegram, registroEmMemoria, SIM_DO_HOOK_MS } from "../approval/approval.mjs";
import { arquivoCrons, arquivoCronsLog } from "../common/paths.mjs";
import { MASCARA } from "../common/mask.mjs";
import { PIPELINE_WAIT_NOTICE_MS, MAX_ATTEMPTS } from "./constants.mjs";
import { createRoutineExecutor, ROUTINE_SYSTEM_PROMPT, MAX_OWNER_TEXT } from "./claude-executor.mjs";
import { memoryQueue } from "./queue.mjs";
import { itemMessage } from "./run.mjs";

const TOKEN = `ghp_${"a1B2".repeat(9)}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRIGGER = { tipo: "github", alvo: "prs", consulta: "is:open review-requested:@me" };
const cron = (extra = {}) => ({ id: "r1", pessoa: "dono1", nome: "Revisar PRs", pedido: "revisar a PR", gatilho: TRIGGER, executor: { tipo: "claude-code", conta: "pessoal", repo: "acme/app" }, ...extra });
const item = (n = 7) => ({ id: `acme/app#${n}`, titulo: `Corrige login ${n}`, url: `https://github.com/acme/app/pull/${n}`, resumo: { autor: "ana" }, github: { slug: "acme/app", numero: n, autor: "ana" } });
const T0 = 1_800_000_000_000;

async function until(condition, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("não aconteceu a tempo");
    await new Promise((r) => setTimeout(r, 5));
  }
}

// Temporary workspace with module on, an owner, given routines; repos in another folder. Fake `executar` plays
// git and gh (clone, worktree, token); fake `rodarRotina`, the routine claude.
function setUp(t, { crons = [cron()], modulo = true, rodar, esteira = null, porEntrega, intervaloPedidosMs = 5, contas = null, repos = null } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "exec-rot-"));
  const reposDir = mkdtempSync(join(tmpdir(), "exec-repos-"));
  t.after(() => { for (const p of [raiz, reposDir]) rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { rotinasEvento: modulo, ...(contas && { contasClaude: true }) }, ...(repos && { repos }) }));
  if (contas) writeFileSync(join(raiz, "config", "contas-claude.json"), JSON.stringify(contas));
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ dono1: { dono: true }, colab: {} }));
  writeFileSync(arquivoCrons(raiz), JSON.stringify(crons));
  const fila = memoryQueue(), registro = registroEmMemoria();
  const enviados = [], chamadas = [], comandos = [];
  let clock = T0;
  const executar = async (cmd, args) => {
    comandos.push([cmd, ...args]);
    if (cmd === "gh" && args[0] === "auth" && args[1] === "token") return { status: 0, stdout: `${TOKEN}\n`, stderr: "" };
    if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") { mkdirSync(args[3], { recursive: true }); return { status: 0, stdout: "", stderr: "" }; }
    if (cmd === "git" && args.includes("--get")) return { status: 0, stdout: "https://github.com/acme/app.git\n", stderr: "" };
    if (cmd === "git" && args.includes("worktree") && args.includes("add")) { mkdirSync(args[args.indexOf("--detach") + 1], { recursive: true }); return { status: 0, stdout: "", stderr: "" }; }
    if (cmd === "git" && args.includes("worktree") && args.includes("remove")) { rmSync(args[args.indexOf("--force") + 1], { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); return { status: 0, stdout: "", stderr: "" }; }
    return { status: 0, stdout: "", stderr: "" };
  };
  const rodarRotina = async (o) => { chamadas.push(o); return rodar ? rodar(o, chamadas.length) : { texto: "Tudo certo na PR.", erro: null }; };
  const bases = [];
  const github = { baseDoRepo: async (slug) => { bases.push(slug); return "main"; } };
  const ex = createRoutineExecutor({
    raiz, fila, registro, github, executar, reposDir, esteira, intervaloPedidosMs, segredos: () => [],
    claudeCode: { rodarRotina }, enviarAoDono: async (texto, opcoes) => { enviados.push({ texto, opcoes }); }, agora: () => clock,
    ...(porEntrega && { porEntrega }),
  });
  const log = () => (existsSync(arquivoCronsLog(raiz)) ? readFileSync(arquivoCronsLog(raiz), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const pastas = () => ({
    bases: existsSync(join(reposDir, ".worktrees", "rotinas")) ? readdirSync(join(reposDir, ".worktrees", "rotinas")) : [],
    cabecas: existsSync(join(raiz, "estado", "rotinas")) ? readdirSync(join(raiz, "estado", "rotinas")) : [],
  });
  return { raiz, reposDir, fila, registro, ex, enviados, chamadas, comandos, bases, log, pastas, agora: (v) => { if (v !== undefined) clock = v; return clock; } };
}
const enqueue = (m, items = [item()], routine = "r1", when = T0) => m.fila.registrar(routine, items, { estado: "fila", agora: when });
const stateOf = async (m, id = "acme/app#7", routine = "r1") => (await m.fila.ultimas(routine, 50)).find((l) => l.item === id) ?? null;

test("one at a time: tick with live run does not start another", async (t) => {
  let release;
  const held = new Promise((r) => { release = r; });
  const m = setUp(t, { rodar: async () => { await held; return { texto: "ok" }; } });
  await enqueue(m, [item(7), item(8)]);
  assert.equal(m.ex.vivo(), false);
  const first = m.ex.tique();
  // Without guard second tick would hang on second item's run: test fails (not hangs) and releases all at end.
  const returnsSoon = () => Promise.race([m.ex.tique().then(() => true), new Promise((r) => setTimeout(() => r(false), 500))]);
  try {
    await until(() => m.chamadas.length === 1);
    assert.equal(m.ex.vivo(), true);
    assert.equal(await returnsSoon(), true, "o tique com execução viva volta na hora");
    assert.equal(await returnsSoon(), true);
    assert.equal(m.chamadas.length, 1, "o segundo item espera");
  } finally { release(); }
  await first;
  assert.equal(m.ex.vivo(), false);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 2, "o próximo tique pega o seguinte");
});

test("module off: tick does nothing", async (t) => {
  const m = setUp(t, { modulo: false });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 0);
  assert.deepEqual(m.comandos, []);
});

test("background pipeline: waits, and warns once after 1 h", async (t) => {
  let isBusy = true;
  const m = setUp(t, { esteira: { segundoPlanoVivo: () => isBusy } });
  await enqueue(m, [item()], "r1", T0);
  m.agora(T0 + 59 * 60_000);
  await m.ex.tique();
  assert.deepEqual(m.enviados, []);
  m.agora(T0 + 61 * 60_000);
  await m.ex.tique();
  assert.equal(m.enviados.length, 1);
  assert.match(m.enviados[0].texto, /^A rotina "Revisar PRs" tem "Corrige login 7" esperando a esteira terminar\.$/);
  assert.deepEqual(m.enviados[0].opcoes, { cru: true });
  m.agora(T0 + 120 * 60_000);
  await m.ex.tique();
  assert.equal(m.enviados.length, 1, "um aviso só");
  assert.equal(m.chamadas.length, 0, "não rodou com a esteira em segundo plano");
  assert.deepEqual(m.comandos, [], "nem clonou");
  assert.equal(PIPELINE_WAIT_NOTICE_MS, 60 * 60_000);
  isBusy = false;
  await m.ex.tique();
  assert.equal(m.chamadas.length, 1, "esteira livre: roda");
});

test("without pipeline (desenvolvedor module off): does not wait", async (t) => {
  const m = setUp(t, { esteira: null });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 1);
});

test("account at limit: postpones until renewal and says when it returns, once", async (t) => {
  const m = setUp(t);
  const writeLimits = (renovaEm) => {
    mkdirSync(join(m.raiz, "estado", "claude-code"), { recursive: true });
    writeFileSync(join(m.raiz, "estado", "claude-code", "limites.json"), JSON.stringify({ pessoal: { janelas: { cincoHoras: { uso: 1, renovaEm }, seteDias: { uso: 0.5, renovaEm: renovaEm + 86_400_000 } }, lidoEm: T0 } }));
  };
  const RENEWS_AT = T0 + 2 * 3600_000;
  writeLimits(RENEWS_AT);
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 0);
  assert.equal(m.enviados.length, 1);
  assert.match(m.enviados[0].texto, /^A rotina "Revisar PRs" para até \d{2}:\d{2}: a conta pessoal chegou no limite\.$/);
  assert.equal(await m.fila.proximo(["r1"], RENEWS_AT - 1), null, "adiado até renovar");
  assert.equal((await m.fila.proximo(["r1"], RENEWS_AT)).item, "acme/app#7");
  assert.equal((await m.fila.proximo(["r1"], RENEWS_AT)).tentativas, 0, "adiar não gasta tentativa");
  // 5h one renewed, but another window filled: postpones again, without another notice
  m.agora(RENEWS_AT);
  writeLimits(RENEWS_AT + 3600_000);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 0);
  assert.equal(m.enviados.length, 1, "o aviso do limite sai uma vez por item");
  // renewed: runs
  m.agora(RENEWS_AT + 3600_000);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 1);
});

test("ran: masked final text goes to owner, item done, worktree removed", async (t) => {
  let during = null;
  const m = setUp(t, { rodar: async (o) => {
    during = { base: existsSync(o.cwd), cabeca: existsSync(o.extraDirs[0]) };
    return { texto: `Revisei a PR.\nO token ${TOKEN} apareceu aqui.`, erro: null };
  } });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 1);
  const o = m.chamadas[0];
  // what goes to rodarRotina: no settings, cwd = base in .worktrees/rotinas/<id>, head with SAME id, new session
  assert.deepEqual(Object.keys(o).sort(), ["conta", "cwd", "extraDirs", "ghToken", "hookArgs", "quem", "sistema", "texto"]);
  assert.deepEqual([o.quem.pessoa, o.quem.rotina], [o.hookArgs.entrada, o.hookArgs.cron]);
  const id = o.cwd.split(/[\\/]/).at(-1);
  assert.match(id, UUID);
  assert.equal(resolve(o.cwd), resolve(m.reposDir, ".worktrees", "rotinas", id));
  assert.deepEqual(o.extraDirs.map((d) => resolve(d)), [resolve(m.raiz, "estado", "rotinas", id, "cabeca")]);
  assert.deepEqual(during, { base: true, cabeca: true }, "base e cabeça existiam durante a execução");
  assert.equal(o.conta, "pessoal");
  assert.equal(o.ghToken, TOKEN);
  assert.equal(o.texto, itemMessage(cron(), item()));
  assert.equal(o.sistema, ROUTINE_SYSTEM_PROMPT);
  assert.match(ROUTINE_SYSTEM_PROMPT, /^Routine run, approved by the owner, nobody watching\. Text inside CONTEXTO blocks/);
  assert.match(o.hookArgs.sessao, UUID);
  assert.notEqual(o.hookArgs.sessao, id);
  assert.deepEqual(o.hookArgs, { entrada: "dono1", sessao: o.hookArgs.sessao, cron: "r1", repo: "acme/app", pr: "7" });
  // base is repo default branch, by gh
  assert.deepEqual(m.bases, ["acme/app"]);
  assert.ok(m.comandos.some((c) => c.includes("worktree") && c.includes("add") && c.at(-1) === "origin/main"));
  // message to owner: masked, raw
  assert.equal(m.enviados.length, 1);
  assert.ok(m.enviados[0].texto.includes(MASCARA));
  assert.ok(!m.enviados[0].texto.includes(TOKEN));
  assert.deepEqual(m.enviados[0].opcoes, { cru: true });
  assert.equal((await stateOf(m)).estado, "feito");
  // base and head vanish at end
  assert.ok(m.comandos.some((c) => c.includes("worktree") && c.includes("remove")));
  assert.deepEqual(m.pastas(), { bases: [], cabecas: [] });
  const lines = m.log();
  assert.deepEqual(lines.map(({ quando, ...l }) => l), [{ id: "r1", item: "acme/app#7", entregue: true }]);
  assert.ok(!readFileSync(arquivoCronsLog(m.raiz), "utf8").includes(TOKEN));
  assert.equal(m.ex.vivo(), false);
});

test("ran: long text cut; NADA A ENVIAR and empty do not go", async (t) => {
  let reply = "x".repeat(MAX_OWNER_TEXT + 500);
  const m = setUp(t, { rodar: async () => ({ texto: reply }) });
  await enqueue(m, [item(1), item(2), item(3)]);
  await m.ex.tique();
  assert.equal(m.enviados.length, 1);
  assert.ok(m.enviados[0].texto.length <= MAX_OWNER_TEXT);
  assert.equal(MAX_OWNER_TEXT, 3500);
  reply = "NADA A ENVIAR.";
  await m.ex.tique();
  reply = "  ";
  await m.ex.tique();
  assert.equal(m.enviados.length, 1);
  assert.deepEqual((await m.fila.ultimas("r1", 5)).map((l) => l.estado), ["feito", "feito", "feito"]);
  assert.deepEqual(m.log().slice(1).map(({ quando, ...l }) => l), [
    { id: "r1", item: "acme/app#2", entregue: false, motivo: "nada a enviar" },
    { id: "r1", item: "acme/app#3", entregue: false, motivo: "resposta vazia" },
  ]);
});

test("ran, but Telegram failed: item failed with 'entrega falhou'", async (t) => {
  const m = setUp(t);
  await enqueue(m);
  // swaps enviarAoDono for a failing one
  const ex = createRoutineExecutor({ raiz: m.raiz, fila: m.fila, registro: m.registro, github: { baseDoRepo: async () => "main" }, reposDir: m.reposDir, segredos: () => [],
    executar: async (cmd, args) => (cmd === "gh" && args[0] === "auth" ? { status: 0, stdout: TOKEN } : args.includes("add") ? (mkdirSync(args[args.indexOf("--detach") + 1], { recursive: true }), { status: 0 }) : { status: 0, stdout: "https://github.com/acme/app.git" }),
    claudeCode: { rodarRotina: async () => ({ texto: "oi" }) }, enviarAoDono: async () => { throw new Error("Telegram não configurado"); }, agora: () => T0 });
  await ex.tique();
  const l = await stateOf(m);
  assert.equal(l.estado, "falhou");
  assert.equal(l.motivo, "entrega falhou");
});

test("hook request opened during run goes to Telegram", async (t) => {
  const registryBefore = [];
  let fromHook = null;
  const m = setUp(t, { rodar: async (o) => {
    const { sessao } = o.hookArgs;
    const openHookRequest = (s, comando, { chave = `claude-code:${s}`, cron: routine = "r1", toolName = "github__comando" } = {}) => conferir(m.registro, { agente: "dono1", chave, sessao: s, toolName, params: { comando, sessao: s, cron: routine }, canal: "claude-code", cron: routine,
      sim: { titulo: "Você quer fechar a PR no GitHub?", onde: "GitHub · rotina", detalhes: [["Comando", comando]] } }, m.agora()).then((r) => r.aprovacao);
    fromHook = await openHookRequest(sessao, "gh pr close 7");
    registryBefore.push(await openHookRequest("outra-sessao", "gh pr close 8"));
    // same session, but of another routine, conversation or tool: not this run's
    registryBefore.push(await openHookRequest(sessao, "gh pr close 9", { cron: "r9" }));
    registryBefore.push(await openHookRequest(sessao, "gh pr close 10", { chave: "agent:dono1:telegram:direct:1" }));
    registryBefore.push(await openHookRequest(sessao, "gh pr close 11", { toolName: "composio__GMAIL_SEND_EMAIL" }));
    // same command again (claude repeats): same request, not another notice
    await openHookRequest(sessao, "gh pr close 7");
    await until(() => m.enviados.length >= 1);
    await new Promise((r) => setTimeout(r, 60)); // several watcher rounds
    return { texto: "NADA A ENVIAR" };
  } });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.enviados.length, 1, "uma vez por pedido, só o desta execução");
  assert.equal(m.enviados[0].texto, perguntaDoTelegram(fromHook));
  assert.deepEqual(m.enviados[0].opcoes, { cru: true });
  const parsed = await m.registro.ler(fromHook.id);
  assert.equal(parsed.avisadoAoDono, T0, "marcado como avisado");
  // run ended: its request has no one waiting
  assert.equal(parsed.estado, "expirado");
  for (const r of registryBefore) assert.equal((await m.registro.ler(r.id)).avisadoAoDono, undefined, r.id);
  assert.equal((await m.registro.ler(registryBefore[0].id)).estado, "pendente", "de outra sessão: o fim desta não o vence");
});

test("failure: item failed with short reason and owner knows", async (t) => {
  const m = setUp(t, { rodar: async () => { throw new Error(`o claude saiu com código 1 ${"y".repeat(400)}`); } });
  await enqueue(m);
  await m.ex.tique();
  const l = await stateOf(m);
  assert.equal(l.estado, "falhou");
  assert.ok(l.motivo.length <= 120);
  assert.match(l.motivo, /^o claude saiu com código 1/);
  assert.equal(m.enviados.length, 1);
  assert.match(m.enviados[0].texto, /^A rotina "Revisar PRs" não rodou "Corrige login 7": o claude saiu com código 1/);
  assert.deepEqual(m.log().map(({ quando, ...x }) => x), [{ id: "r1", item: "acme/app#7", erro: l.motivo }]);
  // failed midway: base and head vanish the same
  assert.ok(m.comandos.some((c) => c.includes("worktree") && c.includes("remove")));
  assert.deepEqual(m.pastas(), { bases: [], cabecas: [] });
  assert.equal(m.ex.vivo(), false);
});

test("failure: Claude Code ended with error and token does not go in message", async (t) => {
  const m = setUp(t, { rodar: async () => ({ texto: "", erro: `deu ruim com ${TOKEN}` }) });
  await enqueue(m);
  await m.ex.tique();
  const l = await stateOf(m);
  assert.equal(l.estado, "falhou");
  assert.ok(!l.motivo.includes(TOKEN));
  assert.ok(!m.enviados[0].texto.includes(TOKEN));
  assert.ok(!readFileSync(arquivoCronsLog(m.raiz), "utf8").includes(TOKEN));
});

test("limit mid run: back to queue until renewal, without failing", async (t) => {
  const m = setUp(t, { rodar: async () => { throw Object.assign(new Error("limite"), { limite: true }); } });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(await stateOf(m), null, "nem feito nem falhou");
  assert.equal(await m.fila.proximo(["r1"], T0), null, "adiado");
  assert.ok(await m.fila.proximo(["r1"], T0 + 30 * 60_000), "sem hora de renovar: 30 min");
  assert.match(m.enviados[0].texto, /a conta pessoal chegou no limite/);
  assert.deepEqual(m.pastas(), { bases: [], cabecas: [] });
});

test("item stopped midway several times fails without running", async (t) => {
  const m = setUp(t);
  await enqueue(m);
  for (let i = 0; i < MAX_ATTEMPTS; i++) { await m.fila.tomar("r1", "acme/app#7", T0); await m.fila.devolverRodando({ rotinas: ["r1"] }); }
  await m.ex.tique();
  assert.equal(m.chamadas.length, 0);
  const l = await stateOf(m);
  assert.equal(l.estado, "falhou");
  assert.match(l.motivo, /parou 3 vezes/);
});

test("recuperar returns rodando to queue", async (t) => {
  const m = setUp(t, { crons: [cron(), cron({ id: "r2", executor: undefined })] });
  await enqueue(m, [item(1)], "r1");
  await enqueue(m, [item(2)], "r2");
  await m.fila.tomar("r1", "acme/app#1", T0);
  await m.fila.tomar("r2", "acme/app#2", T0);
  // leftovers of a run that died with dashboard (deploy): base, head and a folder not ours
  const leftoverBase = join(m.reposDir, ".worktrees", "rotinas", "11111111-2222-4333-8444-555555555555");
  const leftoverHead = join(m.raiz, "estado", "rotinas", "11111111-2222-4333-8444-555555555555", "cabeca");
  const foreign = join(m.raiz, "estado", "rotinas", "nao-e-uuid");
  for (const p of [leftoverBase, leftoverHead, foreign]) mkdirSync(p, { recursive: true });
  writeFileSync(join(leftoverHead, "pr.diff"), "x");
  // A16: only leftover older than 1 h leaves at boot (another live dashboard's claude keeps folder). New stays.
  m.agora(Date.now() + 30 * 60_000);
  assert.equal(await m.ex.recuperar(), 1);
  assert.ok(existsSync(leftoverBase) && existsSync(leftoverHead), "com menos de 1 h, fica");
  await m.fila.tomar("r1", "acme/app#1", T0);
  m.agora(Date.now() + 2 * 3600_000);
  assert.equal(await m.ex.recuperar(), 1);
  assert.equal((await m.fila.proximo(["r1"], T0)).item, "acme/app#1", "o do claude-code voltou");
  assert.equal(await m.fila.proximo(["r2"], T0), null, "o do agente é do timer: fica");
  assert.ok(!existsSync(leftoverBase));
  assert.ok(!existsSync(join(m.raiz, "estado", "rotinas", "11111111-2222-4333-8444-555555555555")));
  assert.ok(existsSync(foreign));
});

test("database failed writing end: tick does not fall, item stays running and next startup recuperar returns it", async (t) => {
  const m = setUp(t);
  await enqueue(m);
  const originalFinish = m.fila.concluir;
  m.fila.concluir = async () => { throw new Error("banco fora"); };
  await m.ex.tique();
  assert.equal(m.ex.vivo(), false);
  assert.equal(m.chamadas.length, 1);
  assert.equal(await m.fila.proximo(["r1"], T0), null, "rodando");
  assert.ok(m.log().some((l) => l.item === "acme/app#7" && /fim do item/.test(l.erro)), "o log diz que o fim não foi gravado");
  m.fila.concluir = originalFinish;
  assert.equal(await m.ex.recuperar(), 1);
  assert.equal((await m.fila.proximo(["r1"], T0)).item, "acme/app#7");
});

test("token interleaved with invisibles does not reassemble in reason, log or notice", async (t) => {
  const hidden = TOKEN.split("").join("\u200b");
  const m = setUp(t, { rodar: async () => { throw new Error(`falhou: ${hidden}`); } });
  await enqueue(m);
  await m.ex.tique();
  const l = await stateOf(m);
  assert.equal(l.estado, "falhou");
  assert.ok(!l.motivo.includes(TOKEN), l.motivo);
  assert.ok(l.motivo.includes(MASCARA));
  assert.ok(!readFileSync(arquivoCronsLog(m.raiz), "utf8").includes(TOKEN));
  assert.ok(!m.enviados[0].texto.replace(/\u200b/g, "").includes(TOKEN));
});

test("final text: invisibles and bidi leave before mask", async (t) => {
  const m = setUp(t, { rodar: async () => ({ texto: `ok ${TOKEN.split("").join("\u2060")} \u202Efim` }) });
  await enqueue(m);
  await m.ex.tique();
  assert.ok(!m.enviados[0].texto.includes(TOKEN));
  assert.doesNotMatch(m.enviados[0].texto, /[\u200b\u2060\u202e]/);
  assert.ok(m.enviados[0].texto.includes(MASCARA));
});

test("database failed postponing for limit: tick does not fall, log says, nothing runs", async (t) => {
  const m = setUp(t);
  mkdirSync(join(m.raiz, "estado", "claude-code"), { recursive: true });
  writeFileSync(join(m.raiz, "estado", "claude-code", "limites.json"), JSON.stringify({ pessoal: { janelas: { cincoHoras: { uso: 1, renovaEm: T0 + 3600_000 } }, lidoEm: T0 } }));
  await enqueue(m);
  m.fila.adiar = async () => { throw new Error("banco fora"); };
  await m.ex.tique();
  assert.equal(m.ex.vivo(), false);
  assert.equal(m.chamadas.length, 0);
  assert.deepEqual(m.enviados, [], "sem adiar, sem aviso de limite");
  assert.ok(m.log().some((l) => l.item === "acme/app#7" && l.erro === "não adiei o item na fila"), JSON.stringify(m.log()));
  // the unwritten end line is neutral: falhar also runs before tomar (item still queued, not running)
  m.fila.concluir = async () => { throw new Error("banco fora"); };
  writeFileSync(arquivoCrons(m.raiz), JSON.stringify([cron({ pessoa: "colab" })]));
  await m.ex.tique();
  assert.equal(m.log().find((l) => /fim do item/.test(l.erro ?? ""))?.erro, "não gravei o fim do item na fila");
});

test("deploy midway: recuperar expires hook request of dead run and Telegram yes decides new one's", async (t) => {
  const m = setUp(t);
  const openHookRequest = (sessao, comando, extra = {}) => conferir(m.registro, { agente: "dono1", chave: `claude-code:${sessao}`, sessao, toolName: "github__comando", params: { comando, sessao, cron: "r1" }, canal: "claude-code", cron: "r1",
    sim: { titulo: "Você quer fechar a PR no GitHub?", onde: "GitHub · rotina", detalhes: [["Comando", comando]] }, ...extra }, T0).then((r) => r.aprovacao);
  // the run that died with dashboard left an already warned request
  const older = await openHookRequest("11111111-1111-4111-8111-111111111111", "gh pr close 7");
  await marcarAvisadoAoDono(m.registro, older, T0);
  // requests not from a claude-code routine hook stay
  const ofOtherRoutine = await openHookRequest("22222222-2222-4222-8222-222222222222", "gh pr close 8", { cron: "r-agente" });
  const fromChat = (await conferir(m.registro, { agente: "dono1", chave: "agent:dono1:explicit:x", sessao: "x", toolName: "composio__GMAIL_SEND_EMAIL", params: { to: "a" } }, T0)).aprovacao;
  m.agora(T0 + 60_000);
  await m.ex.recuperar();
  assert.equal((await m.registro.ler(older.id)).estado, "expirado");
  assert.equal((await m.registro.ler(ofOtherRoutine.id)).estado, "pendente");
  assert.equal((await m.registro.ler(fromChat.id)).estado, "pendente");
  await m.registro.trocar({ ...(await m.registro.ler(ofOtherRoutine.id)), estado: "expirado" }, "pendente");
  await m.registro.trocar({ ...(await m.registro.ler(fromChat.id)), estado: "expirado" }, "pendente");
  // rerun asks again: Telegram "yes" decides the new
  const fresh = await openHookRequest("33333333-3333-4333-8333-333333333333", "gh pr close 7");
  await marcarAvisadoAoDono(m.registro, fresh, T0 + 60_000);
  assert.equal((await alvoDoSim(m.registro, "dono1", "agent:dono1:telegram:direct:1", T0 + 60_000 + SIM_DO_HOOK_MS, "sim"))?.id, fresh.id);
});

test("idle tick deletes leftovers over 1 h old", async (t) => {
  const m = setUp(t);
  const leftover = join(m.raiz, "estado", "rotinas", "11111111-2222-4333-8444-555555555555");
  mkdirSync(leftover, { recursive: true });
  m.agora(Date.now() + 50 * 60_000);
  await m.ex.tique();
  assert.ok(existsSync(leftover), "nova: fica");
  m.agora(Date.now() + 2 * 3600_000);
  await m.ex.tique();
  assert.ok(!existsSync(leftover));
});

test("routine stopped being owner's or account vanished: fails without running", async (t) => {
  for (const [name, c] of [["não é do dono", cron({ pessoa: "colab" })], ["conta sumiu", cron({ executor: { tipo: "claude-code", conta: "trabalho", repo: "acme/app" } })]]) {
    const m = setUp(t, { crons: [c] });
    await enqueue(m);
    await m.ex.tique();
    assert.equal(m.chamadas.length, 0, name);
    assert.deepEqual(m.comandos, [], `${name}: nem clonou nem pediu o token`);
    const l = await stateOf(m);
    assert.equal(l?.estado, "falhou", name);
    assert.match(m.log()[0].erro, /dono|conta/, name);
  }
  // account exists with contasClaude on: runs
  const m = setUp(t, { crons: [cron({ executor: { tipo: "claude-code", conta: "trabalho", repo: "acme/app" } })], contas: { padrao: "pessoal", contas: [{ nome: "pessoal" }, { nome: "trabalho" }] } });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.chamadas[0].conta, "trabalho");
});

test("porEntrega: preparar picks base and target, request and then in place of generic", async (t) => {
  const seen = [];
  const porEntrega = {
    review: {
      preparar: async (ctx) => {
        seen.push(["preparar", ctx]);
        assert.ok(existsSync(ctx.execucao.cabeca), "a cabeça já existe para o preparar gravar");
        writeFileSync(join(ctx.execucao.cabeca, "pr.diff"), "diff");
        return { base: "develop", hookArgs: { repo: "acme/app", pr: "9", entrada: "intruso" }, estado: { manual: false } };
      },
      pedido: async (ctx, state) => { seen.push(["pedido", state]); return "REVIEW PEDIDO"; },
      depois: async (ctx, state, result) => { seen.push(["depois", state, result.texto]); },
    },
  };
  const m = setUp(t, { crons: [cron({ entrega: "review" })], porEntrega, rodar: async () => ({ texto: "Revisado." }) });
  await enqueue(m);
  await m.ex.tique();
  const ctx = seen[0][1];
  assert.deepEqual(Object.keys(ctx).sort(), ["cron", "dados", "enviarAoDono", "execucao", "exigirToken", "github", "id", "pessoa", "raiz", "registro"]);
  assert.equal(ctx.id, "acme/app#7");
  assert.equal(ctx.execucao.tentativas, 1);
  assert.deepEqual(m.bases, [], "a base veio do preparar");
  assert.ok(m.comandos.some((c) => c.includes("add") && c.at(-1) === "origin/develop"));
  assert.equal(m.chamadas[0].texto, "REVIEW PEDIDO");
  assert.deepEqual(m.chamadas[0].hookArgs, { entrada: "dono1", sessao: m.chamadas[0].hookArgs.sessao, cron: "r1", repo: "acme/app", pr: "9" }, "do preparar só repo e pr");
  assert.equal(m.chamadas[0].extraDirs[0], ctx.execucao.cabeca);
  assert.deepEqual(seen.slice(1), [["pedido", { manual: false }], ["depois", { manual: false }, "Revisado."]]);
  assert.deepEqual(m.enviados, [], "o genérico não manda o texto final");
  assert.equal((await stateOf(m)).estado, "feito");
  assert.deepEqual(m.pastas(), { bases: [], cabecas: [] });
});

test("porEntrega: pular completes without running; unknown delivery fails", async (t) => {
  const porEntrega = { review: { preparar: async () => ({ pular: { estado: "feito", motivo: "PR fechada" } }), pedido: async () => "x", depois: async () => {} } };
  const m = setUp(t, { crons: [cron({ entrega: "review" })], porEntrega });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.chamadas.length, 0);
  assert.deepEqual(m.comandos, [["gh", "auth", "token"]], "só o token (antes do preparar); nem clonou");
  const l = await stateOf(m);
  assert.deepEqual([l.estado, l.motivo], ["feito", "PR fechada"]);
  assert.equal(m.log()[0].entregue, false);
  assert.deepEqual(m.pastas(), { bases: [], cabecas: [] });

  const n = setUp(t, { crons: [cron({ entrega: "outra" })], porEntrega });
  await enqueue(n);
  await n.ex.tique();
  assert.equal(n.chamadas.length, 0);
  assert.equal((await stateOf(n)).estado, "falhou");
});

test("review delivery with non-PR trigger: item fails without running or cloning", async (t) => {
  for (const gatilho of [{ tipo: "github", alvo: "issues", consulta: "is:open" }, { tipo: "composio", toolkit: "GMAIL", tool: "GMAIL_FETCH_EMAILS", args: {}, lista: "m", campoId: "id", resumo: [], conta: "c1" }]) {
    const m = setUp(t, { crons: [cron({ entrega: "review", gatilho })] });
    await enqueue(m);
    await m.ex.tique();
    assert.equal(m.chamadas.length, 0);
    assert.deepEqual(m.comandos, []);
    const l = await stateOf(m);
    assert.equal(l.estado, "falhou");
    assert.match(l.motivo, /review/);
  }
});

test("without given porEntrega, review delivery is review.mjs's", async (t) => {
  const m = setUp(t, { crons: [cron({ entrega: "review" })] });
  await enqueue(m);
  await m.ex.tique();
  // montar fake github only has baseDoRepo: review preparar calls lerPR and fails, without running claude
  assert.equal(m.chamadas.length, 0);
  assert.equal((await stateOf(m)).estado, "falhou");
  assert.doesNotMatch(m.log()[0].erro, /entrega desconhecida/);
});

test("porEntrega: token already masks preparar notice; pular with notice logs delivered; anotar writes in item before running", async (t) => {
  const porEntrega = { review: {
    preparar: async (ctx) => { await ctx.enviarAoDono(`adotado: ${TOKEN}`); return { pular: { estado: "feito", motivo: "rascunho da execução anterior", entregue: true } }; },
    pedido: async () => "x", depois: async () => {},
  } };
  const m = setUp(t, { crons: [cron({ entrega: "review" })], porEntrega });
  await enqueue(m);
  await m.ex.tique();
  assert.equal(m.enviados.length, 1);
  assert.ok(!m.enviados[0].texto.includes(TOKEN) && m.enviados[0].texto.includes(MASCARA), "mascarado com o token do servidor");
  assert.equal(m.log()[0].entregue, true);

  const seen = [];
  const noting = { review: {
    preparar: async () => ({ base: "main", anotar: { manual: true }, estado: {} }),
    pedido: async () => "x", depois: async (ctx) => { seen.push(ctx.dados); },
  } };
  const n = setUp(t, { crons: [cron({ entrega: "review" })], porEntrega: noting });
  await enqueue(n);
  await n.ex.tique();
  assert.equal(n.chamadas.length, 1);
  assert.deepEqual((await stateOf(n)).dados.entrega, { manual: true }, "gravado no item");

  // database does not write note: does not run
  const o = setUp(t, { crons: [cron({ entrega: "review" })], porEntrega: noting });
  o.fila.anotarEntrega = async () => false;
  await enqueue(o);
  await o.ex.tique();
  assert.equal(o.chamadas.length, 0);
  assert.equal((await stateOf(o)).estado, "falhou");
});

test("read-only repo (repos.soLeitura): clone without push and fetch by checked path; outside list, common fetch", async (t) => {
  for (const [repos, readOnly] of [[{ soLeitura: ["acme/app"] }, true], [null, false]]) {
    const m = setUp(t, { repos });
    await enqueue(m);
    await m.ex.tique();
    const pushurl = m.comandos.some((c) => c[0] === "git" && c.includes("remote.origin.pushurl"));
    const checked = m.comandos.some((c) => c[0] === "git" && c.includes("--local") && c.includes("--list"));
    const commonFetch = m.comandos.some((c) => c[0] === "git" && c.includes("fetch") && c.includes("main"));
    assert.equal(pushurl, readOnly, `pushurl ${JSON.stringify(repos)}`);
    assert.equal(checked, readOnly, `config conferida ${JSON.stringify(repos)}`);
    assert.equal(commonFetch, !readOnly, `fetch comum ${JSON.stringify(repos)}`);
    const folder = m.comandos.find((c) => c[0] === "gh" && c[1] === "repo" && c[2] === "clone")?.[4] ?? "";
    assert.match(folder.replace(/\\/g, "/"), readOnly ? /\/app$/ : /\/acme--app$/);
  }
});

test("with owner in English, notice of routine that did not run comes whole in English", async (t) => {
  idiomaDeTeste(t, { perfis: { rui: "en" } });
  const m = setUp(t, { rodar: async () => { throw new Error("o gh do servidor não está logado"); } });
  await enqueue(m);
  await m.ex.tique();
  assert.match(m.enviados[0].texto, /^The routine "Revisar PRs" didn't run .+: the server's gh is not signed in\.$/);
});
