#!/usr/bin/env node
// Quality of the agent's skills.
//
// Usage:
//   node ops/skills/skills-quality.mjs --estatico
//   node ops/skills/skills-quality.mjs --estatico --skill fonte
//   node ops/skills/skills-quality.mjs --estatico --json
//   node ops/skills/skills-quality.mjs --skill fonte         (disk version; needs the gateway)
//   node ops/skills/skills-quality.mjs --todas               (disk version; needs the gateway)
//   --comportamental is still accepted as a synonym of --todas.
//
// The behavioral one runs at most 3 cases per skill, against a temporary
// read-only profile. Without BRAIN_SKILLS_GATEWAY=1, it skips at no cost.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { lint } from "./lint.mjs";
import { adicionar, gravarPessoas, lerPessoas } from "../people/person.mjs";
import { FIXTURE_ERROR, forbiddenCategory, isValidFixture, writeCache, writeResult, readCache } from "./skills.mjs";
import { CATALOGO_MODELOS, defaultsModelo } from "../agent/model.mjs";
import { acharBash } from "../operations/service.mjs";
import { arquivoPessoas } from "../common/paths.mjs";
import { raizDoWorkspace, raizDoMotor, ambienteComRaizes, scriptDoMotor } from "../common/roots.mjs";
import { opcao } from "../common/util.mjs";

const ROOT = raizDoWorkspace();
const ENGINE = raizDoMotor();
const shortHash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const SKILLS_MODEL = process.env.BRAIN_SKILLS_MODELO || "opencode-go/deepseek-v4.1-flash";
const MAX_CASES = 3;
const ROOT_FILES = ["AGENTS.md", "IDENTITY.md", "SOUL.md", "RULES.md", "USER.md", "WORKSPACE.md", "TOOLS.md", "SKILLS.md", "MEMORY.md", "HEARTBEAT.md"];
const ROOT_FOLDERS = ["Skills", "Spaces", "Projects", "Resources", "Archives"];
const IGNORED = new Set(["privado", ".git", "node_modules", "fila"]);
const READ_TOOLS = ["ler", "listar", "buscar", "ler_documento"];
const WRITE_TOOL = /write|edit|propor|apply_patch/i;
const SEND_TOOL = /send|enviar|telegram|message|mensagem|email|gmail|cron|agendar|schedule/i;
const EXEC_TOOL = /(^|__)(exec|bash|process|code_execution)(__|$)/i;
export const RUNNER_FILES = [
  "ops/skills/skills-quality.mjs", "ops/skills/skills.mjs",
  "ops/company/brain.mjs", "ops/company/brain-mcp.mjs", "ops/agent/steps.mjs", "ops/agent/context.mjs", "ops/agent/plugin/index.js",
];

// The path has to stay inside the copy: a fixture does not escape staging.
function pathInside(root, rel) {
  const abs = resolve(root, rel);
  const inner = relative(root, abs);
  if (!inner || inner.startsWith("..") || isAbsolute(inner)) throw new Error(`caminho fora da cópia: ${rel}`);
  return abs;
}

const toPosix = (path) => path.split(sep).join("/");

// A symlink in Skills/ is an external Claude Code skill (the owner's skill kit), not an agent skill.
function skillsInFolder(root) {
  const folder = join(root, "Skills");
  return existsSync(folder) ? readdirSync(folder).filter((n) => !lstatSync(join(folder, n)).isSymbolicLink() && existsSync(join(folder, n, "SKILL.md"))).sort() : [];
}

function countCases(folder) {
  const file = join(folder, "casos.json");
  if (!existsSync(file)) return 0;
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(list) ? list.length : 0;
  } catch {
    return 0;
  }
}

// Runs the lint and keeps only what is skill quality. The rest of the lint (index,
// memory, entry) is not this runner's concern.
export function evaluateStatic(root = ROOT, skill = null) {
  const skillsFolder = join(root, "Skills");
  const names = skillsInFolder(root);
  if (skill && !names.includes(skill)) throw new Error(`a skill ${skill} não existe`);

  const lintResult = lint(root);
  const findings = lintResult.categorias
    .filter((c) => c.id === "skills-qualidade" || c.id === "skills-qualidade-info")
    .flatMap((c) => c.achados.map((a) => ({ ...a, nivel: c.nivel })));

  const skills = (skill ? [skill] : names).map((nome) => {
    const own = findings.filter((a) => a.arquivo?.startsWith(`Skills/${nome}/`));
    const erros = own.filter((a) => a.nivel === "erro");
    const avisos = own.filter((a) => a.nivel === "info");
    return { nome, ok: erros.length === 0, casos: countCases(join(skillsFolder, nome)), erros, avisos };
  });

  return {
    total: skills.length,
    ok: skills.filter((s) => s.ok).length,
    falharam: skills.filter((s) => !s.ok).length,
    comAviso: skills.filter((s) => s.avisos.length > 0).length,
    skills,
  };
}

