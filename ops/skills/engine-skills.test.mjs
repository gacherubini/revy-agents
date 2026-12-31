import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ENGINE_SKILLS, engineSkillFile, skillsIndex, engineSkillItems, addTableRow, disabledModule, isEngineSkillName, skillOrigin, hasOnlyWorkspaceFiles, availableEngineSkills, copySkillFromEngine, useEngineSkills } from "./engine-skills.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { linkOuPular } from "../tests/fs-fixture.mjs";

const TABLE = "# SKILLS.md\n\n| Skill | Quando usar |\n|---|---|\n| `anotar` | anotar um fato |\n\nSkill nova: alguém pede, o dono aprova.\n";

// A workspace and Skills/ folder of a fake engine. `workspace`: { relative path: text }.
export function scenario(t, { modulos = {}, workspace = {}, motor = ["anotar", "lint", "entrevista"] } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "ws-skills-"));
  const pasta = mkdtempSync(join(tmpdir(), "motor-skills-"));
  t.after(() => { for (const p of [raiz, pasta]) rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ nome: "Teste", modulos }));
  writeFileSync(join(raiz, "SKILLS.md"), TABLE);
  for (const name of motor) {
    mkdirSync(join(pasta, name), { recursive: true });
    writeFileSync(join(pasta, name, "SKILL.md"), `---\nname: ${name}\n---\nversão do motor\n`);
    writeFileSync(join(pasta, name, "casos.json"), "[]\n");
  }
  for (const [rel, text] of Object.entries(workspace)) { mkdirSync(dirname(join(raiz, rel)), { recursive: true }); writeFileSync(join(raiz, rel), text); }
  useEngineSkills(raiz, pasta);
  return { raiz, pasta };
}

export const folderHash = (folder) => {
  const h = createHash("sha256");
  const walk = (p, rel = "") => { for (const n of readdirSync(p).sort()) { const c = join(p, n); if (statSync(c).isDirectory()) walk(c, `${rel}${n}/`); else h.update(`${rel}${n}\0`).update(readFileSync(c)); } };
  walk(folder); return h.digest("hex");
};
const FROM_WORKSPACE = { "Skills/anotar/SKILL.md": "---\nname: anotar\n---\nversão do workspace\n" };

test("ENGINE_SKILLS: four generic without module, interview and promotion behind modules", () => {
  assert.deepEqual(Object.keys(ENGINE_SKILLS), ["anotar", "captura-aprendizado", "lembretes", "gerar-arquivo", "lint", "entrevista", "promover"]);
  assert.equal(ENGINE_SKILLS.entrevista.modulo, "entrevista");
  assert.equal(ENGINE_SKILLS.promover.modulo, "promocaoMemoria");
  for (const n of ["anotar", "captura-aprendizado", "lembretes", "gerar-arquivo", "lint"]) assert.equal(ENGINE_SKILLS[n].modulo, undefined);
  for (const { quando } of Object.values(ENGINE_SKILLS)) assert.ok(quando && !quando.includes("|") && !/[\r\n]/.test(quando));
  assert.equal(isEngineSkillName("lint"), true);
  assert.equal(isEngineSkillName("extra"), false);
});

test("promover only shows with promocaoMemoria", (t) => {
  const { raiz } = scenario(t, { motor: ["promover"] });
  assert.deepEqual(availableEngineSkills(raiz), []);
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ nome: "Teste", modulos: { promocaoMemoria: true } }));
  assert.deepEqual(availableEngineSkills(raiz), ["promover"]);
});

test("without module: only generic ones workspace lacks; workspace's counts instead", (t) => {
  const { raiz } = scenario(t, { workspace: FROM_WORKSPACE });
  assert.deepEqual(availableEngineSkills(raiz), ["lint"]);
  assert.equal(skillOrigin(raiz, "anotar"), "workspace");
  assert.equal(skillOrigin(raiz, "lint"), "motor");
  assert.equal(skillOrigin(raiz, "entrevista"), null);
  assert.equal(disabledModule(raiz, "entrevista"), "entrevista");
  assert.equal(disabledModule(raiz, "lint"), null);
});

