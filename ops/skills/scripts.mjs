// scripts.mjs: scripts + scripts-cabecalho + scripts-sim + scripts-backup.
import { spawn } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { linhaJson } from "../common/lines.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { EXECUCOES_COM_SIM } from "../approval/routines.mjs";
import { relativo, arquivoScriptsSim, pastaBackups } from "../common/paths.mjs";

// ---- scripts ----
// Skill script executor (company agent spec, section 7).
// Levels 1 and 2: Node with --permission (reads only the skill folder and bridge, writes only to tmp, no child process),
// empty environment. Level 3: directly on the machine, with the system minimum environment plus the keys it declared.
// Permission mode does NOT block the network: that is checked before the queue.
// Protocol in JSON lines: stdin receives {"entrada":...} and then bridge answers; stdout returns
// {"ponte":{id,tool,params}} (tool request, level 2 only) and finally {"saida":...}.
export const MAX_OUTPUT_CHARS = 1024 * 1024;
export const BRIDGE_FILE = fileURLToPath(new URL("./scripts-bridge.mjs", import.meta.url));
export const PRELOAD_FILE = fileURLToPath(new URL("./scripts-preload.mjs", import.meta.url));

export function skillScript(root, skill, acao) {
  if (typeof skill !== "string" || !SKILL_NAME.test(skill)) throw new Error(`Nome de skill inválido: ${skill}`);
  if (typeof acao !== "string" || !ACTION_NAME.test(acao)) throw new Error(`Nome de ação inválido: ${acao}`);
  let folder = resolve(root, "Skills", skill);
  if (existsSync(folder)) folder = realpathSync(folder); // permission mode compares the real path (macOS: /var -> /private/var)
  const md = join(folder, "SKILL.md");
  if (!existsSync(md)) throw new Error(`Skill inexistente: ${skill}`);
  const def = scriptsFromHeader(readFileSync(md, "utf8")).find((s) => s.acao === acao);
  if (!def) throw new Error(`A skill ${skill} não declara o script ${acao}`);
  const arquivo = join(folder, "scripts", `${acao}.mjs`);
  if (!existsSync(arquivo)) throw new Error(`Arquivo do script ausente: Skills/${skill}/scripts/${acao}.mjs`);
  if (!realpathSync(arquivo).startsWith(realpathSync(folder) + sep)) throw new Error("O script precisa ficar dentro da pasta da skill");
  return { skill, acao, nivel: def.nivel, dominios: def.dominios, tools: def.tools, chaves: def.chaves, grava: def.grava, arquivo };
}

// What Windows (or Unix) needs for a Node process to work; no .env key.
const SYSTEM_ENV = ["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "SYSTEMDRIVE", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "LANG", "TZ"];

// Level 3 receives only this. The name is compared case-insensitively (on Windows, Path and PATH are the same variable).
export function level3Env(chaves = [], env = process.env) {
  const wanted = new Set([...SYSTEM_ENV, ...chaves].map((k) => k.toUpperCase()));
  return Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && wanted.has(k.toUpperCase())));
}

function nodeSandbox(def, { tmp, ponte }) {
  return def.nivel === 3 ? [] : [
    "--permission",
    `--allow-fs-read=${dirname(dirname(def.arquivo))}`,
    `--allow-fs-read=${ponte}`,
    `--allow-fs-write=${tmp}`,
    `--allow-fs-read=${PRELOAD_FILE}`,
    "--disallow-code-generation-from-strings",
    `--import=${pathToFileURL(PRELOAD_FILE).href}`,
  ];
}

export function nodeArgs(def, { tmp, ponte = BRIDGE_FILE }) {
  return [...nodeSandbox(def, { tmp, ponte }), def.arquivo, pathToFileURL(ponte).href];
}

