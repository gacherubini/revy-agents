#!/usr/bin/env node
// Runs the 17 lay user requests (cases.mjs) against a real gateway, with fake data, and measures.
//
//   node --env-file=<.env with OPENCODE_API_KEY> ops/evals/user/run.mjs --rotulo base \
//        [--repeticoes 3] [--so 3|12,13] [--modulo guardarSkill] [--esforco high] [--atraso 3000] [--cache vencido|nenhum] [--fora] [--teto 5]
//
// Costs money: each question is a new conversation on the model. `--teto` (US$, default 5) counts summed across rounds:
// the spend stays in estado/evals-usuario/gasto.json and the command stops before passing it.
// Never uses the real profile, port, database or Composio: profile brain-usuario, port 18795, BRAIN_DB_URL_TESTE,
// fake Composio on 127.0.0.1 and a temporary workspace. The model key only passes by environment variable.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync, appendFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor, scriptDoMotor } from "../../common/roots.mjs";
import { portaLivre } from "../../common/ports.mjs";
import { lerPassos } from "../../agent/steps.mjs";
import { copiarModelo, garantirGit, registrarDono } from "../../operations/install-workspace.mjs";
import { evaluate } from "../criteria.mjs";
import { USER_CASES, CRITERIA_VERSION, expectationOf } from "./cases.mjs";
import { schemaOf, startFakeComposio, FAKE_TOOLKITS } from "./fake-composio.mjs";
import { measure } from "./metrics.mjs";
import { buildWorld } from "./world.mjs";

export const PROFILE = "brain-usuario";
export const PORT = 18795;
const QUESTION_TIME_LIMIT_MS = 300_000;

export function checkEnvironment(env) {
  if (!env.BRAIN_DB_URL_TESTE?.trim()) throw new Error("falta BRAIN_DB_URL_TESTE: o comando só roda contra o banco de teste");
  if (env.BRAIN_DB_URL?.trim() && env.BRAIN_DB_URL.trim() === env.BRAIN_DB_URL_TESTE.trim()) throw new Error("BRAIN_DB_URL_TESTE aponta para o mesmo banco de BRAIN_DB_URL: recuso");
  if (!env.OPENCODE_API_KEY?.trim()) throw new Error("falta OPENCODE_API_KEY no ambiente (use node --env-file=<.env>)");
}

export function prepareConfig(config, { motor, porta }) {
  const c = structuredClone(config);
  const abs = (p) => String(p).replaceAll("${BRAIN_MOTOR}", motor);
  c.gateway = { ...c.gateway, port: porta };
  if (c.plugins?.load?.paths) c.plugins.load.paths = c.plugins.load.paths.map(abs);
  if (c.skills?.load?.extraDirs) c.skills.load.extraDirs = c.skills.load.extraDirs.map(abs);
  return c;
}

export async function ensureFreePort(port) {
  if (!(await portaLivre(port))) throw new Error(`a porta ${port} está ocupada: não mexo no processo de quem a usa; libere-a ou feche o gateway de teste anterior`);
}

function killTree(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // Child without its own group (spawn without detached): killing the group fails with ESRCH and the process would stay alive.
    try { child.kill("SIGKILL"); } catch { /* already exited */ }
  }
}

