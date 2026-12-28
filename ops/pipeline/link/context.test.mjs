// What goes down to the person's computer. A secret planted in every place of the server's workspace must not be in it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lerAgentes } from "../../agent/agents.mjs";
import { lerCliente } from "../../common/client.mjs";
import { identidadeDe } from "../../common/identity.mjs";
import { ehOBrain, setBrain } from "../config.mjs";
import { instrucoesDoProjeto, projetoDoRepo } from "../folder.mjs";
import { applyContext, contextFor, contextVersion } from "./context.mjs";

const put = (raiz, path, content) => { mkdirSync(dirname(join(raiz, path)), { recursive: true }); writeFileSync(join(raiz, path), typeof content === "string" ? content : JSON.stringify(content)); };
const SECRET = "planted-secret";
function server({ aprende = true } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "ctx-server-")), s = (n) => `${SECRET}-${n}`;
  put(raiz, ".env", `KEY=${s("env")}`);
  put(raiz, "config/pessoas.json", { ana: { nome: "Ana", dono: true, numero: s("number") }, bia: { nome: s("other-person"), agentes: [] } });
  put(raiz, "config/agentes.json", { agentes: {
    dev: { nome: "Dev", personagem: "trabalho", faz: "programa", instrucoes: "Escreva testes.", modelo: "claude", contas: [s("account")], aprende, esteira: { etapas: { qa: false } }, novo: s("field") },
    vendas: { nome: s("agent"), personagem: "trabalho", faz: s("does"), instrucoes: s("instructions"), modelo: "claude", contas: [] } } });
  put(raiz, "config/cliente.json", { nome: s("client"), idioma: "en", usuarioSsh: s("ssh"), terminal: true, modulos: { desenvolvedor: true, voz: true }, esteira: { donosMain: ["acme"], orgsBarradas: [] }, outra: s("client-field") });
  put(raiz, "config/identidade-git.json", { padrao: { nome: "Ana", email: "ana@example.test", token: s("git-token") }, repos: { "acme/x": { nome: "A", email: "a@example.test" } } });
  put(raiz, "config/perfis/ana.json", { idioma: "pt", bio: s("profile") });
  put(raiz, "config/contas-claude.json", { contas: [{ nome: s("claude") }] });
  put(raiz, "config/integracoes.json", { x: s("integration") });
  put(raiz, "privado/ana/MEMORY.md", "# MEMORY.md\n\n- 2026-12-01: Prefere respostas curtas\n"); put(raiz, "privado/ana/agentes/dev/MEMORY.md", "- 2026-12-01: Prefere TypeScript\n");
  put(raiz, "privado/ana/agentes/dev/conexoes.json", { x: s("connection") }); put(raiz, "privado/bia/MEMORY.md", `- 2026-12-01: ${s("bia")}\n`);
  put(raiz, "estado/conexoes/senhas.json", { x: s("state") });
  put(raiz, "Projects/loja/INSTRUCOES.md", "# Loja\n\nRepo: acme/x\nChecagem: `npm test`\n"); put(raiz, "Projects/loja/projeto.json", { repo: "acme/x", nota: s("project") }); put(raiz, "Projects/loja/MEMORY.md", s("project-memory"));
  return raiz;
}

test("only what a stage needs goes down, and no secret, account, agent or person of the server", () => {
  const c = contextFor(server(), { brain: "acme/brain" }), all = JSON.stringify(c);
  assert.deepEqual(Object.keys(c.files).sort(), ["Projects/loja/INSTRUCOES.md", "Projects/loja/projeto.json", "config/agentes.json", "config/cliente.json", "config/identidade-git.json", "config/perfis/ana.json"]);
  assert.deepEqual(all.match(new RegExp(`${SECRET}-[a-z-]+`, "g")) ?? [], []);
  assert.match(all, /Prefere respostas curtas/); assert.match(all, /Prefere TypeScript/);
  assert.doesNotMatch(JSON.stringify(contextFor(server({ aprende: false }), { brain: null })), /Prefere/, "with Learn off the stage has no notes, as on the server");
});

test("at home the pipeline reads the same settings, and what left the server leaves home", (t) => {
  t.after(() => setBrain(null));
  const raiz = server(), home = mkdtempSync(join(tmpdir(), "ctx-home-")), c = contextFor(raiz, { brain: "acme/brain" });
  applyContext(home, JSON.parse(JSON.stringify(c)));
  assert.equal(contextVersion(home), c.version);
  assert.equal(lerAgentes(home).dev.esteira.etapas.qa, false);
  assert.deepEqual([lerCliente(home).idioma, lerCliente(home).esteira.donosMain, identidadeDe(home, "acme/x").email], ["en", ["acme"], "a@example.test"]);
  assert.deepEqual([projetoDoRepo(home, "acme/x").projeto, ehOBrain("Acme/Brain")], ["loja", true]);
  assert.equal(readFileSync(instrucoesDoProjeto(home, "loja"), "utf8"), readFileSync(instrucoesDoProjeto(raiz, "loja"), "utf8"));
  put(home, "Projects/minha/INSTRUCOES.md", "of this computer");
  const { ["Projects/loja/INSTRUCOES.md"]: _, ["Projects/loja/projeto.json"]: __, ...files } = c.files;
  applyContext(home, { ...c, version: "2", files });
  assert.deepEqual([existsSync(join(home, "Projects/loja")), existsSync(join(home, "Projects/minha/INSTRUCOES.md"))], [false, true]);
});

test("a path outside the list is refused at home, whatever the server says", () => {
  const home = mkdtempSync(join(tmpdir(), "ctx-bad-"));
  for (const path of ["../x", "config/../../x", ".env", "config/pessoas.json", "Projects/a/../../x/INSTRUCOES.md", "Projects/a/.git/config", "/etc/x", "C:\\x"]) assert.throws(() => applyContext(home, { version: "1", brain: null, files: { [path]: "x" } }), /not of the context/, path);
});