// Runs a script's cases through runScript (outside the sandbox; the script, inside it, in the level's isolation).
// With `codigo`, tests in a copy of the skill folder with the declared script; without it, tests what is already in `root`.
// Returns { ok, saida }: saida lists the failed cases (name, expected, received), trimmed.
export async function runCases(root, { skill, acao, nivel, dominios = [], tools = [], chaves = [], grava = [], codigo, casos, tempoMs = MAX_RUN_MS, tmpBase }) {
  let list;
  try { list = validateCases(casos); } catch (e) { return { ok: false, saida: e.message }; }
  const tmp = realpathSync(mkdtempSync(join(tmpBase ?? tmpdir(), "casos-script-")));
  try {
    let baseRoot = root;
    if (codigo !== undefined) {
      const folder = join(tmp, "Skills", skill);
      cpSync(join(root, "Skills", skill), folder, { recursive: true });
      const md = join(folder, "SKILL.md");
      writeFileSync(md, withDeclaredScript(readFileSync(md, "utf8"), { acao, nivel, dominios, tools, chaves, grava }));
      mkdirSync(join(folder, "scripts"), { recursive: true });
      writeFileSync(join(folder, "scripts", `${acao}.mjs`), codigo);
      baseRoot = tmp;
    }
    const failures = [];
    const deadline = Date.now() + tempoMs;
    const show = (v) => JSON.stringify(v) ?? "undefined";
    for (const c of list) {
      const fixedReplies = c.ponte ?? {};
      const ponte = async (tool) => {
        if (!Object.hasOwn(fixedReplies, tool)) throw new Error(`a ponte do caso não responde a ${tool}`);
        return fixedReplies[tool];
      };
      // Level 3 runs directly on the machine: cases go in rehearsal, so the check touches nothing.
      const r = await runScript(baseRoot, { skill, acao, entrada: c.entrada, ponte, tempoMs: Math.max(1, deadline - Date.now()), tmpBase, ensaio: nivel === 3 });
      if ("erro" in c) {
        if (r.ok) failures.push(`${c.nome}: esperava erro com "${c.erro}", recebeu saída ${show(r.saida)}`);
        else if (!r.erro.includes(c.erro)) failures.push(`${c.nome}: esperava erro com "${c.erro}", recebeu "${r.erro}"`);
      } else if (!r.ok) failures.push(`${c.nome}: esperava ${show(c.saida)}, deu erro "${r.erro}"`);
      else if (!isDeepStrictEqual(r.saida, c.saida)) failures.push(`${c.nome}: esperava ${show(c.saida)}, recebeu ${show(r.saida)}`);
    }
    return { ok: !failures.length, saida: failures.map((f) => f.slice(0, 300)).join(" | ").slice(0, 1000) };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// `ensaio`: the script receives ensaio() true and must change nothing (level 3: first run and cases).
export async function runScript(root, { skill, acao, entrada, ponte = null, tempoMs = MAX_RUN_MS, tmpBase, env = process.env, ensaio }) {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  let def;
  try { def = skillScript(root, skill, acao); } catch (e) { return { ok: false, erro: e.message, ms: elapsed() }; }
  const tmp = mkdtempSync(join(tmpBase ?? tmpdir(), "script-"));
  try {
    return await new Promise((done) => {
      const child = spawn(process.execPath, nodeArgs(def, { tmp: realpathSync(tmp) }), {
        cwd: tmp, env: def.nivel === 3 ? level3Env(def.chaves, env) : {}, stdio: ["pipe", "pipe", "pipe"],
      });
      let output, buf = "", err = "", exceeded = false, finished = false;
      const finish = (r) => { if (finished) return; finished = true; clearTimeout(timer); done({ ...r, ms: elapsed() }); };
      const timer = setTimeout(() => { exceeded = true; child.kill("SIGKILL"); }, tempoMs);
      const send = (obj) => { if (!child.stdin.destroyed) child.stdin.write(linhaJson(obj)); };
      child.stdin.on("error", () => {});
      send({ entrada, ensaio: ensaio === true });

      async function handleBridge(p) {
        const id = p?.id;
        try {
          if (def.nivel !== 2 || typeof ponte !== "function") throw new Error("este script não tem ponte");
          if (typeof p.tool !== "string" || !def.tools.includes(p.tool)) throw new Error(`tool não declarada no script: ${p.tool}`);
          send({ ponte: { id, resultado: await ponte(p.tool, p.params ?? {}) } });
        } catch (e) { send({ ponte: { id, erro: String(e?.message ?? e).slice(0, 300) } }); }
      }
      const handleLine = (l) => {
        let j; try { j = JSON.parse(l); } catch { return; }
        if (j && typeof j === "object" && j.ponte) handleBridge(j.ponte);
        else if (j && typeof j === "object" && "saida" in j) output = j;
      };
      child.stdout.on("data", (d) => {
        buf += d;
        if (buf.length > MAX_OUTPUT_CHARS) { exceeded = "saida"; child.kill("SIGKILL"); return; }
        const parts = buf.split("\n"); buf = parts.pop();
        parts.forEach(handleLine);
      });
      child.stderr.on("data", (d) => { err = (err + d).slice(-MAX_OUTPUT_CHARS); });
      child.on("error", (e) => finish({ ok: false, erro: `não consegui iniciar o script: ${e.message}` }));
      child.on("close", (code) => {
        if (buf.trim()) handleLine(buf);
        if (exceeded === true) return finish({ ok: false, erro: "tempo esgotado" });
        if (exceeded === "saida") return finish({ ok: false, erro: "saída grande demais" });
        if (code !== 0) {
          const lastLine = err.split("\n").filter((x) => x.trim() && !/^\s+at /.test(x) && !/^Node\.js v/.test(x) && !/^[\s^~]+$/.test(x)).pop() ?? "";
          return finish({ ok: false, erro: `script saiu com código ${code}${lastLine ? `: ${lastLine.trim().slice(0, 300)}` : ""}` });
        }
        if (!output) return finish({ ok: false, erro: "saída não é JSON" });
        finish({ ok: true, saida: output.saida });
      });
    });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// ---- scripts-cabecalho ----
// Skill script contract (company agent spec, section 7).
// SKILL.md declares the scripts in one frontmatter line, in JSON:
//   scripts: [{"acao":"calcular","nivel":1}, {"acao":"buscar","nivel":2,"tools":["brain_horas"]}]
// Level 3 lists in "chaves" the environment variables it receives (the rest of .env does not reach it) and in
// "grava" the folders or files it changes (copied before each real run).
// Each lives in Skills/<skill>/scripts/<action>.mjs, with <action>.casos.json beside it:
// a list of 1 to 50 cases { nome, entrada, saida } or { nome, entrada, erro: "excerpt" } (level 2: optional "ponte",
// { "<tool>": fixed result }). The brain runs each case through the executor and compares the output by deep equality.
// Receives JSON on standard input and returns JSON on standard output; level 2 calls tools through the bridge.
export const LEVELS = [1, 2, 3];
export const MAX_RUN_MS = 60_000;
export const ACTION_NAME = /^[a-z][a-z0-9-]{0,39}$/;
export const SKILL_NAME = /^[a-z][a-z0-9-]{0,59}$/;
export const KEY_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

// Returns the validated list, [] when the skill declares no scripts, or throws with the reason.
export function scriptsFromHeader(text) {
  const fm = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) return [];
  const line = fm[1].split(/\r?\n/).find((l) => /^scripts:/.test(l));
  if (!line) return [];
  let list;
  try { list = JSON.parse(line.slice("scripts:".length).trim()); }
  catch { throw new Error("scripts: precisa ser uma lista em JSON numa linha só"); }
  if (!Array.isArray(list) || !list.length) throw new Error("scripts: lista vazia ou não é lista");
  const seen = new Set();
  return list.map((s, i) => {
    const where = `scripts[${i}]`;
    if (s === null || typeof s !== "object" || Array.isArray(s)) throw new Error(`${where}: precisa ser objeto`);
    const extra = Object.keys(s).filter((k) => !["acao", "nivel", "dominios", "tools", "chaves", "grava"].includes(k));
    if (extra.length) throw new Error(`${where}: campo desconhecido ${extra.join(", ")}`);
    if (typeof s.acao !== "string" || !ACTION_NAME.test(s.acao)) throw new Error(`${where}: acao em minúsculas, números e hífen`);
    if (seen.has(s.acao)) throw new Error(`${where}: acao repetida ${s.acao}`);
    seen.add(s.acao);
    if (!LEVELS.includes(s.nivel)) throw new Error(`${where}: nivel 1, 2 ou 3`);
    for (const field of ["dominios", "tools", "chaves", "grava"]) {
      if (s[field] === undefined) continue;
      if (!Array.isArray(s[field]) || s[field].some((v) => typeof v !== "string" || !v)) throw new Error(`${where}: ${field} é lista de texto`);
    }
    if (s.nivel === 1 && (s.dominios?.length || s.tools?.length)) throw new Error(`${where}: nível 1 não usa dominios nem tools`);
    if (s.nivel !== 3 && s.chaves?.length) throw new Error(`${where}: só o nível 3 recebe chaves`);
    if (s.nivel !== 3 && s.grava?.length) throw new Error(`${where}: só o nível 3 declara grava`);
    const outside = (s.grava ?? []).find((g) => g.replaceAll("\\", "/").split("/").includes(".."));
    if (outside) throw new Error(`${where}: grava sem "..": ${outside}`);
    const bad = (s.chaves ?? []).find((c) => !KEY_NAME.test(c));
    if (bad) throw new Error(`${where}: chave em maiúsculas, números e _: ${bad}`);
    return { acao: s.acao, nivel: s.nivel, dominios: s.dominios ?? [], tools: s.tools ?? [], chaves: [...new Set(s.chaves ?? [])].sort(), grava: [...new Set(s.grava ?? [])] };
  });
}

// Puts (or swaps) the script on the frontmatter `scripts:` line; the rest of the text stays byte for byte equal.
export function withDeclaredScript(text, { acao, nivel, dominios = [], tools = [], chaves = [], grava = [] }) {
  const fm = String(text).match(/^---(\r?\n)([\s\S]*?)\r?\n---/);
  if (!fm) throw new Error("o SKILL.md não tem frontmatter");
  const nl = fm[1];
  const existing = scriptsFromHeader(text).filter((s) => s.acao !== acao);
  const compact = (s) => ({ acao: s.acao, nivel: s.nivel, ...(s.dominios?.length ? { dominios: s.dominios } : {}), ...(s.tools?.length ? { tools: s.tools } : {}), ...(s.chaves?.length ? { chaves: s.chaves } : {}), ...(s.grava?.length ? { grava: s.grava } : {}) });
  const newLine = `scripts: ${JSON.stringify([...existing, { acao, nivel, dominios, tools, chaves, grava }].map(compact))}`;
  scriptsFromHeader(`---\n${newLine}\n---`); // checks the result is valid
  const lines = fm[2].split(/\r?\n/);
  const i = lines.findIndex((l) => /^scripts:/.test(l));
  if (i >= 0) lines[i] = newLine; else lines.push(newLine);
  return `---${nl}${lines.join(nl)}${nl}---${text.slice(fm[0].length)}`;
}

export const MAX_CASES = 50;

// Checks the text (or list) of a script's cases. Returns the list or throws with the reason in Portuguese.
export function validateCases(text) {
  let list = text;
  if (typeof text === "string") {
    try { list = JSON.parse(text); } catch { throw new Error("casos: precisa ser JSON válido"); }
  }
  if (!Array.isArray(list) || !list.length) throw new Error("casos: precisa ser uma lista com pelo menos 1 caso");
  if (list.length > MAX_CASES) throw new Error(`casos: no máximo ${MAX_CASES} casos`);
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  list.forEach((c, i) => {
    const where = `casos[${i}]`;
    if (!isObject(c)) throw new Error(`${where}: precisa ser objeto`);
    const extra = Object.keys(c).filter((k) => !["nome", "entrada", "saida", "erro", "ponte"].includes(k));
    if (extra.length) throw new Error(`${where}: campo desconhecido ${extra.join(", ")}`);
    if (typeof c.nome !== "string" || !c.nome.trim()) throw new Error(`${where}: nome é texto não vazio`);
    if (!("entrada" in c)) throw new Error(`${where}: falta entrada`);
    if (("saida" in c) === ("erro" in c)) throw new Error(`${where}: informe saida ou erro, só um dos dois`);
    if ("erro" in c && (typeof c.erro !== "string" || !c.erro)) throw new Error(`${where}: erro é um trecho de texto`);
    if ("ponte" in c && !isObject(c.ponte)) throw new Error(`${where}: ponte é objeto { tool: resultado }`);
  });
  return list;
}

// ---- scripts-sim ----
// Level 3 state, kept in estado/scripts-sim.json, one entry per <skill>/<action>:
//   versao       hash of the script file plus declared chaves and grava; if any changes, the entry restarts
//   aprovacao    { proposta, por: [{ por, papel, quando }], em, chaves }: owner and developer who approved this version
//   ensaiado     the first run of this version already ran in rehearsal (changes nothing, tells what it would do)
//   aprovadas    runs with a "yes"; from EXECUCOES_COM_SIM on the script passes without asking (like routines)
//   liberado     an owner released before the 5
//   revogado     { por, em }: an owner cut it: the script does not run until a new proposal is approved
// A level 3 script without approval of the current version (edited outside the queue, for example) does not run.
export const SCRIPT_APPROVALS_FILE = relativo.scriptsSim;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const readApprovals = (root) => { try { const j = JSON.parse(readFileSync(arquivoScriptsSim(root), "utf8")); return isObject(j) ? j : {}; } catch { return {}; } };
export const scriptVersion = (def) => createHash("sha256").update(readFileSync(def.arquivo)).update(`\0${JSON.stringify(def.chaves ?? [])}\0${JSON.stringify(def.grava ?? [])}`).digest("hex").slice(0, 16);
const keyOf = (def) => `${def.skill}/${def.acao}`;
const scriptEntry = (root, def) => {
  const versao = scriptVersion(def), e = readApprovals(root)[keyOf(def)];
  return e?.versao === versao ? e : { versao, aprovacao: null, aprovadas: 0, liberado: false };
};
function writeApproval(root, def, e) {
  mkdirSync(dirname(arquivoScriptsSim(root)), { recursive: true });
  gravarAtomico(arquivoScriptsSim(root), JSON.stringify({ ...readApprovals(root), [keyOf(def)]: e }, null, 2) + "\n");
}
const passesAlone = (e) => e.liberado === true || e.aprovadas >= EXECUCOES_COM_SIM;

// Why this level 3 script cannot run now, or null. Levels 1 and 2 are never barred here.
export function scriptBlockReason(root, skill, action) {
  let def;
  try { def = skillScript(root, skill, action); } catch { return null; }
  if (def.nivel !== 3) return null;
  const e = scriptEntry(root, def);
  if (e.revogado) return `script revogado por @${e.revogado.por} em ${e.revogado.em.slice(0, 10)}; precisa de nova proposta`;
  if (!e.aprovacao) return "esta versão do script não foi aprovada por um dono e um desenvolvedor";
  return null;
}

// Called when the level 3 proposal is applied: keeps who approved this version and resets the count.
export function recordScriptApproval(root, skill, action, { proposta, aprovacoes, agora = Date.now() }) {
  const def = skillScript(root, skill, action);
  writeApproval(root, def, { versao: scriptVersion(def), aprovacao: { proposta, por: aprovacoes, em: new Date(agora).toISOString(), chaves: def.chaves, grava: def.grava }, ensaiado: false, aprovadas: 0, liberado: false });
  return SCRIPT_APPROVALS_FILE;
}

// An approved level 3 script that still asks for the "yes" returns the card. Barred, passing alone or another level: null.
export function scriptApprovalCard(root, skill, action, input) {
  let def;
  try { def = skillScript(root, skill, action); } catch { return null; }
  if (def.nivel !== 3 || scriptBlockReason(root, skill, action) || passesAlone(scriptEntry(root, def))) return null;
  const e = JSON.stringify(input ?? {});
  const rehearsal = needsRehearsal(root, skill, action);
  return {
    titulo: rehearsal ? `Ensaiar o script ${skill}/${action} (primeira vez: não muda nada)` : `Rodar o script ${skill}/${action}`,
    onde: "Script de skill (roda na máquina)",
    detalhes: [["Entrada", e.length > 160 ? `${e.slice(0, 159)}…` : e], ["Chaves", def.chaves.join(", ") || "nenhuma"], ...(def.grava.length && !rehearsal ? [["Copia antes", def.grava.join(", ")]] : [])],
  };
}
// The first run of an approved version runs in rehearsal. An entry without the field has passed this phase.
export function needsRehearsal(root, skill, action) {
  let def;
  try { def = skillScript(root, skill, action); } catch { return false; }
  return def.nivel === 3 && scriptEntry(root, def).ensaiado === false;
}
export function markRehearsed(root, skill, action) {
  const def = skillScript(root, skill, action);
  writeApproval(root, def, { ...scriptEntry(root, def), ensaiado: true });
}
export function countScriptRun(root, skill, action) {
  const def = skillScript(root, skill, action), e = scriptEntry(root, def);
  writeApproval(root, def, { ...e, aprovadas: e.aprovadas + 1 });
}
export function releaseScript(root, skill, action, { por, ehDono }) {
  if (!ehDono(por)) throw new Error("só um dono libera script de nível 3");
  const def = skillScript(root, skill, action), e = scriptEntry(root, def);
  if (!e.aprovacao) throw new Error("esta versão do script não foi aprovada");
  if (e.aprovadas < EXECUCOES_COM_SIM) throw new Error(`faltam execuções aprovadas: ${e.aprovadas} de ${EXECUCOES_COM_SIM}`);
  writeApproval(root, def, { ...e, liberado: true });
}
export function revokeScript(root, skill, action, { por, ehDono, agora = Date.now() }) {
  if (!ehDono(por)) throw new Error("só um dono revoga script de nível 3");
  const def = skillScript(root, skill, action);
  if (def.nivel !== 3) throw new Error("só script de nível 3 é revogado");
  writeApproval(root, def, { ...scriptEntry(root, def), liberado: false, revogado: { por, em: new Date(agora).toISOString() } });
  return SCRIPT_APPROVALS_FILE;
}
export const approvedScriptRuns = (root, skill, action) => scriptEntry(root, skillScript(root, skill, action)).aprovadas;

// What the dashboard shows of a skill's scripts. A declared script without file appears with `erro`.
export function scriptsStatus(root, skill) {
  let list;
  try { list = scriptsFromHeader(readFileSync(join(root, "Skills", skill, "SKILL.md"), "utf8")); } catch { return []; }
  return list.map((s) => {
    let def;
    try { def = skillScript(root, skill, s.acao); } catch (e) { return { acao: s.acao, nivel: s.nivel, erro: e.message }; }
    const summary = { acao: def.acao, nivel: def.nivel, tools: def.tools, chaves: def.chaves, ...(def.nivel === 3 ? { grava: def.grava } : {}) };
    if (def.nivel !== 3) return summary;
    const e = scriptEntry(root, def);
    return { ...summary, versao: e.versao, aprovacao: e.aprovacao, aprovadas: e.aprovadas, ensaiado: e.ensaiado !== false, passaSozinho: passesAlone(e), revogado: e.revogado ?? null, bloqueio: scriptBlockReason(root, skill, s.acao) };
  });
}

// ---- scripts-backup ----
// Copy of what a level 3 script declares in `grava`, before each real run.
// Kept in estado/backups/scripts/<skill>-<action>/<when>/, outside git and out of the agent's reach; keeps the last MAX_COPIES.
// A relative path belongs to the brain folder; an absolute one counts as is. What does not exist is skipped.
export const MAX_COPIES = 5;
export const MAX_BYTES = 100 * 1024 * 1024;

function sizeOf(path, limit) {
  const st = lstatSync(path);
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const name of readdirSync(path)) {
    total += sizeOf(join(path, name), limit - total);
    if (total > limit) break;
  }
  return total;
}

// Returns the copy folder, or null when there is nothing to copy. Too big: throws, and the script does not run.
export function copyBeforeRun(root, def, now = Date.now()) {
  const targets = (def.grava ?? []).map((g) => (isAbsolute(g) ? g : join(root, g))).filter((c) => existsSync(c));
  if (!targets.length) return null;
  let total = 0;
  for (const c of targets) {
    total += sizeOf(c, MAX_BYTES - total);
    if (total > MAX_BYTES) throw new Error(`o que o script grava passa de ${MAX_BYTES / 1024 / 1024} MB; não deu para copiar antes`);
  }
  const copiesFolder = join(pastaBackups(root), "scripts", `${def.skill}-${def.acao}`);
  const copyFolder = join(copiesFolder, new Date(now).toISOString().replace(/[:.]/g, "-"));
  mkdirSync(copyFolder, { recursive: true });
  targets.forEach((c, i) => cpSync(c, join(copyFolder, `${i + 1}-${basename(c)}`), { recursive: true, verbatimSymlinks: true }));
  for (const oldCopy of readdirSync(copiesFolder).sort().slice(0, -MAX_COPIES)) rmSync(join(copiesFolder, oldCopy), { recursive: true, force: true });
  return copyFolder;
}

// The old names, for an installation from before the English folders: during the update its code still runs and finds this file
// at the same path (ops/operations/handover.mjs).
export {
  LEVELS as NIVEIS, ACTION_NAME as NOME_ACAO, SKILL_NAME as NOME_SKILL, withDeclaredScript as comScriptDeclarado,
  validateCases as validarCasos, runCases as rodarCasos, recordScriptApproval as registrarAprovacao, runScript as rodarScript,
  skillScript as scriptDaSkill, scriptBlockReason as bloqueioDoScript, markRehearsed as marcarEnsaio, needsRehearsal as precisaDeEnsaio,
  copyBeforeRun as copiarAntes, approvedScriptRuns as aprovadasDoScript, countScriptRun as contarScript, releaseScript as liberarScript,
  revokeScript as revogarScript, scriptApprovalCard as simDoScript, scriptsStatus as estadoDosScripts,
};
