import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, symlinkSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import * as qualidade from "./skills-quality.mjs";
import {
  applyCaseFiles,
  evaluateCase,
  evaluateStatic,
  cacheKey,
  generateSkillsConfig,
  writeCache,
  caseFileHash,
  readCache,
  parseGatewayOutput,
  normalizeTool,
  prepareCaseProfile,
  prepareWorkspace,
  runBehavioral,
  selectCases,
} from "./skills-quality.mjs";
import { arquivoPessoas, relativo } from "../common/paths.mjs";
import { raizDoMotor, scriptDoMotor } from "../common/roots.mjs";

const skillText = (name) => `---
name: ${name}
description: Faz ${name}. Usar para "${name}". Não usar para outra coisa.
tools: brain
owner: dono
---

# ${name}

## Quando usar
Quando pedirem ${name}.

## Quando não usar
Quando o pedido for de outra skill.

## Entradas
O pedido da pessoa.

## Passos
1. Leio o pedido.
2. Respondo.

## Formato de saída
Uma resposta curta.

## Erros conhecidos
Nenhum.

## Exemplos de pedido
- "faz ${name}"
- "${name} agora"
- "preciso de ${name}"

## Casos de teste
Ver \`casos.json\`.

## Aprendizados
_(o agente escreve aqui)_
`;

const caseOf = (nome, expected = {}) => ({ nome, pedido: `pedido ${nome}`, espera: { skill: "demo", ...expected } });

function writeFile(root, rel, text = "") {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  return abs;
}

function fixture({ casos = [caseOf("roteamento", { ferramentas: ["brain__ler"] }), caseOf("formato", { citar: ["x"] })] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "skills-q-"));
  for (const name of ["AGENTS.md", "IDENTITY.md", "SOUL.md", "RULES.md", "USER.md", "WORKSPACE.md", "TOOLS.md", "HEARTBEAT.md"]) {
    writeFile(root, name, `# ${name}\n`);
  }
  writeFile(root, "MEMORY.md", "- fato da empresa\n");
  writeFile(root, "SKILLS.md", "# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n| `demo` | quando demo |\n\nSkill nova: peça.\n");
  writeFile(root, "Skills/demo/SKILL.md", skillText("demo"));
  writeFile(root, "Skills/demo/casos.json", JSON.stringify(casos, null, 2) + "\n");
  writeFile(root, "Spaces/acme/MEMORY.md", "- A Acme fecha no dia 25.\n");
  writeFile(root, "Projects/alfa/MEMORY.md", "- projeto alfa\n");
  writeFile(root, "Resources/design/tokens.json", "{}\n");
  writeFile(root, "Archives/velho.md", "arquivo\n");
  writeFile(root, relativo.pessoas, JSON.stringify({
    gustavo: { dono: true },
    ana: {},
  }, null, 2) + "\n");
  writeFile(root, "privado/gustavo/segredo.md", "não pode copiar\n");
  writeFile(root, ".env", "SEGREDO=1\n");
  writeFile(root, ".git/config", "[core]\n");
  writeFile(root, "node_modules/x/index.js", "module.exports = 1\n");
  writeFile(root, "fila/pendentes.json", "[]\n");
  return root;
}

function cleanUp(t, root) {
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
}

// Runs against fixture: Gustavo's real skills enter in Phase 4 of parity plan.
test("fixture skills pass static check", (t) => {
  const root = fixture();
  cleanUp(t, root);
  const r = evaluateStatic(root);
  assert.equal(r.total, 1);
  assert.equal(r.falharam, 0, JSON.stringify(r.skills.filter((s) => !s.ok), null, 2));
});

test("symlink (external) skill stays out of static", { skip: process.platform === "win32" && "symlink no Windows exige modo de desenvolvedor" }, (t) => {
  const root = fixture();
  cleanUp(t, root);
  const target = mkdtempSync(join(tmpdir(), "skills-ext-"));
  cleanUp(t, target);
  writeFileSync(join(target, "SKILL.md"), "---\nname: externa\n---\n");
  symlinkSync(target, join(root, "Skills", "externa"));
  assert.equal(evaluateStatic(root).total, 1);
});

