// Factory skills in English: same seven, within same contract, served only to English workspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";
import { sectionBody, skillProblems } from "./skills.mjs";
import { ENGINE_SKILLS, engineSkillFile, skillsIndex, copySkillFromEngine } from "./engine-skills.mjs";
import { exemplosDaPessoa } from "../../site/server/examples.mjs";

const folderOf = (name) => join(raizDoMotor(), name);
function workspace(t, idioma) {
  const root = mkdtempSync(join(tmpdir(), "skills-en-")); t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(root, "config")); mkdirSync(join(root, "Skills"));
  writeFileSync(join(root, "config", "cliente.json"), JSON.stringify({ idioma }));
  writeFileSync(join(root, "SKILLS.md"), "# SKILLS.md\n\n| Skill | When |\n|---|---|\n");
  return root;
}

test("every Portuguese skill has its English one, with same files and within contract", () => {
  assert.deepEqual(readdirSync(folderOf("Skills-en")).sort(), Object.keys(ENGINE_SKILLS).sort());
  for (const nome of Object.keys(ENGINE_SKILLS)) {
    const read = (p, a) => readFileSync(join(folderOf(p), nome, a), "utf8");
    assert.deepEqual(readdirSync(join(folderOf("Skills-en"), nome)), readdirSync(join(folderOf("Skills"), nome)));
    for (const p of ["Skills", "Skills-en"]) assert.deepEqual(skillProblems({ nome, conteudo: read(p, "SKILL.md"), casos: JSON.parse(read(p, "casos.json")) }).erros, [], `${p}/${nome}`);
    const fieldOf = (t, c) => t.match(new RegExp(`^${c}: (.*)$`, "m"))?.[1];
    for (const c of ["name", "tools", "owner", "para"]) assert.equal(fieldOf(read("Skills-en", "SKILL.md"), c), fieldOf(read("Skills", "SKILL.md"), c), `${nome}: ${c}`);
    // Every tool cited in Portuguese is cited in English.
    const tools = (p) => [...new Set(read(p, "SKILL.md").match(/brain__\w+/g) ?? [])].sort();
    assert.deepEqual(tools("Skills-en"), tools("Skills"), nome);
  }
});

test("English workspace gets English ones; Portuguese stays same", (t) => {
  const en = workspace(t, "en"), pt = workspace(t, "pt");
  assert.match(readFileSync(engineSkillFile(en, "Skills/anotar/SKILL.md"), "utf8"), /^## When to use$/m);
  assert.match(readFileSync(engineSkillFile(pt, "Skills/anotar/SKILL.md"), "utf8"), /^## Quando usar$/m);
  assert.match(skillsIndex(en, readFileSync(join(en, "SKILLS.md"), "utf8")), /\| `anotar` \| "note this", "don't forget" \|/);
  assert.match(skillsIndex(pt, readFileSync(join(pt, "SKILLS.md"), "utf8")), /\| `anotar` \| "anota", "não esquece" \|/);
  copySkillFromEngine(en, "lembretes");
  assert.match(readFileSync(join(en, "Skills", "lembretes", "SKILL.md"), "utf8"), /Reminder: <what>/);
  assert.match(readFileSync(join(en, "SKILLS.md"), "utf8"), /remind me tomorrow at 8/);
  assert.ok(exemplosDaPessoa(en, { dono: true }).some((e) => /dentist|assignment|report/.test(e.texto)));
});

test("section found by title in any language", () => {
  assert.equal(sectionBody("## Lessons learned\nx\n## Other\ny", "Aprendizados").trim(), "x");
  assert.equal(sectionBody("## Aprendizados\nx", "Aprendizados").trim(), "x");
  assert.equal(sectionBody("## Outra\nx", "Aprendizados"), null);
});
