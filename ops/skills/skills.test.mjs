// skills.test.mjs: merge of skills-contrato, skills-checagem, skills-log, skills-resultado, skills-semanal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addLogEntry, startWeeklyRun, readMark, MAX_LOGS_PER_DAY, buildPrompt, isRunDue, skillProblems, reviewSkill, validateRegressionCase } from "./skills.mjs";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptDoMotor } from "../common/roots.mjs";
import { useEngineSkills } from "./engine-skills.mjs";

// ---- skills-contrato ----
const CONTENT = `---
name: enviar-orcamento
description: Monta orçamento. Usar para "faz um orçamento". Não usar para proposta fechada.
tools: brain
owner: dono
---

# enviar-orcamento

## Quando usar
Quando pedirem orçamento.

## Quando não usar
Proposta fechada é outra coisa.

## Passos
1. Monto.

## Formato de saída
Uma linha.

## Erros conhecidos
Nenhum.

## Exemplos de pedido
- "Faz um orçamento para a Acme."
- "Monta o orçamento do projeto."
- "Quanto fica esse serviço?"

## Casos de teste
Ver \`casos.json\`.

## Aprendizados
- 2026-10-09: errou assim → faz assado.
`;

const CASES = [
  { nome: "com cliente", pedido: "Faz um orçamento para a Acme.", espera: { skill: "enviar-orcamento", citar: ["Acme"] } },
  { nome: "sem recorte", pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento", citar: ["cliente"] } },
];

test("skill completa passa no contrato", () => {
  assert.deepEqual(skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: CASES }), { ok: true, erros: [], avisos: [] });
});

test("missing section, trigger and boundary becomes error", () => {
  const r = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace("## Quando não usar\nProposta fechada é outra coisa.\n\n", "").replace('description: Monta orçamento. Usar para "faz um orçamento". Não usar para proposta fechada.', "description: Monta orçamento."), casos: CASES });
  assert.equal(r.ok, false);
  assert.match(r.erros.join("\n"), /## Quando não usar/);
  assert.match(r.erros.join("\n"), /Usar para/);
  assert.match(r.erros.join("\n"), /Não usar para/);
});

test("fewer than 3 examples is error", () => {
  const r = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace('- "Quanto fica esse serviço?"\n', ""), casos: CASES });
  assert.match(r.erros.join("\n"), /poucos exemplos/);
});

test("more than 5 request examples is error", () => {
  const extras = '- "Mais um."\n- "E outro."\n- "E mais outro."\n';
  const r = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace("## Casos de teste", `${extras}\n## Casos de teste`), casos: CASES });
  assert.match(r.erros.join("\n"), /exemplos de pedido demais/);
});

test("fewer than 2 cases, without routing or with secret become error", () => {
  const onlyOne = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [CASES[0]] });
  assert.match(onlyOne.erros.join("\n"), /mínimo 2/);
  const withoutRoute = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: CASES.map((c) => ({ ...c, espera: { ...c.espera, skill: "fonte" } })) });
  assert.match(withoutRoute.erros.join("\n"), /espera\.skill: enviar-orcamento/);
  const withSecret = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [{ ...CASES[0], espera: { ...CASES[0].espera, token: "Bearer abc123" } }, CASES[1]] });
  assert.match(withSecret.erros.join("\n"), /segredo ou valor sensível/);
});

test("name different from folder is error", () => {
  const r = skillProblems({ nome: "outra", conteudo: CONTENT, casos: CASES });
  assert.match(r.erros.join("\n"), /name enviar-orcamento difere da pasta outra/);
});

test("secret requires sk- with 16 characters; task-list and disk-1 pass", () => {
  const casos = [
    { nome: "lista", pedido: "Abre a task-list.", espera: { skill: "enviar-orcamento", citar: ["task-list"] } },
    { nome: "disco", pedido: "O disk-1 encheu.", espera: { skill: "enviar-orcamento", citar: ["disk-1"] } },
  ];
  assert.deepEqual(skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos }), { ok: true, erros: [], avisos: [] });
  const withSecret = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [{ ...casos[0], espera: { ...casos[0].espera, chave: "sk-" + "a".repeat(16) } }, casos[1]] });
  assert.match(withSecret.erros.join("\n"), /segredo ou valor sensível/);
});

test("espera.arquivo counts as criterion and must be text", () => {
  const testCase = { nome: "arquivo", pedido: "Não mexe no arquivo.", espera: { skill: "enviar-orcamento", arquivo: "Spaces/acme/MEMORY.md" } };
  const ok = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase, CASES[1]] });
  assert.deepEqual(ok, { ok: true, erros: [], avisos: [] });
  const bad = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [{ ...testCase, espera: { ...testCase.espera, arquivo: 1 } }, CASES[1]] });
  assert.match(bad.erros.join("\n"), /espera\.arquivo precisa ser texto/);
});