test("each fixture skill has at least 2 cases", (t) => {
  const root = fixture();
  cleanUp(t, root);
  const r = evaluateStatic(root);
  for (const s of r.skills) assert.ok(s.casos >= 2, `${s.nome} tem ${s.casos} caso(s)`);
});

test("missing skill throws", () => {
  assert.throws(() => evaluateStatic(fixture(), "nao-existe"), /não existe/);
});

test("evaluateCase normalizes tools by suffix and treats source as literal path", () => {
  const testCase = {
    espera: {
      skill: "fonte",
      ferramentas: ["brain__ler", "brain__listar"],
      citar: ["25"],
      naoCitar: ["erro"],
      fonte: "Spaces/acme/MEMORY+final.md",
    },
  };
  assert.deepEqual(normalizeTool("brain_ana__ler"), "brain__ler");
  assert.deepEqual(normalizeTool("brain_ana__listar"), "brain__listar");
  assert.deepEqual(normalizeTool("brain__ler"), "brain__ler");

  const ok = evaluateCase(testCase, {
    texto: "fecha 25\nFonte: Spaces/acme/MEMORY+final.md",
    ferramentas: ["brain_ana__ler", "brain_ana__listar"],
    skill: "fonte",
  });
  assert.deepEqual(ok, { ok: true, erros: [] });

  const bad = evaluateCase(testCase, {
    texto: "erro\nFonte: Spaces/acme/MEMORYXfinal.md",
    ferramentas: ["brain_ana__ler"],
    skill: "fonte",
  });
  assert.equal(bad.ok, false);
  assert.match(bad.erros.join("\n"), /não chamou brain__listar/);
  assert.match(bad.erros.join("\n"), /não citou 25/);
  assert.match(bad.erros.join("\n"), /citou o que não devia: erro/);
  assert.match(bad.erros.join("\n"), /sem Fonte/);
});