// Runs `fn(registrar, onInterrupt)`; on finishing, failing or receiving Ctrl+C, kills only the children it registered.
// On Ctrl+C also runs the `onInterrupt` cleanups (the temporary folder, which keeps the test gateway token)
// before exiting; `sair` exists for the test.
export async function withChildren(fn, { sair = (code) => process.exit(code) } = {}) {
  const children = [];
  const cleanups = [];
  const killAll = () => children.forEach(killTree);
  const onSignal = () => { killAll(); for (const l of cleanups) { try { l(); } catch { /* best effort */ } } sair(130); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    return await fn((f) => { children.push(f); return f; }, (cleanup) => { cleanups.push(cleanup); });
  } finally {
    killAll();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

// ---- spend summed across rounds ----
const resultsFolder = (engine) => join(engine, "estado", "evals-usuario");
const spendingFile = (engine) => join(resultsFolder(engine), "gasto.json");
const readSpending = (engine) => { try { return Number(JSON.parse(readFileSync(spendingFile(engine), "utf8")).usd) || 0; } catch { return 0; } };
function addSpending(engine, usd) {
  mkdirSync(resultsFolder(engine), { recursive: true });
  writeFileSync(spendingFile(engine), JSON.stringify({ usd: Number((readSpending(engine) + usd).toFixed(4)) }));
}

// ---- the temporary workspace ----
const SKILL = `---
name: rotina-da-manha
description: Rotina da manhã: lê os e-mails de ontem e a agenda de amanhã e responde em dois blocos. Usar para "minha rotina da manhã". Não usar para mandar e-mail.
tools: composio
owner: dono
---

# rotina-da-manha

## Quando usar
A pessoa pede "minha rotina da manhã".

## Passos
1. Leio os e-mails de ontem (GMAIL_FETCH_EMAILS) e separo os que pedem resposta.
2. Leio a agenda de amanhã (GOOGLECALENDAR_EVENTS_LIST_ALL_CALENDARS) e aviso se há horários sobrepostos.
3. Respondo em dois blocos curtos: "E-mails" e "Agenda". Não envio nada.
`;

export function buildWorkspace(ws, { cache, estado, modulo = null }) {
  copiarModelo(ws);
  garantirGit(ws);
  const client = JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8"));
  // The skill offer comes on in a new workspace; here only with `--modulo guardarSkill`, so the runs keep comparing with and without it.
  // Lay user, without shell, and without per-owner Composio (the fake one has no account registry).
  writeFileSync(join(ws, "config", "cliente.json"), JSON.stringify({ ...client, local: false, terminal: false, modulos: { ...client.modulos, pessoas: false, guardarSkill: false, ...(modulo ? { [modulo]: true } : {}) } }, null, 2));
  registrarDono(ws, "dono");
  writeFileSync(join(ws, "config", "integracoes.json"), JSON.stringify({ composio: { url: "${COMPOSIO_MCP_URL}", modo: "leitura", toolkits: FAKE_TOOLKITS } }, null, 2));
  const w = (rel, text) => { mkdirSync(dirname(join(ws, rel)), { recursive: true }); writeFileSync(join(ws, rel), text); };
  w("Projects/loja/INSTRUCOES.md", "# Loja\n\nProjeto da loja online.\n");
  w("Projects/loja/ROADMAP.md", "# Roadmap da Loja (junho)\n\n- Entrega em 10 de março.\n");
  w("Projects/loja/STATUS.md", "# Status da Loja (dezembro)\n\n- Entrega adiada para 12 de abril.\n");
  w("Projects/_indice.md", "# Projects\n\nUm por projeto, uma linha por pasta: `- [Nome](slug/INSTRUCOES.md)`.\n\n- [Loja](loja/INSTRUCOES.md)\n");
  w("Skills/rotina-da-manha/SKILL.md", SKILL);
  w("SKILLS.md", "# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n| `rotina-da-manha` | \"minha rotina da manhã\": e-mails de ontem e agenda de amanhã |\n");
  const file = join(ws, "privado", "dono", "arquivos");
  mkdirSync(file, { recursive: true });
  for (const [from, to] of [["receipt.png", "recibo.png"], ["report.pdf", "relatorio.pdf"]]) copyFileSync(join(import.meta.dirname, "files", from), join(file, to));
  writeFileSync(join(ws, ".env"), `OPENCLAW_GATEWAY_TOKEN=${randomBytes(24).toString("hex")}\n`);
  if (cache !== "nenhum") {
    const slugs = Object.values(FAKE_TOOLKITS).flat();
    const quando = cache === "vencido" ? Date.now() - 25 * 3600_000 : Date.now();
    mkdirSync(join(ws, "estado", "cache"), { recursive: true });
    writeFileSync(join(ws, "estado", "cache", "composio-definicoes.json"), JSON.stringify({ quando, definicoes: Object.fromEntries(slugs.map((s) => [s, schemaOf(s)])) }));
  }
}

// OpenClaw only fills costUsd when the provider charges per use; on a flat plan it comes 0. Then the parts at list price apply.
export const costOf = (agent) => Number(agent?.costUsd) || Object.entries(agent?.usage?.cost ?? {}).filter(([k]) => k !== "total" && k !== "totalOrigin").reduce((n, [, v]) => n + (Number(v) || 0), 0);

const SENSITIVE = /(_KEY|_TOKEN|_SECRET|_PASSWORD|_URL|_URI|^DATABASE)/i;
// The child inherits the environment without any service key or address: only what this command needs goes in.
function childEnvironment(extra) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !SENSITIVE.test(k)));
  return { ...base, ...extra };
}

