// Engine skills: the engine Skills/ folder and the workspace one complement each other.
// Resolution is per file: the workspace SKILL.md replaces the engine's; LOGS.md and LEARNINGS.md are always
// the workspace's; the engine is never written. Rule of the 2 Dec spec.
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { lerCliente, moduloLigado } from "../common/client.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { raizDoMotor } from "../common/roots.mjs";

export const ENGINE_SKILLS = Object.freeze({
  anotar: { quando: '"anota", "não esquece"' },
  "captura-aprendizado": { quando: '"deu errado, faz assim": correção de skill' },
  lembretes: { quando: '"me lembra amanhã às 8h": lembrete com hora' },
  "gerar-arquivo": { quando: '"faz um PDF disso", "me manda em planilha"' },
  lint: { quando: "saúde da pasta" },
  entrevista: { quando: '"quero ensinar uma tarefa"', modulo: "entrevista" },
  promover: { quando: "fato repetido da memória vira regra ou skill", modulo: "promocaoMemoria" },
});

// The English index, for the English workspace. The skill name is the same in both.
const WHEN_EN = Object.freeze({
  anotar: '"note this", "don\'t forget"',
  "captura-aprendizado": '"that went wrong, do it like this": skill correction',
  lembretes: '"remind me tomorrow at 8": reminder with a time',
  "gerar-arquivo": '"make a PDF of this", "send it as a spreadsheet"',
  lint: "health of the folder",
  entrevista: '"I want to teach a task"',
  promover: "repeated fact in memory becomes a rule or a skill",
});
const isEnglish = (root) => { try { return lerCliente(root).idioma === "en"; } catch { return false; } };
const whenToUse = (root, name) => (isEnglish(root) ? WHEN_EN[name] : ENGINE_SKILLS[name].quando);

export const WORKSPACE_ONLY_FILES = Object.freeze(["LOGS.md", "LEARNINGS.md"]);

// Per-workspace swaps, only for tests (like the brain queue).
const folderOverrides = new Map();

export function useEngineSkills(root, folder) {
  folderOverrides.set(resolve(root), folder);
}

export function engineSkillsFolder(root) {
  return folderOverrides.get(resolve(root)) ?? join(raizDoMotor(), isEnglish(root) ? "Skills-en" : "Skills");
}

export function isEngineSkillName(name) {
  return Object.hasOwn(ENGINE_SKILLS, name);
}

const realPath = (path) => { try { return realpathSync.native(path); } catch { return path; } };

function isFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

function isLink(path) {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
}

// Skill folder in the engine: a real folder (not a link) with SKILL.md.
function skillFolder(root, name) {
  const folder = join(engineSkillsFolder(root), name);
  let st;
  try { st = lstatSync(folder); } catch { return null; }
  if (!st.isDirectory() || st.isSymbolicLink()) return null;
  return isFile(join(folder, "SKILL.md")) ? folder : null;
}

// A module that throws counts as off.
function isModuleOn(root, name) {
  try { return moduloLigado(name, root); } catch { return false; }
}

export function availableEngineSkills(root) {
  if (!folderOverrides.has(resolve(root)) && realPath(root) === realPath(raizDoMotor())) return [];
  return Object.keys(ENGINE_SKILLS).filter((name) => {
    if (!skillFolder(root, name)) return false;
    const { modulo } = ENGINE_SKILLS[name];
    if (modulo && !isModuleOn(root, modulo)) return false;
    return !existsSync(join(root, "Skills", name, "SKILL.md"));
  });
}

export function skillOrigin(root, name) {
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (existsSync(join(root, "Skills", name, "SKILL.md"))) return "workspace";
  return availableEngineSkills(root).includes(name) ? "motor" : null;
}

export function disabledModule(root, name) {
  if (!isEngineSkillName(name)) return null;
  const { modulo } = ENGINE_SKILLS[name];
  if (!modulo || !skillFolder(root, name)) return null;
  return isModuleOn(root, modulo) ? null : modulo;
}

export function engineSkillFile(root, rel) {
  const m = /^Skills\/([^/]+)\/(.+)$/.exec(rel);
  if (!m) return null;
  const [, name, rest] = m;
  if (skillOrigin(root, name) !== "motor") return null;
  const parts = rest.split("/");
  if (parts.some((p) => p === "" || p === ".." || p.startsWith("."))) return null;
  if (WORKSPACE_ONLY_FILES.includes(rest)) return null;
  const target = join(engineSkillsFolder(root), name, ...parts);
  if (!isFile(target)) return null;
  const skillsRoot = realPath(engineSkillsFolder(root));
  const realTarget = realPath(target);
  return realTarget.startsWith(join(skillsRoot, name) + sep) ? target : null;
}

export function engineSkillItems(root, rel) {
  if (rel === "Skills") {
    const names = availableEngineSkills(root);
    return names.length ? names : null;
  }
  const m = /^Skills\/([^/]+)$/.exec(rel);
  if (!m) return null;
  const name = m[1];
  if (skillOrigin(root, name) !== "motor") return null;
  const folder = join(engineSkillsFolder(root), name);
  let names;
  try { names = readdirSync(folder); } catch { return null; }
  return names.filter((n) => !n.startsWith(".") && !WORKSPACE_ONLY_FILES.includes(n) && !isLink(join(folder, n))).sort();
}