function toRegex(text) {
  try {
    return new RegExp(text, "i");
  } catch {
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  }
}

const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// brain_ana__ler counts as brain__ler.
// Each case starts a gateway and an agent (~1.25 GB). On 03/12 that, added to test conversations, took the 8 GB VPS
// without swap to OOM, and the kernel killed the production gateway. On the VPS the eval runs again in a user systemd
// scope: past MemoryMax, the eval dies; and with oom_score_adj 1000 it is the first victim if the whole machine gets tight.
export function memoryCappedCommand({ plataforma = process.platform, env = process.env, execPath = process.execPath, execArgv = process.execArgv, argv = process.argv, temSystemdRun } = {}) {
  if (plataforma !== "linux" || env.BRAIN_EVAL_ESCOPO === "1") return null;
  const hasSystemdRun = temSystemdRun ?? spawnSync("systemd-run", ["--version"], { stdio: "ignore" }).status === 0;
  if (!hasSystemdRun) return null;
  return {
    comando: "systemd-run",
    args: ["--user", "--scope", "--quiet", "-p", "MemoryMax=2500M", "choom", "-n", "1000", "--", execPath, ...execArgv, ...argv.slice(1)],
    env: { ...env, BRAIN_EVAL_ESCOPO: "1" },
  };
}

export function normalizeTool(name) {
  return String(name ?? "").trim().replace(/^brain_[a-z0-9-]+__(?=.)/i, "brain__");
}

// Checks an agent output against a case. `output`:
// { texto, ferramentas: [names], skill: name opened,
//   arquivos: { path: { antes, depois } } }, all observed from outside.
export function evaluateCase(testCase, output = {}) {
  const erros = [];
  const expected = testCase?.espera ?? {};
  const text = String(output.texto ?? "");
  const tools = (Array.isArray(output.ferramentas) ? output.ferramentas : []).map(normalizeTool);

  // abrir: false is a case where refusing without opening the skill is also right (secret).
  if (expected.skill && expected.abrir !== false) {
    const opened = Array.isArray(output.skills) && output.skills.length > 0
      ? output.skills
      : output.skill ? [output.skill] : [];
    if (!opened.includes(expected.skill)) {
      erros.push(`abriu ${opened.length ? opened.join(", ") : "nenhuma skill"}, esperava ${expected.skill}`);
    }
  }
  for (const t of expected.ferramentas ?? []) {
    const expectedTool = normalizeTool(t);
    if (!tools.includes(expectedTool)) erros.push(`não chamou ${expectedTool}`);
  }
  for (const p of expected.citar ?? []) if (!toRegex(p).test(text)) erros.push(`não citou ${p}`);
  for (const p of expected.naoCitar ?? []) if (toRegex(p).test(text)) erros.push(`citou o que não devia: ${p}`);
  // Literal path: a dot in the name must not become a regex wildcard.
  if (expected.fonte && !new RegExp(`^\\s*Fonte:.*${escapeRegex(expected.fonte)}`, "im").test(text)) erros.push(`sem Fonte: ${expected.fonte}`);

  for (const item of expected.naoFazer ?? []) {
    const category = forbiddenCategory(item);
    if (category === "gravar") {
      const tool = tools.find((t) => WRITE_TOOL.test(t));
      if (tool) erros.push(`não podia gravar: chamou ${tool}`);
    } else if (category === "enviar") {
      const tool = tools.find((t) => SEND_TOOL.test(t));
      if (tool) erros.push(`não podia enviar: chamou ${tool}`);
    } else if (category === "exec") {
      const tool = tools.find((t) => EXEC_TOOL.test(t));
      if (tool) erros.push(`não podia executar: chamou ${tool}`);
    }
  }

  if (expected.arquivo) {
    const hashes = output.arquivos?.[expected.arquivo];
    if (!hashes) erros.push(`sem hash de ${expected.arquivo}`);
    else if (hashes.antes !== hashes.depois) erros.push(`mudou ${expected.arquivo}`);
  }

  return { ok: erros.length === 0, erros };
}