test("interview on shows; engine folder outside list or without SKILL.md does not count", (t) => {
  const { raiz, pasta } = scenario(t, { modulos: { entrevista: true }, motor: ["lint", "entrevista", "extra"] });
  mkdirSync(join(pasta, "anotar"), { recursive: true }); // without SKILL.md
  assert.deepEqual(availableEngineSkills(raiz), ["lint", "entrevista"]);
  assert.equal(skillOrigin(raiz, "extra"), null);
  assert.equal(skillOrigin(raiz, "anotar"), null);
});

test("workspace folder with only LOGS.md or LEARNINGS.md does not hide engine skill", (t) => {
  const { raiz } = scenario(t, { workspace: { "Skills/lint/LOGS.md": "# Log\n", "Skills/lint/LEARNINGS.md": "- x\n" } });
  assert.equal(skillOrigin(raiz, "lint"), "motor");
});

test("engineSkillFile: only visible engine skill file, never LOGS/LEARNINGS, never outside skill folder", (t) => {
  const { raiz, pasta } = scenario(t, { workspace: FROM_WORKSPACE });
  writeFileSync(join(pasta, "lint", "LOGS.md"), "plantado no motor\n");
  assert.equal(engineSkillFile(raiz, "Skills/lint/SKILL.md"), join(pasta, "lint", "SKILL.md"));
  assert.equal(engineSkillFile(raiz, "Skills/lint/casos.json"), join(pasta, "lint", "casos.json"));
  for (const rel of ["Skills/lint/LOGS.md", "Skills/lint/LEARNINGS.md", "Skills/anotar/SKILL.md", "Skills/entrevista/SKILL.md",
    "Skills/lint/../anotar/SKILL.md", "Skills/lint/nao.md", "Skills/lint", "Skills/lint/.oculto", "Skills//lint/SKILL.md", "MEMORY.md"]) {
    assert.equal(engineSkillFile(raiz, rel), null, rel);
  }
});

test("engineSkillFile: link inside engine skill pointing outside refused", (t) => {
  const { raiz, pasta } = scenario(t);
  const outside = join(pasta, "..", `fora-${Date.now()}.md`); writeFileSync(outside, "segredo\n");
  t.after(() => rmSync(outside, { force: true }));
  if (!linkOuPular(t, () => symlinkSync(outside, join(pasta, "lint", "fora.md")))) return;
  assert.equal(engineSkillFile(raiz, "Skills/lint/fora.md"), null);
});