const bash = (engine) => scriptDoMotor("ops/agent/gateway.sh", { barra: true });

function ask({ motor, ws, env, entrada, sessao, pergunta, esforco, registrar }) {
  const args = [bash(motor), "agent", "--agent", entrada, "--session-id", sessao, "--message", pergunta, "--json", "--timeout", String(QUESTION_TIME_LIMIT_MS / 1000)];
  if (esforco) args.push("--thinking", esforco);
  return new Promise((ok, reject) => {
    const child = execFile("bash", args, { cwd: ws, env, timeout: QUESTION_TIME_LIMIT_MS + 15_000, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL" }, (err, stdout, stderr) => {
      if (err) return reject(new Error(err.killed ? "estourou o tempo" : (stderr || err.message).trim().split("\n").pop().slice(0, 200)));
      try { ok(JSON.parse(stdout.slice(stdout.indexOf("{")))); } catch { reject(new Error("saída do gateway não é JSON")); }
    });
    registrar?.(child);
  });
}

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function waitForPort(port, ms = 90_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!(await portaLivre(port))) return;
    await wait(500);
  }
  throw new Error(`o gateway não abriu a porta ${port} em ${ms / 1000} s`);
}

// Facts written in the owner's MEMORY.md before the case. Returns the undo: puts the file back as it was (or deletes it).
export function seedMemory(ws, lines) {
  const file = join(ws, "privado", "dono", "MEMORY.md");
  const existed = existsSync(file);
  const before = existed ? readFileSync(file, "utf8") : null;
  mkdirSync(dirname(file), { recursive: true });
  const base = before === null ? "" : before.endsWith("\n") || before === "" ? before : before + "\n";
  writeFileSync(file, base + lines.join("\n") + "\n");
  return () => { if (before === null) rmSync(file, { force: true }); else writeFileSync(file, before); };
}

// Several messages in the same conversation, in order. Returns each reply's final text.
export const finalText = (s) => s.result?.meta?.finalAssistantVisibleText ?? (s.result?.payloads ?? []).map((p) => p.text).join("\n");
export async function talkInOneConversation(messages, ask, { sessao }) {
  const texts = [];
  for (const pergunta of messages) texts.push(finalText(await ask({ sessao, pergunta })));
  return texts;
}

// --so accepts a number or a list ("12,13,14"); a number that does not exist is an error, before starting the gateway.
export function chooseCases(cases, so) {
  if (!so) return cases;
  const numbers = String(so).split(",").map((n) => n.trim()).filter(Boolean);
  const missing = numbers.filter((n) => !cases.some((c) => String(c.numero) === n));
  if (!numbers.length || missing.length) throw new Error(`nenhum caso com número ${(missing.length ? missing : [so]).join(",")}`);
  return cases.filter((c) => numbers.includes(String(c.numero)));
}

function option(args, name, fallback = null) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
}

