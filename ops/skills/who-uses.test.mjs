import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blockSkill, setWhoUses, readWhoUses, withoutSkills, skillOfPath, skillsNotForAgent } from "./who-uses.mjs";
import { contextoExtra } from "../agent/context.mjs";

const makeFolder = async (t) => { const r = await mkdtemp(join(tmpdir(), "quem-")); t.after(() => rm(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); return r; };
const INDEX = "| Skill | Quando |\n|---|---|\n| `ata` | ata |\n| `post` | post |\n";

test("skill without entry is for all; restricted only for list, and new agent stays out", async (t) => {
  const root = await makeFolder(t);
  assert.deepEqual(skillsNotForAgent(root, "qualquer"), []);
  setWhoUses(root, "post", ["posts"]);
  assert.deepEqual(skillsNotForAgent(root, "posts"), []);
  assert.deepEqual(skillsNotForAgent(root, "agente-criado-depois"), ["post"]);
  assert.deepEqual(skillsNotForAgent(root, "revy"), ["post"]);
  setWhoUses(root, "post", null);
  assert.deepEqual(readWhoUses(root), {});
  assert.throws(() => setWhoUses(root, "../x", []), /inválida/);
});

test("prompt index loses only outside skill line", async (t) => {
  const root = await makeFolder(t);
  await writeFile(join(root, "SKILLS.md"), INDEX);
  assert.match(withoutSkills(INDEX, ["post"]), /`ata`/);
  assert.doesNotMatch(withoutSkills(INDEX, ["post"]), /`post`/);
  const prompt = contextoExtra(root, { semSkills: ["post"] });
  assert.match(prompt, /`ata`/);
  assert.doesNotMatch(prompt, /`post`/);
});

test("hook bars reading and running outside skill, by any path; rest passes", async (t) => {
  const root = await makeFolder(t);
  setWhoUses(root, "post", ["posts"]);
  for (const [tool, params] of [["brain_ana__ler", { caminho: "Skills/post/SKILL.md" }], ["brain_ana__ler", { caminho: "Skills/ata/../post/SKILL.md" }], ["read", { path: "C:\\x\\Skills\\Post\\SKILL.md" }], ["read", { file_path: "../../Skills/post/casos.json" }], ["brain_ana__rodar", { skill: "post" }]]) {
    assert.equal(blockSkill(root, "revy", tool, params)?.block, true, JSON.stringify(params));
    assert.equal(blockSkill(root, "posts", tool, params), undefined);
  }
  assert.equal(blockSkill(root, "revy", "brain_ana__ler", { caminho: "Skills/ata/SKILL.md" }), undefined);
  assert.equal(blockSkill(root, "revy", "web_fetch", { path: "Skills/post" }), undefined);
  assert.equal(skillOfPath("Projects/x.md"), null);
});