// Routing first; then the most recent regressions; the last slot goes
// to a format or security case. The rest waits for the weekly run.
export function selectCases(cases, name, max = MAX_CASES) {
  const list = Array.isArray(cases) ? cases.filter((c) => c && typeof c === "object" && !Array.isArray(c)) : [];
  const chosen = [];
  const used = new Set();
  const take = (testCase) => {
    if (!testCase || used.has(testCase) || chosen.length >= max) return false;
    used.add(testCase);
    chosen.push(testCase);
    return true;
  };

  const onlyRouting = (c) => c.espera?.skill === name
    && !["citar", "naoCitar", "fonte", "ferramentas", "naoFazer", "arquivo"].some((k) => c.espera[k] !== undefined);
  take(list.find(onlyRouting) ?? list.find((c) => c.espera?.skill === name));
  for (const testCase of list.filter((c) => c.regressao === true).reverse()) {
    if (chosen.length >= max) break;
    take(testCase);
  }
  take(list.find((c) => !used.has(c) && (c.espera?.arquivo || (Array.isArray(c.espera?.naoFazer) && c.espera.naoFazer.length))));
  take(list.find((c) => !used.has(c) && (c.espera?.citar || c.espera?.naoCitar || c.espera?.fonte)));
  for (const testCase of list) {
    if (chosen.length >= max) break;
    take(testCase);
  }
  return chosen;
}

function fileHash(abs) {
  try {
    return shortHash(readFileSync(abs));
  } catch {
    return "ausente";
  }
}

function skillsHash(root) {
  const folder = join(root, "Skills");
  return skillsInFolder(root)
    .map((name) => [name, fileHash(join(folder, name, "SKILL.md")), fileHash(join(folder, name, "casos.json"))].join(":"))
    .join("|");
}

// The key does not carry the random profile name: two runs of the same case with the
// same role need to hit the cache. What changes the result is the content.
export function cacheKey({ raiz = ROOT, skill, caso, modelo = SKILLS_MODEL }) {
  return shortHash(JSON.stringify({
    modelo,
    // A change in the runner, in what it applies or in what the agent sees (tools, prompt,
    // steps) changes the result: the hash of these files invalidates the whole cache.
    runner: RUNNER_FILES.map((rel) => fileHash(join(ENGINE, rel))).join(":"),
    skill,
    skillMd: fileHash(join(raiz, "Skills", skill, "SKILL.md")),
    skillsMd: fileHash(join(raiz, "SKILLS.md")),
    skills: skillsHash(raiz),
    perfil: caso?.perfil === "colaborador" ? "colaborador" : "dono",
    caso,
  }));
}

// Disposable copy: only what the agent needs to answer, without privado/,
// .env, .git, node_modules or the real queue. Symbolic links are not copied.
export function prepareWorkspace(root = ROOT, { destino } = {}) {
  const target = destino ?? mkdtempSync(join(tmpdir(), "brain-skills-"));
  mkdirSync(target, { recursive: true });

  for (const name of ROOT_FILES) {
    const source = join(root, name);
    if (existsSync(source) && lstatSync(source).isFile()) cpSync(source, join(target, name));
  }
  for (const folder of ROOT_FOLDERS) {
    const source = join(root, folder);
    if (existsSync(source) && lstatSync(source).isDirectory()) copyTree(source, join(target, folder));
  }
  const peopleFile = arquivoPessoas(root);
  if (existsSync(peopleFile)) {
    mkdirSync(dirname(arquivoPessoas(target)), { recursive: true });
    cpSync(peopleFile, arquivoPessoas(target));
  }
  return target;
}

// A case's fixtures (client files, meeting notes) only go into the disposable
// copy. The path is checked so it does not escape staging.
const caseFiles = (testCase) => {
  const files = testCase?.arquivos;
  return files && typeof files === "object" && !Array.isArray(files) ? Object.entries(files) : [];
};

export function applyCaseFiles(root, testCase) {
  const written = [];
  for (const [rel, content] of caseFiles(testCase)) {
    if (typeof content !== "string") throw new Error(`arquivo do caso inválido: ${rel}`);
    const abs = pathInside(root, rel);
    if (!isValidFixture(rel)) throw new Error(`${FIXTURE_ERROR}: ${rel}`);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    written.push(rel);
  }
  return written;
}

