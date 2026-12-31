// Skills the engine brings to every client (<motor>/Skills/). The sem-vanusa and sem-gustavo guards only look at ops/ and site/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";
import { ENGINE_SKILLS, WORKSPACE_ONLY_FILES } from "./engine-skills.mjs";
import { skillProblems } from "./skills.mjs";

const FOLDER = join(raizDoMotor(), "Skills");
const FORBIDDEN = /vanusa|gustavo|timesheet|\bVOID\b|pasta da empresa|revyagent|plaud|\bobras?\b|escrit[oó]rio|valor-hora|sal[aá]rio/i;
// Skills only existing in some workspace: engine one cannot tell to open them.
const ONLY_IN_WORKSPACE = /`(github-write|resumo-repos|ensino|fechamento-mes|quem-nao-apontou|financeiro|rotina-trabalho)`/;

test("engine Skills/ has exactly ENGINE_SKILLS folders, without link or loose file", () => {
  const items = readdirSync(FOLDER).sort();
  assert.deepEqual(items, Object.keys(ENGINE_SKILLS).sort());
  for (const n of items) assert.ok(lstatSync(join(FOLDER, n)).isDirectory() && !lstatSync(join(FOLDER, n)).isSymbolicLink(), n);
});

for (const nome of Object.keys(ENGINE_SKILLS)) {
  // Extra file only with name here, and same text rules.
  const extras = { "gerar-arquivo": ["apresentacao.md"] }[nome] ?? [];
  test(`${nome}: contract, only SKILL.md and casos.json, LF, no client name`, () => {
    const files = readdirSync(join(FOLDER, nome)).sort();
    assert.deepEqual(files, ["SKILL.md", "casos.json", ...extras].sort());
    for (const a of WORKSPACE_ONLY_FILES) assert.ok(!files.includes(a));
    const text = readFileSync(join(FOLDER, nome, "SKILL.md"), "utf8");
    const cases = readFileSync(join(FOLDER, nome, "casos.json"), "utf8");
    const r = skillProblems({ nome, conteudo: text, casos: JSON.parse(cases) });
    assert.deepEqual(r.erros, []);
    for (const [fileName, t] of [["SKILL.md", text], ["casos.json", cases], ...extras.map((a) => [a, readFileSync(join(FOLDER, nome, a), "utf8")])]) {
      assert.ok(!t.includes("\r"), `${nome}/${fileName} com CRLF`);
      t.split("\n").forEach((l, i) => assert.ok(!FORBIDDEN.test(l), `${nome}/${fileName}:${i + 1}: ${l}`));
    }
    assert.ok(!ONLY_IN_WORKSPACE.test(text), `${nome} cita skill que só existe num workspace`);
    assert.ok(!/`(promover|entrevista)`/.test(text) || nome === "entrevista" || nome === "promover", `${nome} cita skill que pode estar desligada`);
  });
}

test("entrevista: invitation by one-time reminder to person, without whatsapp tool", () => {
  const t = readFileSync(join(FOLDER, "entrevista", "SKILL.md"), "utf8");
  const tools = /^tools:\s*(.+)$/m.exec(t)[1].split(",").map((s) => s.trim());
  assert.deepEqual(tools.sort(), ["area-privada", "brain"]);
  assert.match(t, /brain__propor_cron/);
  assert.match(t, /enviaPara/);
  assert.match(t, /Lembrete:/);
  assert.match(t, /brain__propor_skill/);
});