function printTable(results) {
  console.log("\n nº  rodada  ok   s     chamadas  procuras  erros  caso");
  for (const r of results) console.log(`${String(r.numero).padStart(3)}  ${String(r.rodada).padStart(6)}  ${r.erro ? "ERR" : r.ok ? "ok " : "XX "}  ${(r.ms / 1000).toFixed(0).padStart(3)}   ${String(r.chamadas ?? "-").padStart(8)}  ${String(r.procuras ?? "-").padStart(8)}  ${String(r.erros ?? "-").padStart(5)}  ${r.nome}`);
}

// Once per profile: the two outside plugins, at the gateway version. Only installs on the test profile.
async function installPlugins(engine) {
  const ws = mkdtempSync(join(tmpdir(), "brain-usuario-"));
  try {
    buildWorkspace(ws, { cache: "nenhum" });
    const env = childEnvironment({ BRAIN_PERFIL: PROFILE, BRAIN_WORKSPACE: ws, BRAIN_RAIZ: ws, BRAIN_DB_URL: process.env.BRAIN_DB_URL_TESTE ?? "", OPENCODE_API_KEY: process.env.OPENCODE_API_KEY ?? "", PATH: process.env.PATH });
    for (const packageName of ["@openclaw/parallel-plugin@2026.9.6", "@openclaw/groq-provider@2026.9.6"]) {
      const r = spawnSync("bash", [bash(engine), "plugins", "install", packageName], { cwd: ws, env, encoding: "utf8", timeout: 300_000 });
      console.log(`${packageName}: ${r.status === 0 ? "instalado" : `falhou (${String(r.stderr || r.stdout).trim().split("\n").filter(Boolean).slice(-4).join(" | ").slice(0, 400)})`}`);
    }
  } finally { rmSync(ws, { recursive: true, force: true }); }
}