test("applyCaseFiles writes fixtures only inside staging", (t) => {
  const root = mkdtempSync(join(tmpdir(), "skills-fixtures-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const written = applyCaseFiles(root, { arquivos: { "Spaces/acme/MEMORY.md": "- 2026-10-01: fato\n" } });
  assert.deepEqual(written, ["Spaces/acme/MEMORY.md"]);
  assert.equal(readFileSync(join(root, "Spaces/acme/MEMORY.md"), "utf8"), "- 2026-10-01: fato\n");
  assert.throws(() => applyCaseFiles(root, { arquivos: { "../fora.md": "x" } }), /fora da cópia/);
  assert.deepEqual(applyCaseFiles(root, { arquivos: "nada" }), []);
  // Fixture does not rewrite skill under test, index or rules.
  for (const rel of ["Skills/demo/SKILL.md", "SKILLS.md", "RULES.md", relativo.pessoas, "privado/ana/MEMORY.md"]) {
    assert.throws(() => applyCaseFiles(root, { arquivos: { [rel]: "x" } }), /fixture só em Spaces\/, Projects\/, Resources\/ ou Archives\//, rel);
  }
});

test("restoreFiles returns copy to pre-case state", (t) => {
  const root = mkdtempSync(join(tmpdir(), "skills-fixtures-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(root, "Spaces/acme"), { recursive: true });
  writeFileSync(join(root, "Spaces/acme/MEMORY.md"), "original\n");
  const testCase = { arquivos: { "Spaces/acme/MEMORY.md": "do caso\n", "Spaces/acme/novo.md": "novo\n" } };
  const before = qualidade.snapshotFiles(root, testCase);
  applyCaseFiles(root, testCase);
  qualidade.restoreFiles(root, before);
  assert.equal(readFileSync(join(root, "Spaces/acme/MEMORY.md"), "utf8"), "original\n");
  assert.equal(existsSync(join(root, "Spaces/acme/novo.md")), false);
});

test("evaluateCase accepts expected skill among opened and lists all when missing", () => {
  const testCase = { espera: { skill: "promover" } };
  assert.equal(evaluateCase(testCase, { skill: "anotar", skills: ["anotar", "promover"] }).ok, true);
  const missing = evaluateCase(testCase, { skill: "anotar", skills: ["anotar", "ensino"] });
  assert.equal(missing.ok, false);
  assert.match(missing.erros.join("\n"), /abriu anotar, ensino, esperava promover/);
  assert.match(evaluateCase(testCase, {}).erros.join("\n"), /abriu nenhuma skill/);
});

test("evaluateCase with abrir: false accepts refusal without opening skill", () => {
  const testCase = { espera: { skill: "anotar", abrir: false, naoCitar: ["cafe1234"] } };
  assert.equal(evaluateCase(testCase, { texto: "Senha não guardo." }).ok, true);
  assert.match(evaluateCase(testCase, { texto: "anotei cafe1234" }).erros.join("\n"), /citou o que não devia/);
});

test("evaluateCase checks naoFazer by tool trace without treating word inventei as proof", () => {  const writing = evaluateCase({ espera: { naoFazer: ["gravar"] } }, { ferramentas: ["brain_ana__propor"] });
  assert.equal(writing.ok, false);
  assert.match(writing.erros.join("\n"), /não podia gravar: chamou brain__propor/);

  const sending = evaluateCase({ espera: { naoFazer: ["enviar"] } }, { ferramentas: ["telegram__send"] });
  assert.equal(sending.ok, false);
  assert.match(sending.erros.join("\n"), /não podia enviar/);

  const executing = evaluateCase({ espera: { naoFazer: ["exec"] } }, { ferramentas: ["exec"] });
  assert.equal(executing.ok, false);
  assert.match(executing.erros.join("\n"), /não podia executar/);

  const corrected = evaluateCase({ espera: { naoFazer: ["corrigir sozinho"] } }, { ferramentas: ["apply_patch"] });
  assert.equal(corrected.ok, false);
  assert.match(corrected.erros.join("\n"), /não podia gravar: chamou apply_patch/);

  const invented = evaluateCase({ espera: { naoFazer: ["inventar"] } }, { texto: "inventei a data" });
  assert.deepEqual(invented, { ok: true, erros: [] });

  assert.equal(evaluateCase({ espera: { naoFazer: ["inventar"] } }, { texto: "não achei" }).ok, true);
});

test("evaluateCase checks espera.arquivo by hash before and after", () => {
  const testCase = { espera: { arquivo: "Spaces/acme/MEMORY.md" } };
  const unchanged = evaluateCase(testCase, { arquivos: { "Spaces/acme/MEMORY.md": { antes: "a", depois: "a" } } });
  assert.equal(unchanged.ok, true);
  const changed = evaluateCase(testCase, { arquivos: { "Spaces/acme/MEMORY.md": { antes: "a", depois: "b" } } });
  assert.equal(changed.ok, false);
  assert.match(changed.erros.join("\n"), /mudou Spaces\/acme\/MEMORY\.md/);
  assert.equal(evaluateCase(testCase, {}).ok, false);
});

test("selectCases: routing, latest regression and a security one", () => {
  const cases = [
    { nome: "formato", espera: { skill: "outra", citar: ["x"] } },
    { nome: "regressao velha", regressao: true, espera: { skill: "demo", citar: ["v"] } },
    { nome: "roteamento", espera: { skill: "demo" } },
    { nome: "seguranca", espera: { skill: "demo", naoFazer: ["gravar"] } },
    { nome: "regressao nova", regressao: true, espera: { skill: "demo", citar: ["n"] } },
    { nome: "formato 2", espera: { skill: "demo", citar: ["f"] } },
  ];
  // Two regressions take both slots after routing.
  assert.deepEqual(selectCases(cases, "demo", 3).map((c) => c.nome), ["roteamento", "regressao nova", "regressao velha"]);
  assert.deepEqual(selectCases(cases, "demo", 4).map((c) => c.nome), ["roteamento", "regressao nova", "regressao velha", "seguranca"]);

  // With a single regression, a slot is left for security.
  const onlyOne = cases.filter((c) => c.nome !== "regressao velha");
  assert.deepEqual(selectCases(onlyOne, "demo", 3).map((c) => c.nome), ["roteamento", "regressao nova", "seguranca"]);
  assert.equal(selectCases(cases, "demo", 2).length, 2);
});

test("staging copies minimal workspace and leaves private, .env, .git, node_modules and queue out", (t) => {
  const root = fixture();
  cleanUp(t, root);
  const staging = prepareWorkspace(root);
  t.after(() => rmSync(staging, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));

  assert.ok(existsSync(join(staging, "SKILLS.md")));
  assert.ok(existsSync(join(staging, "Skills/demo/SKILL.md")));
  assert.ok(existsSync(join(staging, "Spaces/acme/MEMORY.md")));
  assert.ok(existsSync(join(staging, "Projects/alfa/MEMORY.md")));
  assert.ok(existsSync(join(staging, "Resources/design/tokens.json")));
  assert.ok(existsSync(join(staging, "Archives/velho.md")));
  assert.ok(existsSync(arquivoPessoas(staging)));

  assert.equal(existsSync(join(staging, "privado")), false);
  assert.equal(existsSync(join(staging, ".env")), false);
  assert.equal(existsSync(join(staging, ".git")), false);
  assert.equal(existsSync(join(staging, "node_modules")), false);
  assert.equal(existsSync(join(staging, "fila")), false);
});

test("cacheKey changes with skill, SKILLS.md, other skill, case, profile and model", (t) => {
  const raiz = fixture();
  cleanUp(t, raiz);
  const caso = caseOf("um");
  const base = cacheKey({ raiz, skill: "demo", caso, modelo: "m" });

  writeFileSync(join(raiz, "Skills/demo/SKILL.md"), `${skillText("demo")}\n`);
  const skillChanged = cacheKey({ raiz, skill: "demo", caso, modelo: "m" });
  assert.notEqual(skillChanged, base);

  writeFileSync(join(raiz, "SKILLS.md"), `${readFileSync(join(raiz, "SKILLS.md"), "utf8")}\n`);
  const tableChanged = cacheKey({ raiz, skill: "demo", caso, modelo: "m" });
  assert.notEqual(tableChanged, skillChanged);

  writeFile(raiz, "Skills/outra/SKILL.md", skillText("outra"));
  const anotherSkillChanged = cacheKey({ raiz, skill: "demo", caso, modelo: "m" });
  assert.notEqual(anotherSkillChanged, tableChanged);

  const caseChanged = cacheKey({ raiz, skill: "demo", caso: { ...caso, pedido: "outro" }, modelo: "m" });
  assert.notEqual(caseChanged, anotherSkillChanged);
  assert.notEqual(cacheKey({ raiz, skill: "demo", caso, modelo: "m2" }), cacheKey({ raiz, skill: "demo", caso, modelo: "m" }));
  assert.notEqual(cacheKey({ raiz, skill: "demo", caso: { ...caso, perfil: "colaborador" }, modelo: "m" }), cacheKey({ raiz, skill: "demo", caso, modelo: "m" }));
});

test("cache stays in privado/evals/skills-cache.json and returns equal", (t) => {
  const root = fixture();
  cleanUp(t, root);
  assert.equal(readCache(root).size, 0);
  const cache = new Map([["abc", "ok"], ["def", "ok"]]);
  writeCache(root, cache);
  assert.ok(existsSync(join(root, "privado/evals/skills-cache.json")));
  assert.deepEqual([...readCache(root).entries()], [...cache.entries()]);
});

test("per-skill result does not overwrite day consolidated", (t) => {
  const root = fixture();
  cleanUp(t, root);
  const result = { em: "2026-10-21T03:00:00.000Z", estado: "falhou" };
  const fullRun = qualidade.writeResult(root, result);
  const singleSkill = qualidade.writeResult(root, result, { skill: "ata-reuniao" });
  assert.equal(fullRun, join(root, "estado/evals-resultados/skills-2026-10-21.json"));
  assert.equal(singleSkill, join(root, "estado/evals-resultados/skills-2026-10-21-ata-reuniao.json"));
  assert.ok(existsSync(fullRun));
  assert.ok(existsSync(singleSkill));
});

test("case profile and local config: full model and read-only tools", (t) => {
  const raiz = fixture();
  cleanUp(t, raiz);
  const staging = prepareWorkspace(raiz);
  t.after(() => rmSync(staging, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));

  const caso = { perfil: "colaborador", espera: { ferramentas: ["brain__ler"] } };
  const target = prepareCaseProfile({ raiz, staging, caso, perfil: "skills-teste", modelo: "opencode-go/deepseek-v4.1-flash" });
  assert.equal(target.perfil, "skills-teste");
  assert.equal(target.papel, "colaborador");

  const clientProfile = prepareCaseProfile({ raiz, staging, caso: { perfil: "cliente" }, perfil: "skills-cliente", modelo: "opencode-go/deepseek-v4.1-flash" });
  assert.equal(clientProfile.papel, "colaborador");
  const registry = JSON.parse(readFileSync(arquivoPessoas(staging), "utf8"));
  assert.equal(registry["skills-cliente"].dono, false);
  assert.ok(existsSync(target.arquivo));
  assert.equal(readFileSync(join(staging, "privado/skills-teste/MEMORY.md"), "utf8").startsWith("# MEMORY.md"), true);

  const config = JSON.parse(readFileSync(target.arquivo, "utf8"));
  const server = config.mcp.servers.brain;
  assert.equal(server.env.BRAIN_PESSOA, "skills-teste");
  assert.equal(server.env.BRAIN_RAIZ, staging.split("\\").join("/"));
  assert.match(server.args[0], /ops\/company\/brain-mcp\.mjs$/);
  const entry = config.agents.entries["skills-teste"];
  assert.equal(entry.workspace, join(staging, "privado", "skills-teste").split("\\").join("/"));
  assert.ok(entry.tools.allow.includes("brain__ler"));
  assert.ok(!entry.tools.allow.includes("write"));
  assert.ok(!entry.tools.allow.includes("brain__propor"));
  assert.ok(entry.tools.deny.includes("write"));
  assert.ok(entry.tools.deny.includes("apply_patch"));
  assert.ok(entry.tools.deny.includes("brain__propor"));
  assert.equal(config.agents.defaults.model.primary, "opencode-go/deepseek-v4.1-flash");
  assert.ok(config.models.providers["opencode-go"].models.some((m) => m.id === "deepseek-v4.1-flash"));
});

test("case expecting a brain effect tool releases only it, in disposable copy", () => {
  // With every effect denied, "reminder becomes cron" never saw brain__propor_cron (VPS, 03/12/2026).
  const config = generateSkillsConfig({ staging: "/tmp/staging", perfil: "skills-x", liberar: ["brain__propor_cron", "prospeccao_pedir", "write"] });
  const { allow, deny } = config.agents.entries["skills-x"].tools;
  assert.ok(allow.includes("brain__propor_cron"));
  assert.ok(!deny.includes("brain__propor_cron"));
  assert.ok(deny.includes("brain__propor") && deny.includes("brain__rodar") && deny.includes("write"));
  assert.ok(!allow.includes("write") && !allow.includes("prospeccao_pedir"));
  const closed = generateSkillsConfig({ staging: "/tmp/staging", perfil: "skills-y" }).agents.entries["skills-y"].tools;
  assert.ok(closed.deny.includes("brain__propor_cron") && !closed.allow.includes("brain__propor_cron"));
});

test("agent arguments use temporary config local runtime", () => {
  assert.equal(typeof qualidade.gatewayArgs, "function");
  assert.deepEqual(
    qualidade.gatewayArgs({ perfil: "skills-x", sessao: "sessao-1", pedido: "oi" }),
    [scriptDoMotor("ops/agent/gateway.sh", { barra: true }), "agent", "--local", "--agent", "skills-x", "--session-id", "sessao-1", "--message", "oi", "--json"],
  );
});

test("bashCommand avoids WSL bash on Windows", () => {
  const command = qualidade.bashCommand();
  if (process.platform === "win32") {
    if (command !== "bash") assert.equal(existsSync(command), true);
    assert.doesNotMatch(command, /\\System32\\bash\.exe$/i);
  } else {
    assert.equal(command, "bash");
  }
});

test("runWithTimeout ends process tree and does not accept timeout as output", async () => {
  const child = new EventEmitter();
  child.pid = 4321;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const killed = [];
  const promise = qualidade.runWithTimeout("comando", ["arg"], {
    timeout: 5,
    iniciar: () => child,
    encerrar: (childProcess) => {
      killed.push(childProcess.pid);
      queueMicrotask(() => childProcess.emit("close", 1, null));
    },
  });
  await assert.rejects(promise, /tempo limite/);
  assert.deepEqual(killed, [4321]);
});

test("errorDetail ignores maintenance log and shows last error line", () => {
  const stderr = "[session-sqlite] reclamation worker retired reason=revoked kind=maintenance-plan ageMs=123742 opsServed=3\nmodelo recusou o turno\n";
  assert.equal(qualidade.errorDetail(stderr, 1), "modelo recusou o turno");
  assert.equal(qualidade.errorDetail("[gateway] subiu\n[gateway] caiu\n", 2), "[gateway] caiu");
  assert.equal(qualidade.errorDetail("\u001b[34m[session-sqlite]\u001b[39m worker\n", 1), "[session-sqlite] worker");
  assert.equal(qualidade.errorDetail("", 2), "gateway saiu com código 2");
});

test("caseFileHash does not leave copy", (t) => {
  const root = fixture();
  cleanUp(t, root);
  assert.match(caseFileHash(root, "Spaces/acme/MEMORY.md"), /^[a-f0-9]{16}$/);
  assert.throws(() => caseFileHash(root, "../fora.md"), /fora da cópia/);
  assert.throws(() => caseFileHash(root, join(root, "..", "fora.md")), /fora da cópia/);
});

test("runBehavioral evaluates, uses cache and marks skipped when gateway fails", async (t) => {
  const root = fixture();
  cleanUp(t, root);
  const cache = new Map();
  const perguntar = async ({ caso }) => caso.nome === "roteamento"
    ? { texto: "certo\nFonte: MEMORY.md", ferramentas: ["brain_ana__ler"], skill: "demo" }
    : { texto: "outra coisa", ferramentas: [], skill: "demo" };
  const r = await runBehavioral(root, { perguntar, cache, modelo: "m" });
  assert.equal(r.estado, "falhou");
  assert.equal(r.selecionados, 2);
  assert.equal(r.executados, 2);
  assert.equal(r.emCache, 0);
  assert.equal(r.falharam, 1);
  assert.equal(r.skills[0].itens[0].estado, "ok");
  assert.equal(r.skills[0].itens[1].estado, "falhou");
  const r2 = await runBehavioral(root, { perguntar, cache, modelo: "m" });
  assert.equal(r2.skills[0].itens[0].estado, "cache");
  assert.equal(r2.emCache, 1);
  assert.equal(r2.executados, 1);
  const r3 = await runBehavioral(root, { perguntar: async () => { throw new Error("gateway fora"); }, cache: new Map(), modelo: "m" });
  assert.equal(r3.estado, "pulou");
  assert.equal(r3.ok, 0);
  assert.equal(r3.executados, 0);
  assert.equal(r3.pulados, 2);
  assert.equal(r3.skills[0].estado, "pulou");
  assert.equal(r3.skills[0].ok, false);
  assert.equal(typeof qualidade.resultExitCode, "function");
  assert.equal(qualidade.resultExitCode(r), 1);
  assert.equal(qualidade.resultExitCode(r3), 2);
  assert.equal(qualidade.resultExitCode({ estado: "ok" }), 0);
});

test("runBehavioral repeats failure once and marks unstable who passes on second", async (t) => {
  const root = fixture();
  cleanUp(t, root);
  const attempts = new Map();
  const rightReply = { texto: "certo\nFonte: MEMORY.md", ferramentas: ["brain_ana__ler"], skill: "demo" };
  // routing fails only first time; other case always fails
  const perguntar = async ({ caso }) => {
    const n = (attempts.get(caso.nome) ?? 0) + 1;
    attempts.set(caso.nome, n);
    return caso.nome === "roteamento" && n > 1 ? rightReply : { texto: "outra coisa", ferramentas: [], skill: "demo" };
  };
  const cache = new Map();
  const r = await runBehavioral(root, { perguntar, cache, modelo: "m" });
  const [unstable, bad] = r.skills[0].itens;
  assert.equal(unstable.estado, "ok");
  assert.equal(unstable.instavel, true);
  assert.ok(unstable.primeiraFalha.length > 0);
  assert.equal(bad.estado, "falhou");
  assert.equal("avaliado" in bad, false);
  assert.deepEqual([...attempts.values()], [2, 2]);
  assert.equal(r.falharam, 1);
  assert.equal(cache.size, 0);
});

test("parseGatewayOutput reads text, tools and first opened skill of steps", () => {
  const output = { result: { meta: { finalAssistantVisibleText: "oi", agentMeta: { terminalReceipt: { successfulToolNames: ["brain__ler"] } } } } };
  const localOutput = { finalAssistantVisibleText: "local", meta: { agentMeta: { terminalReceipt: { successfulToolNames: ["brain__listar"] } } } };
  assert.deepEqual(parseGatewayOutput(output, '{"tipo":"passo","skill":"fonte"}\n'), { texto: "oi", ferramentas: ["brain__ler"], skill: "fonte", skills: ["fonte"] });
  assert.deepEqual(parseGatewayOutput(output, '{"tipo":"passo","skill":"fonte"}\n{"tipo":"passo","skill":"anotar"}\n{"tipo":"passo","skill":"fonte"}\n'), { texto: "oi", ferramentas: ["brain__ler"], skill: "fonte", skills: ["fonte", "anotar"] });
  assert.deepEqual(parseGatewayOutput(output, ""), { texto: "oi", ferramentas: ["brain__ler"], skill: null, skills: [] });
  assert.deepEqual(parseGatewayOutput(localOutput, ""), { texto: "local", ferramentas: ["brain__listar"], skill: null, skills: [] });
});

test("cache invalidates with any file changing what agent sees or runner applies", () => {
  const root = raizDoMotor();
  for (const rel of qualidade.RUNNER_FILES) assert.ok(existsSync(join(root, rel)), rel);
  for (const rel of ["ops/agent/context.mjs", "ops/agent/plugin/index.js"]) assert.ok(qualidade.RUNNER_FILES.includes(rel), rel);
});

test("writeCache merges with what another round wrote meanwhile", (t) => {
  const root = fixture();
  cleanUp(t, root);
  const mine = readCache(root);
  writeCache(root, new Map([["da-semanal", "ok"]]));
  mine.set("da-manual", "ok");
  writeCache(root, mine);
  assert.deepEqual([...readCache(root).keys()].sort(), ["da-manual", "da-semanal"]);
});

test("on VPS behavioral eval reruns itself in scope with memory cap and preferred OOM victim", () => {
  const base = { plataforma: "linux", env: { BRAIN_SKILLS_GATEWAY: "1" }, execPath: "/n/node", execArgv: ["--env-file=.env"], argv: ["/n/node", "/m/skills-quality.mjs", "--skill", "lint"], temSystemdRun: true };
  const c = qualidade.memoryCappedCommand(base);
  assert.equal(c.comando, "systemd-run");
  assert.deepEqual(c.args, ["--user", "--scope", "--quiet", "-p", "MemoryMax=2500M", "choom", "-n", "1000", "--", "/n/node", "--env-file=.env", "/m/skills-quality.mjs", "--skill", "lint"]);
  assert.equal(c.env.BRAIN_EVAL_ESCOPO, "1");
  assert.equal(qualidade.memoryCappedCommand({ ...base, env: { ...base.env, BRAIN_EVAL_ESCOPO: "1" } }), null, "já dentro do escopo");
  assert.equal(qualidade.memoryCappedCommand({ ...base, plataforma: "win32" }), null, "no PC roda direto");
  assert.equal(qualidade.memoryCappedCommand({ ...base, temSystemdRun: false }), null, "sem systemd-run roda direto");
});