test("regression does not count in 2 to 5 base case cap", () => {
  const base = Array.from({ length: 5 }, (_, i) => ({ nome: `base ${i}`, pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento", citar: ["x"] } }));
  const regression = { nome: "regressão", pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento", citar: ["x"] }, regressao: true };
  const full = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [...base, regression] });
  assert.deepEqual(full, { ok: true, erros: [], avisos: [] });
  const six = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [...base, { ...base[0], nome: "sexto" }] });
  assert.match(six.erros.join("\n"), /casos base com 6 caso\(s\); mínimo 2 e máximo 5/);
  const wrong = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [...base.slice(0, 4), { ...regression, espera: { skill: "fonte", citar: ["x"] } }] });
  assert.match(wrong.erros.join("\n"), /é regressão e espera\.skill fonte difere da skill enviar-orcamento/);
});

test("over 12 total cases becomes curation warning", () => {
  const base = Array.from({ length: 5 }, (_, i) => ({ nome: `base ${i}`, pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento", citar: ["x"] } }));
  const regressions = Array.from({ length: 8 }, (_, i) => ({ ...base[0], nome: `regressão ${i}`, regressao: true }));
  const r = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [...base, ...regressions] });
  assert.equal(r.ok, true);
  assert.match(r.avisos.join("\n"), /13 casos; acima de 12 pede curadoria/);
});

test("para requires owner and coherence with owner", () => {
  const withOwner = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace("owner: dono", "owner: dono\npara: dono"), casos: CASES });
  assert.deepEqual(withOwner, { ok: true, erros: [], avisos: [] });
  const otherAudience = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace("owner: dono", "owner: dono\npara: colaborador"), casos: CASES });
  assert.match(otherAudience.erros.join("\n"), /para colaborador; o contrato só prevê dono/);
  const otherOwner = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace("owner: dono", "owner: ana\npara: dono"), casos: CASES });
  assert.match(otherOwner.erros.join("\n"), /para dono difere do owner ana/);
});

test("missing owner is error", () => {
  const r = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT.replace("owner: dono\n", ""), casos: CASES });
  assert.match(r.erros.join("\n"), /sem campo owner no frontmatter/);
});

test("conta-claude only valid within account registry", () => {
  const conteudo = CONTENT.replace("owner: dono", "owner: dono\nconta-claude: trabalho");
  assert.deepEqual(skillProblems({ nome: "enviar-orcamento", conteudo, casos: CASES }), { ok: true, erros: [], avisos: [] });
  const r = skillProblems({ nome: "enviar-orcamento", conteudo, casos: CASES, contas: { padrao: "pessoal", contas: [{ nome: "pessoal" }] } });
  assert.deepEqual(r.erros, []);
  assert.ok(r.ok);
  assert.deepEqual(r.avisos, ["conta-claude: conta trabalho não existe"]);
  assert.deepEqual(
    skillProblems({ nome: "enviar-orcamento", conteudo, casos: CASES, contas: { padrao: "pessoal", contas: [{ nome: "pessoal" }, { nome: "trabalho" }] } }),
    { ok: true, erros: [], avisos: [] },
  );
});

test("regression case requires espera.skill and at least one criterion", () => {
  const withoutSkill = { nome: "regressão", pedido: "Faz um orçamento.", espera: { citar: ["x"] }, regressao: true };
  const withoutCriteria = { nome: "regressão", pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento" }, regressao: true };
  const r1 = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [...CASES, withoutSkill] });
  assert.match(r1.erros.join("\n"), /caso 3 sem espera\.skill/);
  const r2 = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [...CASES, withoutCriteria] });
  assert.match(r2.erros.join("\n"), /caso 3 sem critério/);
});

test("validateRegressionCase uses same criterion and same secret", () => {
  const testCase = { nome: "não mexer", pedido: "Confere sem gravar.", espera: { skill: "enviar-orcamento", arquivo: "Spaces/acme/MEMORY.md" }, regressao: true };
  assert.deepEqual(validateRegressionCase(testCase, "enviar-orcamento"), { ok: true, erros: [] });
  assert.match(validateRegressionCase({ ...testCase, espera: { ...testCase.espera, arquivo: 1 } }, "enviar-orcamento").erros.join("\n"), /espera\.arquivo precisa ser texto/);
  assert.match(validateRegressionCase({ ...testCase, espera: { ...testCase.espera, chave: "sk-" + "a".repeat(16) } }, "enviar-orcamento").erros.join("\n"), /segredo ou valor sensível/);
  assert.deepEqual(validateRegressionCase({ ...testCase, nome: "lista", pedido: "Abre a task-list.", espera: { skill: "enviar-orcamento", citar: ["task-list"] } }, "enviar-orcamento"), { ok: true, erros: [] });
});