test("engine skill folder linking outside does not count: neither visible nor file", (t) => {
  const { raiz, pasta } = scenario(t, { motor: ["anotar"] });
  const outside = mkdtempSync(join(tmpdir(), "fora-skill-"));
  t.after(() => rmSync(outside, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  writeFileSync(join(outside, "SKILL.md"), "---\nname: lint\n---\nde fora\n");
  if (!linkOuPular(t, () => symlinkSync(outside, join(pasta, "lint"), "junction"))) return;
  assert.deepEqual(availableEngineSkills(raiz), ["anotar"]);
  assert.equal(skillOrigin(raiz, "lint"), null);
  assert.equal(engineSkillFile(raiz, "Skills/lint/SKILL.md"), null);
});

test("engineSkillItems: engine names for Skills and Skills/<name>, without LOGS/LEARNINGS, dot or link; null elsewhere", (t) => {
  const { raiz, pasta } = scenario(t, { modulos: { entrevista: true }, workspace: { ...FROM_WORKSPACE, "Skills/lint/LOGS.md": "# Log\n" } });
  writeFileSync(join(pasta, "entrevista", "LOGS.md"), "plantado\n");
  writeFileSync(join(pasta, "entrevista", ".oculto"), "x\n");
  assert.deepEqual(engineSkillItems(raiz, "Skills"), ["lint", "entrevista"]);
  assert.deepEqual(engineSkillItems(raiz, "Skills/entrevista").sort(), ["SKILL.md", "casos.json"]);
  assert.deepEqual(engineSkillItems(raiz, "Skills/lint").sort(), ["SKILL.md", "casos.json"]);
  assert.equal(engineSkillItems(raiz, "Skills/anotar"), null);
  assert.equal(engineSkillItems(raiz, "Skills/nao-existe"), null);
  assert.equal(engineSkillItems(raiz, "Spaces"), null);
});

test("off and all in workspace: nothing to join and index is same string (pins)", (t) => {
  const { raiz } = scenario(t, { motor: ["anotar"], workspace: FROM_WORKSPACE });
  assert.equal(engineSkillItems(raiz, "Skills"), null);
  assert.equal(skillsIndex(raiz, TABLE), TABLE);
});

test("skillsIndex: new line right after table, workspace's counts, CRLF preserved, tableless untouched", (t) => {
  const { raiz } = scenario(t, { modulos: { entrevista: true }, workspace: FROM_WORKSPACE });
  assert.equal(skillsIndex(raiz, TABLE), TABLE.replace("| `anotar` | anotar um fato |\n",
    "| `anotar` | anotar um fato |\n| `lint` | saúde da pasta |\n| `entrevista` | \"quero ensinar uma tarefa\" |\n"));
  const withInterview = TABLE.replace("|\n\nSkill", "|\n| `entrevista` | ensinar |\n\nSkill");
  assert.match(skillsIndex(raiz, withInterview), /\| `entrevista` \| ensinar \|\n\| `lint` \| saúde da pasta \|\n\nSkill/);
  const crlf = TABLE.replaceAll("\n", "\r\n");
  assert.ok(!/[^\r]\n/.test(skillsIndex(raiz, crlf)));
  assert.equal(skillsIndex(raiz, "# SKILLS.md\n\nsem tabela\n"), "# SKILLS.md\n\nsem tabela\n");
});

test("addTableRow: after last table line, in file line ending; null without table", () => {
  assert.equal(addTableRow(TABLE, "| `x` | y |"), TABLE.replace("fato |\n", "fato |\n| `x` | y |\n"));
  assert.equal(addTableRow(TABLE.replaceAll("\n", "\r\n"), "| `x` | y |"), TABLE.replace("fato |\n", "fato |\n| `x` | y |\n").replaceAll("\n", "\r\n"));
  assert.equal(addTableRow("# só texto\n", "| `x` | y |"), null);
});

test("workspace and engine in same folder: no separate engine skill", () => {
  assert.deepEqual(availableEngineSkills(raizDoMotor()), []);
});

test("copySkillFromEngine: copies folder, puts line in SKILLS.md, touches neither engine nor LOGS.md", (t) => {
  const { raiz, pasta } = scenario(t, { workspace: { "Skills/lint/LOGS.md": "# Log\nmeu\n" } });
  const before = folderHash(pasta);
  assert.deepEqual(copySkillFromEngine(raiz, "lint"), ["Skills/lint/SKILL.md", "Skills/lint/casos.json", "SKILLS.md"]);
  assert.equal(readFileSync(join(raiz, "Skills/lint/SKILL.md"), "utf8"), "---\nname: lint\n---\nversão do motor\n");
  assert.equal(readFileSync(join(raiz, "Skills/lint/LOGS.md"), "utf8"), "# Log\nmeu\n");
  assert.match(readFileSync(join(raiz, "SKILLS.md"), "utf8"), /\| `lint` \| saúde da pasta \|\n\nSkill nova/);
  assert.equal(skillOrigin(raiz, "lint"), "workspace");
  assert.equal(folderHash(pasta), before);
  assert.throws(() => copySkillFromEngine(raiz, "lint"), /já está no workspace/);
  assert.throws(() => copySkillFromEngine(raiz, "entrevista"), /não vem do motor/);
});

test("copySkillFromEngine: table already citing skill gets no other line", (t) => {
  const { raiz } = scenario(t);
  writeFileSync(join(raiz, "SKILLS.md"), TABLE.replace("|\n\nSkill", "|\n| `lint` | do workspace |\n\nSkill"));
  assert.deepEqual(copySkillFromEngine(raiz, "lint"), ["Skills/lint/SKILL.md", "Skills/lint/casos.json"]);
  assert.equal(readFileSync(join(raiz, "SKILLS.md"), "utf8").match(/`lint`/g).length, 1);
});

test("copySkillFromEngine: CRLF SKILLS.md gets CRLF line", (t) => {
  const { raiz } = scenario(t);
  writeFileSync(join(raiz, "SKILLS.md"), TABLE.replaceAll("\n", "\r\n"));
  copySkillFromEngine(raiz, "lint");
  const text = readFileSync(join(raiz, "SKILLS.md"), "utf8");
  assert.match(text, /\| `lint` \| saúde da pasta \|\r\n/);
  assert.ok(!/[^\r]\n/.test(text));
});

test("copySkillFromEngine: without table or with colliding file, refuses before touching disk", (t) => {
  const { raiz } = scenario(t, { workspace: { "Skills/lint/casos.json": "[]\n" } });
  const before = folderHash(raiz);
  assert.throws(() => copySkillFromEngine(raiz, "lint"), /Skills\/lint\/casos\.json já existe no workspace sem o SKILL\.md/);
  assert.equal(folderHash(raiz), before);
  const other = scenario(t);
  writeFileSync(join(other.raiz, "SKILLS.md"), "# SKILLS.md\n\nsem tabela\n");
  const otherBefore = folderHash(other.raiz);
  assert.throws(() => copySkillFromEngine(other.raiz, "lint"), /não tem tabela/);
  assert.equal(folderHash(other.raiz), otherBefore);
});

test("copySkillFromEngine: copy failing midway leaves nothing (neither SKILL.md nor line)", (t) => {
  const { raiz, pasta } = scenario(t, { workspace: { "Skills/lint/references": "um arquivo onde o motor tem pasta\n" } });
  mkdirSync(join(pasta, "lint", "references"), { recursive: true });
  writeFileSync(join(pasta, "lint", "references", "a.md"), "referência\n");
  const before = folderHash(raiz);
  assert.throws(() => copySkillFromEngine(raiz, "lint"));
  assert.equal(folderHash(raiz), before);
  assert.equal(skillOrigin(raiz, "lint"), "motor");
});

test("copySkillFromEngine: failing write after copy undoes copy and line", (t) => {
  const { raiz } = scenario(t);
  const before = folderHash(raiz);
  assert.throws(() => copySkillFromEngine(raiz, "lint", { depois: () => { throw new Error("falhou depois"); } }), /falhou depois/);
  assert.equal(folderHash(raiz), before);
  assert.equal(existsSync(join(raiz, "Skills", "lint")), false);
});

test("copySkillFromEngine: if cleanup fails too, original error stays visible", (t) => {
  const { raiz } = scenario(t);
  const tableFile = join(raiz, "SKILLS.md");
  // cleanup rewrites SKILLS.md: a folder named .tmp makes this rewrite fail
  const depois = () => { mkdirSync(`${tableFile}.tmp`); throw new Error("falhou depois"); };
  let error;
  try { copySkillFromEngine(raiz, "lint", { depois }); } catch (e) { error = e; }
  assert.ok(error);
  assert.match(error.message, /falhou depois/);
});

test("hasOnlyWorkspaceFiles: only engine skill name with LOGS.md/LEARNINGS.md", (t) => {
  const { raiz } = scenario(t, { workspace: { "Skills/entrevista/LOGS.md": "x\n", "Skills/outra/LOGS.md": "x\n", "Skills/lint/LOGS.md": "x\n", "Skills/lint/notas.md": "x\n" } });
  assert.equal(hasOnlyWorkspaceFiles(raiz, "entrevista"), true);
  assert.equal(hasOnlyWorkspaceFiles(raiz, "outra"), false);
  assert.equal(hasOnlyWorkspaceFiles(raiz, "lint"), false);
  assert.equal(hasOnlyWorkspaceFiles(raiz, "anotar"), false);
});