export function addTableRow(text, row) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  const lastRow = lines.findLastIndex((l) => l.startsWith("|"));
  if (lastRow < 0) return null;
  lines.splice(lastRow + 1, 0, row);
  return lines.join(eol);
}

function namesInTable(text) {
  const names = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*\|\s*`([^`]+)`\s*\|/);
    if (m) names.add(m[1]);
  }
  return names;
}

// Files of an engine skill, relative with "/": recursive, without links, without names starting with a dot,
// without those that are always the workspace's, in order.
function skillFiles(folder, rel = "") {
  const files = [];
  for (const name of readdirSync(folder).sort()) {
    if (name.startsWith(".") || (!rel && WORKSPACE_ONLY_FILES.includes(name))) continue;
    const path = join(folder, name);
    if (isLink(path)) continue;
    if (lstatSync(path).isDirectory()) files.push(...skillFiles(path, `${rel}${name}/`));
    else files.push(`${rel}${name}`);
  }
  return files.sort();
}

// Copies the engine skill to the workspace before changing (the workspace copy replaces the engine's).
// Checks everything before touching disk. SKILL.md last: it is what makes the copy count.
// Any failure, in the copy or in `depois`, deletes what this call created and restores the previous SKILLS.md.
export function copySkillFromEngine(root, name, { depois } = {}) {
  if (existsSync(join(root, "Skills", name, "SKILL.md"))) throw new Error(`a skill ${name} já está no workspace`);
  if (skillOrigin(root, name) !== "motor") throw new Error(`a skill ${name} não vem do motor`);
  const source = join(engineSkillsFolder(root), name);
  const files = skillFiles(source); // relative with "/", recursive, without links, without names starting with a dot, without WORKSPACE_ONLY_FILES, in .sort()
  for (const a of files) {
    if (existsSync(join(root, "Skills", name, a))) throw new Error(`Skills/${name}/${a} já existe no workspace sem o SKILL.md: resolva antes`);
  }
  const tableFile = join(root, "SKILLS.md");
  const before = existsSync(tableFile) ? readFileSync(tableFile, "utf8") : "";
  const isListed = namesInTable(before).has(name);
  const newTable = isListed ? null : addTableRow(before, `| \`${name}\` | ${whenToUse(root, name)} |`);
  if (!isListed && newTable === null) throw new Error("SKILLS.md não tem tabela de skills");

  const created = [], createdFolders = [];
  let tableWritten = false;
  const copyFile = (a) => {
    const destination = join(root, "Skills", name, a);
    for (let d = dirname(destination); !existsSync(d); d = dirname(d)) createdFolders.push(d);
    created.push(destination);
    gravarAtomico(destination, readFileSync(join(source, a), "utf8"));
  };
  try {
    for (const a of files) if (a !== "SKILL.md") copyFile(a);
    if (newTable !== null) { gravarAtomico(tableFile, newTable); tableWritten = true; }
    copyFile("SKILL.md");
    depois?.();
  } catch (error) {
    // Each removal is independent: a path that cannot be deleted (child of a file, for example)
    // must not stop cleaning the rest and leave a half copy in the workspace.
    const cleanupErrors = [];
    const cleanUp = (fn) => { try { fn(); } catch (e) { cleanupErrors.push(e); } };
    for (const c of created.reverse()) {
      cleanUp(() => rmSync(c, { force: true }));
      cleanUp(() => rmSync(`${c}.tmp`, { force: true }));
    }
    if (tableWritten) cleanUp(() => gravarAtomico(tableFile, before));
    cleanUp(() => rmSync(`${tableFile}.tmp`, { force: true }));
    for (const d of createdFolders.sort((x, y) => y.length - x.length)) {
      cleanUp(() => { if (existsSync(d) && !readdirSync(d).length) rmSync(d, { recursive: true }); });
    }
    if (cleanupErrors.length) error.message += ` (e a limpeza falhou: ${cleanupErrors[0].message})`;
    throw error;
  }
  return [...files.map((a) => `Skills/${name}/${a}`), ...(newTable !== null ? ["SKILLS.md"] : [])];
}

// A workspace folder with only files that are always the workspace's: the engine skill still counts.
export function hasOnlyWorkspaceFiles(root, name) {
  if (!isEngineSkillName(name)) return false;
  const folder = join(root, "Skills", name);
  if (!existsSync(folder)) return false;
  let items;
  try { items = readdirSync(folder); } catch { return false; }
  return items.every((n) => WORKSPACE_ONLY_FILES.includes(n));
}

export function skillsIndex(root, text) {
  const listed = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*\|\s*`([^`]+)`\s*\|/);
    if (m) listed.add(m[1]);
  }
  const available = availableEngineSkills(root);
  let output = text;
  for (const name of Object.keys(ENGINE_SKILLS)) {
    if (listed.has(name) || !available.includes(name)) continue;
    const updated = addTableRow(output, `| \`${name}\` | ${whenToUse(root, name)} |`);
    if (updated === null) return text;
    output = updated;
  }
  return output;
}