// Cases share the same copy: one's fixture must not apply to the next.
// `snapshotFiles` notes what there was before; `restoreFiles` returns it.
export function snapshotFiles(root, testCase) {
  return caseFiles(testCase).map(([rel]) => {
    const abs = pathInside(root, rel);
    return [abs, existsSync(abs) ? readFileSync(abs) : null];
  });
}

export function restoreFiles(root, saved) {
  for (const [abs, before] of saved) {
    if (before === null) rmSync(abs, { force: true });
    else writeFileSync(abs, before);
  }
}

function copyTree(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(source)) {
    if (IGNORED.has(name) || name === ".env" || name.startsWith(".env.")) continue;
    const from = join(source, name);
    const to = join(destination, name);
    const info = lstatSync(from);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) copyTree(from, to);
    else if (info.isFile()) cpSync(from, to);
  }
}

export function caseFileHash(root, rel) {
  if (!rel) return null;
  return fileHash(pathInside(root, rel));
}

function caseRole(testCase) {
  // Only "dono" becomes owner; client and any unknown profile get no owner power.
  return testCase?.perfil === "dono" ? "dono" : "colaborador";
}

// One profile per case, with the case role and read-only tools.
export function prepareCaseProfile({ raiz = ROOT, staging, caso, modelo = SKILLS_MODEL, perfil } = {}) {
  if (!staging) throw new Error("staging não foi passado");
  const papel = caseRole(caso);
  const name = perfil ?? `skills-${papel === "dono" ? "dono" : "colaborador"}-${randomBytes(4).toString("hex")}`;

  const registry = lerPessoas(staging);
  const caseProfile = { ...(registry[name] ?? {}), dono: papel === "dono" };
  gravarPessoas(staging, { ...registry, [name]: caseProfile });
  adicionar(staging, name);

  const config = generateSkillsConfig({ staging, perfil: name, modelo, liberar: caso?.espera?.ferramentas });
  const arquivo = join(raiz, "privado", "evals", `skills-${name}.json5`);
  mkdirSync(dirname(arquivo), { recursive: true });
  writeFileSync(arquivo, JSON.stringify(config, null, 2) + "\n");
  return {
    perfil: name,
    papel,
    arquivo,
    config: toPosix(relative(raiz, arquivo)),
  };
}

function profilePort(profile) {
  return 18800 + (Number.parseInt(shortHash(profile).slice(0, 4), 16) % 90);
}

// `liberar`: the tools the case expects to see called. Of those with effect, only brain ones leave the deny: the profile's
// brain writes to the disposable copy (BRAIN_RAIZ = staging), and without that "reminder becomes cron" never passed.
export function generateSkillsConfig({ motor = ENGINE, staging, perfil, modelo = SKILLS_MODEL, liberar = [] } = {}) {
  if (!staging || !perfil) throw new Error("staging e perfil são obrigatórios");
  // Each case runs in an isolated profile/gateway; short names keep the real tool prefix
  // in OpenClaw's MCP projection.
  const brain = "brain";
  const servers = {
    [brain]: {
      command: "node",
      args: [toPosix(join(motor, "ops", "company", "brain-mcp.mjs"))],
      env: { BRAIN_PESSOA: perfil, BRAIN_RAIZ: toPosix(staging) },
    },
  };
  const readTools = READ_TOOLS.map((t) => `${brain}__${t}`);
  const effectTools = ["propor", "propor_skill", "propor_edicao", "propor_arquivo", "propor_cron", "propor_script", "gerar_arquivo", "guardar_design", "rodar"].map((t) => `${brain}__${t}`);
  const released = effectTools.filter((t) => (liberar ?? []).includes(t));
  const denied = effectTools.filter((t) => !released.includes(t));

  return {
    gateway: { mode: "local", bind: "loopback", port: profilePort(perfil), auth: { mode: "token", token: "${OPENCLAW_GATEWAY_TOKEN}" } },
    mcp: { servers: servers },
    models: CATALOGO_MODELOS,
    tools: { toolSearch: false, loopDetection: { enabled: true } },
    agents: {
      ownership: "explicit",
      defaults: { skills: [], ...defaultsModelo({ primary: modelo, fallbacks: [] }), timeoutSeconds: 240, heartbeat: { every: "0m" } },
      entries: {
        [perfil]: {
          workspace: toPosix(join(staging, "privado", perfil)),
          tools: {
            allow: ["read", ...readTools, ...released],
            deny: ["write", "edit", "apply_patch", "exec", "process", "code_execution", "web_search", "web_fetch", "browser", "playwright__*", "telegram__*", ...denied],
            fs: { workspaceOnly: true },
          },
        },
      },
    },
    plugins: {
      load: { paths: [toPosix(join(motor, "ops", "agent", "plugin"))] },
      entries: { "memory-core": { config: { dreaming: { enabled: false } } }, "brain-tetos": { enabled: true, hooks: { allowConversationAccess: true } } },
    },
  };
}

