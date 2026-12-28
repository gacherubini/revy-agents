// The last check of a card on GitHub: settings, path, fallbacks. GitHub and the repository are fake; the database is real.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { arquivoAgentes } from "../common/paths.mjs";
import { comBanco, montar } from "../tests/pipeline-fixture.mjs";

const CI = { path: ".github/workflows/ci.yml", text: "on: pull_request\njobs:\n  unit:\n    steps:\n      - run: npm test\n" }, LINT = { path: ".github/workflows/lint.yml", text: "on: pull_request\njobs:\n  lint:\n    steps:\n      - run: npx eslint .\n" };
const choose = (raiz, github) => writeFileSync(arquivoAgentes(raiz), JSON.stringify({ agentes: { dev: { nome: "Dev", personagem: "trabalho", faz: "", instrucoes: "", contas: [], esteira: { github } } } }));

comBanco("the settings list each repository once, with what tests it and what the owner chose", async (t, banco) => {
  const files = { "acme/app": [CI, LINT], "acme/bare": [LINT], "acme/gone": null };
  const byTalk = new Map(), m = montar(t, banco, { ciclo: { alcancaRepo: async (r) => ({ ok: true, privado: r !== "acme/app", permissao: "WRITE" }), workflowFiles: async ({ conversa }) => files[byTalk.get(conversa)] } });
  for (const repo of ["acme/app", "acme/app", "acme/bare", "acme/gone"]) { const c = await m.card({ repo }); byTalk.set(c.conversa, repo); }
  choose(m.raiz, { "acme/bare": { on: true, workflows: [LINT.path] }, "acme/old": { on: false } });
  const list = Object.fromEntries((await m.esteira.githubRepos("dev")).map((r) => [r.repo, r]));
  assert.deepEqual(Object.keys(list).sort(), ["acme/app", "acme/bare", "acme/gone", "acme/old"]);
  assert.deepEqual(list["acme/app"], { repo: "acme/app", privado: false, on: false, chosen: false, tests: [CI.path], asked: false, workflows: [CI.path, LINT.path] });
  assert.deepEqual(list["acme/bare"], { repo: "acme/bare", privado: true, on: true, chosen: true, tests: [LINT.path], asked: true, workflows: [LINT.path] });
  assert.deepEqual([list["acme/gone"].tests, list["acme/old"].tests, list["acme/old"].chosen], [null, null, true]);
});