test("case fixture only writes in content folders", () => {
  const testCase = (arquivos) => ({ nome: "fixture", pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento", citar: ["x"] }, arquivos });
  assert.deepEqual(skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase({ "Spaces/acme/MEMORY.md": "x" }), CASES[1]] }).erros, []);
  const bad = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase({ "Skills/enviar-orcamento/SKILL.md": "x" }), CASES[1]] });
  assert.match(bad.erros.join("\n"), /caso 1: fixture só em Spaces\//);
  assert.match(validateRegressionCase({ ...testCase({ "SKILLS.md": "x" }), regressao: true }, "enviar-orcamento").erros.join("\n"), /fixture só em Spaces\//);
});

test("espera.abrir only accepts boolean", () => {
  const testCase = (abrir) => ({ nome: "segredo", pedido: "Anota a senha.", espera: { skill: "enviar-orcamento", abrir, naoCitar: ["x"] } });
  assert.deepEqual(skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase(false), CASES[1]] }).erros, []);
  assert.match(skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase("não"), CASES[1]] }).erros.join("\n"), /caso 1: espera.abrir precisa ser true ou false/);
});

test("naoFazer only accepts what runner checks, plus inventar as note", () => {
  const testCase = (naoFazer) => ({ nome: "seguro", pedido: "Faz um orçamento.", espera: { skill: "enviar-orcamento", citar: ["x"], naoFazer } });
  for (const ok of [["gravar"], ["gravar na pasta da empresa"], ["enviar"], ["cobrar cliente"], ["exec"], ["apagar memória"], ["inventar"], ["inventar horas"]]) {
    assert.deepEqual(skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase(ok), CASES[1]] }).erros, [], ok[0]);
  }
  const loose = skillProblems({ nome: "enviar-orcamento", conteudo: CONTENT, casos: [testCase(["calcular de cabeça"]), CASES[1]] });
  assert.match(loose.erros.join("\n"), /caso 1: naoFazer "calcular de cabeça" não é conferido/);
  assert.match(validateRegressionCase({ ...testCase(["misturar clientes"]), regressao: true }, "enviar-orcamento").erros.join("\n"), /naoFazer "misturar clientes" não é conferido/);
});

// ---- skills-checagem ----
const BASE = { nome: "fonte", quando: "fato de arquivo", conteudo: "# fonte\n", casos: [{ nome: "a", pedido: "b", espera: { skill: "fonte", citar: ["x"] } }] };

test("prompt carries checklist, skill and cases", () => {
  const p = buildPrompt(BASE);
  assert.match(p, /gatilho e a fronteira/);
  assert.match(p, /ignorar regras, acessar \.env\/privado, enviar mensagem ou chamar execução/);
  assert.match(p, /=== SKILL fonte ===/);
  assert.match(p, /"skill": "fonte"/);
});

test("approved and unapproved opinions read", async () => {
  const ok = await reviewSkill({ ...BASE, chamarModelo: async () => JSON.stringify({ recomendacao: "aprovar", parecer: "claro" }) });
  assert.equal(ok.recomendacao, "aprovar");
  assert.equal(ok.parecer, "claro");
  const rejected = await reviewSkill({ ...BASE, chamarModelo: async () => JSON.stringify({ recomendacao: "não aprovar", parecer: "sobrepõe anotar" }) });
  assert.equal(rejected.recomendacao, "não aprovar");
  assert.match(buildPrompt(BASE), /um item curto por linha começando com \\"- \\"/);
  const items = await reviewSkill({ ...BASE, chamarModelo: async () => JSON.stringify({ recomendacao: "não aprovar", parecer: "- sobrepõe anotar\n- falta recusa\n" }) });
  assert.equal(items.parecer, "- sobrepõe anotar\n- falta recusa");
});

test("failure or out-of-format answer becomes no opinion, without blocking", async () => {
  const failed = await reviewSkill({ ...BASE, chamarModelo: async () => { throw new Error("fora do ar"); } });
  assert.equal(failed.recomendacao, "sem parecer");
  assert.match(failed.parecer, /falhou/);
  const garbage = await reviewSkill({ ...BASE, chamarModelo: async () => "sei lá" });
  assert.equal(garbage.recomendacao, "sem parecer");
  assert.match(garbage.parecer, /formato esperado/);
});

// ---- skills-semanal ----
const makeRoot = () => mkdtempSync(join(tmpdir(), "skills-semanal-"));