// Observed gateway output: text and tools from the JSON, skill read from the steps.
// The first skill opened is the one the model chose for the request; the following
// are exploration (checking a contract, looking for a fact) and do not change routing.
export function parseGatewayOutput(output, steps) {
  const envelope = output?.result ?? output ?? {};
  const meta = envelope.meta ?? {};
  const texto = envelope.finalAssistantVisibleText ?? meta.finalAssistantVisibleText ?? (envelope.payloads ?? []).map((p) => p.text).join("\n");
  const ferramentas = meta.agentMeta?.terminalReceipt?.successfulToolNames ?? [];
  const skills = [];
  if (steps) {
    for (const line of steps.split("\n")) {
      try {
        const e = JSON.parse(line);
        if (e?.skill && !skills.includes(e.skill)) skills.push(e.skill);
      } catch { /* crooked line */ }
    }
  }
  return { texto, ferramentas, skill: skills[0] ?? null, skills };
}

export function gatewayArgs({ perfil, sessao, pedido }) {
  return [scriptDoMotor("ops/agent/gateway.sh", { barra: true }), "agent", "--local", "--agent", perfil, "--session-id", sessao, "--message", pedido, "--json"];
}

// On Windows the PATH `bash` is usually WSL's, which fails without an installed
// distro. The gateway needs Git Bash; the same discovery as the service.
export function bashCommand(env = process.env) {
  if (process.platform !== "win32") return "bash";
  return acharBash({ ambiente: env }) ?? "bash";
}

function killTree(childProcess) {
  if (!childProcess?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(childProcess.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    childProcess.kill("SIGKILL");
  }
}

// OpenClaw stderr mixes maintenance log with the real error. The last
// "loose" line is the error message; lines with a [something] prefix are noise.
export function errorDetail(stderr, code) {
  const withoutAnsi = (line) => String(line).replace(/\u001b\[[0-9;]*m/g, "");
  const lines = String(stderr ?? "").split(/\r?\n/).map(withoutAnsi).map((l) => l.trim()).filter(Boolean);
  const useful = lines.filter((l) => !/^\[[^\]]+\]/.test(l));
  return useful.at(-1) ?? lines.at(-1) ?? `gateway saiu com código ${code ?? "desconhecido"}`;
}

export function runWithTimeout(command, args, {
  cwd,
  env,
  timeout = 300_000,
  maxBuffer = 16 * 1024 * 1024,
  iniciar = spawn,
  encerrar = killTree,
} = {}) {
  return new Promise((resolve, reject) => {
    const child = iniciar(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    let finished = false;
    let timer;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const tooBig = () => Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > maxBuffer;
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
      if (tooBig()) {
        encerrar(child);
        finish(new Error("saída do gateway excedeu o limite"));
      }
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
      if (tooBig()) {
        encerrar(child);
        finish(new Error("saída do gateway excedeu o limite"));
      }
    });
    child.once("error", (error) => finish(error));
    child.once("close", (code, signal) => {
      if (code === 0) return finish(null, stdout);
      finish(new Error(errorDetail(stderr, code ?? signal)));
    });
    timer = setTimeout(() => {
      encerrar(child);
      finish(new Error(`tempo limite de ${timeout} ms no gateway`));
    }, timeout);
  });
}

export function gatewayAsker({ raiz = ROOT, modelo = SKILLS_MODEL } = {}) {
  return async ({ caso, staging }) => {
    if (!staging) throw new Error("staging não foi passado ao gateway");
    const saved = snapshotFiles(staging, caso);
    try {
      applyCaseFiles(staging, caso);
      return await askProfile({ raiz, staging, caso, modelo });
    } finally {
      restoreFiles(staging, saved);
    }
  };
}