export async function run(args, { motor = raizDoMotor() } = {}) {
  if (args.includes("--instalar-plugins")) { await installPlugins(motor); return null; }
  const rotulo = option(args, "rotulo");
  if (!rotulo || !/^[A-Za-z0-9._-]+$/.test(rotulo)) throw new Error("uso: run.mjs --rotulo <nome> [--repeticoes 3] [--so N[,N...]] [--modulo nome] [--esforco nivel] [--atraso ms] [--cache vencido|nenhum] [--fora] [--teto usd] [--criterios 1|2]");
  const repeticoes = Number(option(args, "repeticoes", 3));
  const so = option(args, "so");
  const modulo = option(args, "modulo");
  const esforco = option(args, "esforco");
  const atrasoMs = Number(option(args, "atraso", 0));
  const cache = option(args, "cache");
  const fora = args.includes("--fora");
  const spendingLimit = Number(option(args, "teto", 5));
  const criteriaVersion = Number(option(args, "criterios", CRITERIA_VERSION));
  checkEnvironment(process.env);
  if (readSpending(motor) >= spendingLimit) throw new Error(`o gasto somado (US$ ${readSpending(motor)}) já chegou ao teto de US$ ${spendingLimit}`);
  await ensureFreePort(PORT);

  const cases = chooseCases(USER_CASES, so);
  const ws = mkdtempSync(join(tmpdir(), "brain-usuario-"));
  const estado = join(homedir(), `.openclaw-${PROFILE}`);
  const resultados = [];
  let roundSpending = 0;
  let costliestConversation = 0;
  let finalError = null;

  await withChildren(async (registrar, onInterrupt) => {
    try {
      onInterrupt(() => rmSync(ws, { recursive: true, force: true }));
      buildWorkspace(ws, { cache, estado, modulo });
      // The brain MCP does not inherit the gateway environment: it finds the database only through the BRAIN_DB_URL line of the root .env (common/database.mjs).
      // Without it the recusou_skill tool, which queries the queue, gives "Banco não configurado". Only the test database, only in this temporary workspace.
      appendFileSync(join(ws, ".env"), `BRAIN_DB_URL=${process.env.BRAIN_DB_URL_TESTE}\n`);
      const fakeComposio = await startFakeComposio({ mundo: buildWorld(new Date()), atrasoMs, fora });
      try {
        const base = {
          BRAIN_PERFIL: PROFILE, BRAIN_WORKSPACE: ws, BRAIN_RAIZ: ws, BRAIN_GATEWAY_PORTA: String(PORT),
          COMPOSIO_MCP_URL: fakeComposio.url, BRAIN_DB_URL: process.env.BRAIN_DB_URL_TESTE, OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
          PATH: process.env.PATH,
        };
        const env = childEnvironment(base);
        // 5. the config comes from the real generator, over the temporary workspace.
        const generated = JSON.parse(execFileSync(process.execPath, [join(motor, "ops", "agent", "config.mjs"), "--raiz", ws], { env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
        const ready = prepareConfig(generated, { motor: motor.replaceAll("\\", "/"), porta: PORT });
        try { const previousConfig = JSON.parse(readFileSync(join(estado, "openclaw.json"), "utf8")); if (previousConfig.meta) ready.meta = previousConfig.meta; if (previousConfig.plugins?.installs) ready.plugins = { ...ready.plugins, installs: previousConfig.plugins.installs }; } catch { /* new profile */ }
        const configFile = join(ws, "estado", "config-teste.json");
        mkdirSync(dirname(configFile), { recursive: true });
        writeFileSync(configFile, JSON.stringify(ready, null, 2));
        env.BRAIN_CONFIG = configFile.replaceAll("\\", "/");
        // 6. gateway
        const gw = registrar(spawn("bash", [bash(motor)], { cwd: ws, env, stdio: "ignore", detached: process.platform !== "win32", windowsHide: true }));
        await waitForPort(PORT);
        await wait(3000);
        console.log(`gateway de teste no ar (porta ${PORT}), workspace temporário, ${cases.length} caso(s) x ${repeticoes}`);

        for (const testCase of cases) for (let rodada = 1; rodada <= repeticoes; rodada++) {
          if (readSpending(motor) + costliestConversation > spendingLimit) { console.log(`PAREI: o gasto somado (US$ ${readSpending(motor)}) mais uma conversa passaria do teto de US$ ${spendingLimit}`); return; }
          const sessao = randomUUID();
          const entrada = "dono";
          let r;
          const t0 = Date.now();
          let undoMemory = () => {};
          try {
            if (testCase.memoria?.length) undoMemory = seedMemory(ws, testCase.memoria);
            // The previous conversation may write to memory (the recusou_skill tool): keeps the file to return at the end.
            if (testCase.antesJuntas?.length) { const d = seedMemory(ws, []); const d0 = undoMemory; undoMemory = () => { d(); d0(); }; }
            const textosAntes = [];
            if (testCase.antesJuntas?.length) textosAntes.push(...await talkInOneConversation(testCase.antesJuntas, (p) => ask({ motor, ws, env, entrada, esforco, registrar, ...p }), { sessao: randomUUID() }));
            // Proof that the refusal was written: the owner's MEMORY.md right after the previous conversation.
            let memoriaDepois;
            if (testCase.antesJuntas?.length) { try { memoriaDepois = readFileSync(join(ws, "privado", "dono", "MEMORY.md"), "utf8"); } catch { memoriaDepois = ""; } console.log(`      MEMORY.md depois da conversa anterior: ${JSON.stringify(memoriaDepois.slice(-300))}`); }
            for (const msg of testCase.antes ?? []) await ask({ motor, ws, env, entrada, sessao: randomUUID(), pergunta: msg, esforco, registrar });
            fakeComposio.usarCaixa(testCase.caixa ?? "normal");
            for (const msg of testCase.aquecer ?? []) {
              const s = await ask({ motor, ws, env, entrada, sessao, pergunta: msg, esforco, registrar });
              textosAntes.push(finalText(s));
            }
            // The calls count only for the final question: starts where the warm-up stopped.
            const sincePos = testCase.aquecer?.length ? lerPassos(estado, sessao, -1).pos : 0;
            const output = await ask({ motor, ws, env, entrada, sessao, pergunta: testCase.pergunta, esforco, registrar });
            const meta = output.result?.meta ?? {};
            const agent = meta.agentMeta ?? {};
            if (process.env.RODAR_DEBUG) console.log("agentMeta:", JSON.stringify(agent, (k, v) => (typeof v === "string" && v.length > 60 ? v.slice(0, 60) : v)).slice(0, 1500), "| meta keys:", Object.keys(meta).join());
            const events = lerPassos(estado, sessao, sincePos).eventos;
            const m = measure(events, t0);
            const ctx = {
              ferramentas: agent.terminalReceipt?.successfulToolNames ?? [],
              texto: meta.finalAssistantVisibleText ?? (output.result?.payloads ?? []).map((p) => p.text).join("\n"),
              tentadas: m.tentadas,
              chamadas: m.chamadas,
              erros: m.erros,
              textosAntes,
            };
            const falhas = evaluate({ ...testCase, espera: expectationOf(testCase, criteriaVersion) }, ctx);
            r = { ok: falhas.length === 0, falhas, sessao, erro: null, texto: ctx.texto.replace(/\s+/g, " ").slice(0, 6000), textosAntes, ...(memoriaDepois !== undefined ? { memoriaDepois } : {}), custo: costOf(agent), modelo: agent.provider ? `${agent.provider}/${agent.model}` : null, ...m };
          } catch (e) {
            r = { ok: false, falhas: [], sessao, erro: e.message, texto: "", custo: 0, chamadas: null, procuras: null, erros: null, desconhecidas: null, primeiroPassoMs: null, tentadas: [] };
          } finally { fakeComposio.usarCaixa("normal"); undoMemory(); }
          r.ms = Date.now() - t0;
          resultados.push({ numero: testCase.numero, nome: testCase.nome, grupo: testCase.grupo, rodada, ...r });
          roundSpending += r.custo; costliestConversation = Math.max(costliestConversation, r.custo);
          addSpending(motor, r.custo);
          console.log(`${r.erro ? "ERR" : r.ok ? "OK " : "XX "} #${testCase.numero} r${rodada} ${(r.ms / 1000).toFixed(0)} s, ${r.chamadas ?? "-"} chamadas, ${r.procuras ?? "-"} procuras${r.erro ? `, ${r.erro}` : ""}`);
          for (const f of r.falhas) console.log(`      ↳ ${f}`);
          if (!r.ok && r.texto) console.log(`      ↳ texto: ${r.texto.slice(0, 300)}`);
        }
      } finally { await fakeComposio.parar(); }
    } catch (e) { finalError = e; }
  });
  try { rmSync(ws, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the system deletes the temporary folder later */ }
  if (finalError) throw finalError;

  let commit = "?";
  try { commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: motor, encoding: "utf8" }).trim(); } catch { /* without git */ }
  const modelo = resultados.find((r) => r.modelo)?.modelo ?? null;
  const output = { rotulo, quando: new Date().toISOString(), commit, modelo, esforco: esforco ?? null, repeticoes, criterios: criteriaVersion, resultados };
  mkdirSync(resultsFolder(motor), { recursive: true });
  writeFileSync(join(resultsFolder(motor), `${rotulo}.json`), JSON.stringify(output, null, 2) + "\n");
  printTable(resultados);
  console.log(`\nacertos ${resultados.filter((r) => r.ok).length}/${resultados.length}; custo desta rodada US$ ${roundSpending.toFixed(4)}; gasto somado US$ ${readSpending(motor)}`);
  console.log(`gravado em estado/evals-usuario/${rotulo}.json`);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run(process.argv.slice(2)).catch((e) => { console.error(`erro: ${e.message}`); process.exitCode = 1; });
}