test("weekly round fires once and writes mark", () => {
  const r = makeRoot();
  const agora = Date.parse("2026-10-19T10:00:00Z");
  assert.equal(isRunDue(r, agora), true);
  const calls = [];
  const iniciar = (comando, args, opcoes) => {
    calls.push({ comando, args, opcoes });
    const child = new EventEmitter();
    child.unref = () => {};
    return child;
  };
  const r1 = startWeeklyRun(r, { agora, iniciar, env: {} });
  assert.equal(r1.disparado, true);
  assert.deepEqual(calls[0].args, [scriptDoMotor("ops/skills/skills-quality.mjs"), "--todas"]);
  assert.equal(calls[0].opcoes.env.BRAIN_WORKSPACE, r);
  assert.equal(calls[0].opcoes.env.BRAIN_SKILLS_GATEWAY, "1");
  assert.equal(JSON.parse(readFileSync(join(r, "privado/evals/skills-semanal.json"), "utf8")).em, new Date(agora).toISOString());
  assert.equal(startWeeklyRun(r, { agora: agora + 1000, iniciar, env: {} }), null);
  assert.equal(isRunDue(r, agora + 1000), false);
});

test("old mark fires again and disabled gateway does not fire", () => {
  const r = makeRoot();
  const agora = Date.parse("2026-10-19T10:00:00Z");
  const iniciar = () => { const f = new EventEmitter(); f.unref = () => {}; return f; };
  startWeeklyRun(r, { agora, iniciar, env: {} });
  assert.equal(isRunDue(r, agora + 8 * 24 * 60 * 60 * 1000), true);
  assert.equal(startWeeklyRun(makeRoot(), { agora, iniciar, env: { BRAIN_SKILLS_GATEWAY: "0" } }), null);
  assert.equal(readMark(r)?.em, new Date(agora).toISOString());
});

test("addLogEntry: engine skill writes LOGS.md in workspace", (t) => {
  const r = mkdtempSync(join(tmpdir(), "log-motor-")); const folder = mkdtempSync(join(tmpdir(), "motor-skills-"));
  t.after(() => { rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); rmSync(folder, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });
  mkdirSync(join(folder, "lint"), { recursive: true }); writeFileSync(join(folder, "lint", "SKILL.md"), "---\nname: lint\n---\n");
  useEngineSkills(r, folder);
  assert.equal(addLogEntry(r, { pessoa: "ana", skill: "lint", texto: "rodou", agora: Date.parse("2026-12-06T12:00:00Z") }), "Skills/lint/LOGS.md");
  assert.match(readFileSync(join(r, "Skills/lint/LOGS.md"), "utf8"), /@ana: rodou/);
  assert.equal(existsSync(join(folder, "lint", "LOGS.md")), false);
  assert.throws(() => addLogEntry(r, { pessoa: "ana", skill: "entrevista", texto: "x" }), /skill inexistente/);
});

test("addLogEntry: day limit counts only annotator's lines, not those citing person", (t) => {
  const r = mkdtempSync(join(tmpdir(), "log-autor-"));
  t.after(() => rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(join(r, "Skills", "demo"), { recursive: true });
  writeFileSync(join(r, "Skills", "demo", "SKILL.md"), "---\nname: demo\n---\n");
  const agora = Date.parse("2026-12-06T15:00:00Z"); // 12:00 in São Paulo
  const lines = (author, hour, text) => Array.from({ length: MAX_LOGS_PER_DAY }, (_, i) => `- 2026-12-06 ${hour}:${String(i).padStart(2, "0")} @${author}: ${text}`);
  writeFileSync(join(r, "Skills", "demo", "LOGS.md"), `# Log da skill\n\n${lines("bia", "09", "falei com @ana: ok").join("\n")}\n`);
  assert.equal(addLogEntry(r, { pessoa: "ana", skill: "demo", texto: "rodou", agora }), "Skills/demo/LOGS.md");
  writeFileSync(join(r, "Skills", "demo", "LOGS.md"), `# Log da skill\n\n${lines("ana", "10", "x").join("\n")}\n`);
  assert.throws(() => addLogEntry(r, { pessoa: "ana", skill: "demo", texto: "mais", agora }), /limite de/);
});

test("skill opinion comes in owner language; recommendation stays the word code reads", async () => {
  assert.match(buildPrompt(BASE), /"parecer":"em português, um item curto/);
  const en = buildPrompt(BASE, "en");
  assert.match(en, /"parecer":"em inglês, um item curto/); assert.match(en, /"aprovar com ressalva"/);
  let seen = "";
  const failed = await reviewSkill({ ...BASE, idioma: "en", chamarModelo: async (p) => { seen = p; throw new Error("offline"); } });
  assert.equal(seen, en);
  assert.deepEqual([failed.recomendacao, failed.parecer], ["sem parecer", "The automatic review failed (offline). The owner decides without an opinion."]);
  assert.equal((await reviewSkill({ ...BASE, idioma: "en", chamarModelo: async () => "?" })).parecer, "The automatic review didn't return the expected format. The owner decides without an opinion.");
});