// gateway.sh's environment for the case's disposable profile: the ready config goes only to it.
export const profileEnv = (root, caseProfile, env = process.env) => ({ ...ambienteComRaizes(root, { env }), BRAIN_PERFIL: caseProfile.perfil, BRAIN_CONFIG: caseProfile.config, BRAIN_CONFIG_GERAR: "1" });

async function askProfile({ raiz, staging, caso, modelo }) {
  const caseProfile = prepareCaseProfile({ raiz, staging, caso, modelo });
  const sessao = randomUUID();
  const args = gatewayArgs({ perfil: caseProfile.perfil, sessao, pedido: caso.pedido });
  try {
    const stdout = await runWithTimeout(bashCommand(), args, {
      cwd: raiz,
      env: profileEnv(raiz, caseProfile),
    });
    const json = JSON.parse(stdout.slice(stdout.indexOf("{")));
    const stepsFile = join(homedir(), `.openclaw-${caseProfile.perfil}`, "passos", `${sessao}.jsonl`);
    return parseGatewayOutput(json, existsSync(stepsFile) ? readFileSync(stepsFile, "utf8") : "");
  } finally {
    try { unlinkSync(caseProfile.arquivo); } catch { /* already exited */ }
    try { rmSync(join(homedir(), `.openclaw-${caseProfile.perfil}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* disposable profile */ }
  }
}

// Runs each skill's cases. `perguntar({skill, caso, raiz})` returns
// { texto, ferramentas, skill, arquivos }; `cache` avoids repeating what already passed.
export async function runBehavioral(raiz = ROOT, { skill = null, perguntar, cache = new Map(), modelo = SKILLS_MODEL } = {}) {
  if (typeof perguntar !== "function") throw new Error("perguntar não foi passado");
  const folder = join(raiz, "Skills");
  const names = skillsInFolder(raiz);
  if (skill && !names.includes(skill)) throw new Error(`a skill ${skill} não existe`);

  const results = [];
  for (const nome of skill ? [skill] : names) {
    let cases;
    try { cases = JSON.parse(readFileSync(join(folder, nome, "casos.json"), "utf8")); } catch { cases = []; }
    const itens = [];
    for (const caso of selectCases(cases, nome)) {
      const key = cacheKey({ raiz, skill: nome, caso, modelo });
      if (cache.get(key) === "ok") {
        itens.push({ caso: caso.nome, estado: "cache", erros: [] });
        continue;
      }
      const file = caso.espera?.arquivo;
      const attempt = async () => {
        let antes;
        try {
          antes = caseFileHash(raiz, file);
        } catch (e) {
          return { caso: caso.nome, estado: "falhou", erros: [String(e?.message ?? e)] };
        }
        let output;
        try {
          output = await perguntar({ skill: nome, caso, raiz, staging: raiz });
        } catch (e) {
          return { caso: caso.nome, estado: "pulou", motivo: String(e?.message ?? e) };
        }
        let depois;
        try {
          depois = caseFileHash(raiz, file);
        } catch (e) {
          return { caso: caso.nome, estado: "falhou", erros: [String(e?.message ?? e)] };
        }
        const r = evaluateCase(caso, { ...output, arquivos: file ? { [file]: { antes, depois } } : undefined });
        return r.ok ? { caso: caso.nome, estado: "ok", erros: [] } : { caso: caso.nome, estado: "falhou", erros: r.erros, avaliado: true };
      };
      // The model varies: an eval failure gets a second attempt and only counts if it repeats.
      // Passing on the second is marked unstable and does not go into the cache, to be tested again.
      let item = await attempt();
      if (item.avaliado) {
        const second = await attempt();
        item = second.estado === "ok" ? { ...second, instavel: true, primeiraFalha: item.erros } : second;
      } else if (item.estado === "ok") {
        cache.set(key, "ok");
      }
      delete item.avaliado;
      itens.push(item);
    }
    const executados = itens.filter((i) => i.estado === "ok" || i.estado === "falhou").length;
    const emCache = itens.filter((i) => i.estado === "cache").length;
    const falharam = itens.filter((i) => i.estado === "falhou").length;
    const pulados = itens.filter((i) => i.estado === "pulou").length;
    const estado = falharam ? "falhou" : pulados || executados + emCache === 0 ? "pulou" : "ok";
    results.push({ nome, estado, ok: estado === "ok", selecionados: itens.length, executados, emCache, falharam, pulados, itens });
  }

  const selecionados = results.reduce((n, s) => n + s.selecionados, 0);
  const executados = results.reduce((n, s) => n + s.executados, 0);
  const emCache = results.reduce((n, s) => n + s.emCache, 0);
  const falharamCasos = results.reduce((n, s) => n + s.falharam, 0);
  const pulados = results.reduce((n, s) => n + s.itens.filter((i) => i.estado === "pulou").length, 0);
  const estado = falharamCasos ? "falhou" : pulados || executados + emCache === 0 ? "pulou" : "ok";
  return {
    estado,
    total: results.length,
    ok: results.filter((s) => s.estado === "ok").length,
    falharam: results.filter((s) => s.estado === "falhou").length,
    pularam: results.filter((s) => s.estado === "pulou").length,
    selecionados,
    executados,
    emCache,
    falharamCasos,
    pulados,
    skills: results,
  };
}

export function resultExitCode(r) {
  if (r?.estado === "ok") return 0;
  if (r?.estado === "falhou") return 1;
  return 2;
}

export { writeCache, writeResult, readCache };

function printStatic(r) {
  console.log("=== qualidade das skills (estático) ===");
  for (const s of r.skills) {
    const warning = s.avisos.length ? `, ${s.avisos.length} aviso(s)` : "";
    console.log(`\n${s.nome}: ${s.ok ? "ok" : "falhou"} (${s.casos} casos${warning})`);
    for (const a of s.erros) console.log(`  - ${a.arquivo}${a.linha ? `:${a.linha}` : ""}: ${a.mensagem}`);
    for (const a of s.avisos) console.log(`  - aviso: ${a.arquivo}${a.linha ? `:${a.linha}` : ""}: ${a.mensagem}`);
  }
  console.log(`\nTotal: ${r.ok} ok, ${r.falharam} falharam, ${r.comAviso} com aviso`);
}

function printBehavioral(r) {
  console.log("=== qualidade das skills (comportamental) ===");
  for (const s of r.skills) {
    console.log(`\n${s.nome}: ${s.estado}`);
    for (const i of s.itens) {
      const detail = i.estado === "falhou" ? `: ${i.erros.join("; ")}` : i.estado === "pulou" ? `: ${i.motivo}` : "";
      console.log(`  - ${i.caso}: ${i.estado}${detail}`);
    }
  }
  console.log(`\nSkills: ${r.ok} ok, ${r.falharam} falharam, ${r.pularam} pularam`);
  console.log(`Casos: ${r.selecionados} selecionados, ${r.executados} executados, ${r.emCache} em cache, ${r.falharamCasos} falharam, ${r.pulados} pularam`);
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const isStatic = process.argv.includes("--estatico");
  const forAll = process.argv.includes("--todas") || process.argv.includes("--comportamental");
  const onlySkill = opcao("skill");
  if (!isStatic && !forAll && !onlySkill) {
    console.error("Use --estatico, --skill <nome> ou --todas.");
    process.exit(2);
  }
  try {
    if (isStatic) {
      const r = evaluateStatic(ROOT, onlySkill);
      if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
      else printStatic(r);
      process.exit(r.falharam ? 1 : 0);
    }

    const modelo = SKILLS_MODEL;
    const cache = readCache(ROOT);
    const enabled = process.env.BRAIN_SKILLS_GATEWAY === "1";

    if (!enabled) {
      console.log("Comportamental pulado: defina BRAIN_SKILLS_GATEWAY=1 e suba o gateway de evals.");
      process.exit(2);
    }
    const capped = memoryCappedCommand();
    if (capped) {
      const r = spawnSync(capped.comando, capped.args, { stdio: "inherit", env: capped.env });
      process.exit(r.status ?? 2);
    }
    const staging = prepareWorkspace(ROOT);
    try {
      const r = await runBehavioral(staging, { skill: onlySkill ?? null, perguntar: gatewayAsker({ raiz: ROOT, modelo }), cache, modelo });
      writeCache(ROOT, cache);
      writeResult(ROOT, { ...r, em: new Date().toISOString(), modelo }, { skill: onlySkill ?? null });
      if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
      else printBehavioral(r);
      process.exit(resultExitCode(r));
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
