// The proof on one computer: the server and Postgres in this process; the pipeline in another, with real git, and only `claude` and `gh` fake.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { criarCard, eventos, lerCard, mudar } from "../cards.mjs";
import { pastaDeTrabalho } from "../folder.mjs";
import { SPEC, ate, comBanco } from "../../tests/pipeline-fixture.mjs";
import { createLink, hashOf } from "./server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const program = (file, text) => { writeFileSync(file, `#!${process.execPath}\n${text}`, { mode: 0o755 }); return file; };
// Answers each stage as Claude Code does, and leaves its environment behind for the test to read.
const CLAUDE = (seen) => `
const fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2);
if (args.includes("--version")) { console.log("2.1.354 (Claude Code)"); process.exit(0); }
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, env: process.env, cwd: process.cwd() }) + "\\n");
const id = args[args.indexOf("--session-id") + 1] || args[args.indexOf("--resume") + 1], out = (o) => console.log(JSON.stringify({ session_id: id, ...o }));
let rest = "";
process.stdin.on("data", (d) => { rest += d; if (!rest.includes("\\n")) return; rest = "";
  fs.writeFileSync("export.mjs", "export const csv = () => 'a,b';\\n");
  const text = "Pronto.\\nCommit: Add CSV export";
  out({ type: "system", subtype: "init", cwd: process.cwd(), tools: [], model: "claude-opus" });
  out({ type: "assistant", message: { id: "m1", role: "assistant", content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } } });
  out({ type: "result", subtype: "success", is_error: false, result: text, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });
});
process.stdin.on("end", () => process.exit(0));`;
const GH = (calls) => `
const { execFileSync } = require("node:child_process"), fs = require("node:fs"), a = process.argv.slice(2), is = (...w) => w.every((x, i) => a[i] === x);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(a) + "\\n");
if (is("repo", "clone")) execFileSync("git", ["clone", "-q", "https://github.com/" + a[2] + ".git", a[3]], { stdio: "inherit" });
else if (is("repo", "view")) console.log(JSON.stringify({ isPrivate: false, owner: { login: "acme" }, viewerPermission: "WRITE", isArchived: false, nameWithOwner: a[2] }));
else if (is("pr", "create")) console.log("https://github.com/acme/x/pull/1");
else if (is("api", "user")) console.log("ana");
else if (!is("pr", "list")) process.exit(1);`;
const REAL_GIT = process.platform === "win32" ? null : execFileSync("which", ["git"], { encoding: "utf8" }).trim();
const GIT = (folder) => `
const a = process.argv.slice(2), net = a.some((x) => ["push", "fetch", "clone", "ls-remote"].includes(x));
const r = require("node:child_process").spawnSync(${JSON.stringify(REAL_GIT)}, [...(net ? ["-c", "url." + ${JSON.stringify(folder)} + ".insteadOf=https://github.com/"] : []), ...a], { stdio: "inherit" });
process.exit(r.status ?? 1);`;

comBanco("a card goes to its PR with the pipeline alone in another process, and nothing of the server there", { timeout: 60_000 }, async (t, banco) => {
  if (process.platform === "win32") return t.skip("the fake programs are Unix ones");
  const top = realpathSync(mkdtempSync(join(tmpdir(), "two-"))); t.after(() => rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const at = (...p) => { const d = join(top, ...p); mkdirSync(d, { recursive: true }); return d; };
  // GitHub is a folder: only what git would send over the network goes to it, and the remote keeps its real address, which the pipeline checks before a push.
  const seed = at("seed"), remote = join(at("remote", "acme"), "x.git"), casa = at("casa"), bin = at("bin"), raiz = at("workspace"), seen = join(top, "claude.jsonl"), calls = join(top, "gh.jsonl");
  writeFileSync(join(casa, ".gitconfig"), `[user]\n\tname = Ana\n\temail = ana@example.com\n`);
  git(seed, "init", "-q", "-b", "main"); writeFileSync(join(seed, "README.md"), "x\n"); git(seed, "add", "-A"); git(seed, "-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "first");
  execFileSync("git", ["clone", "-q", "--bare", seed, remote]);
  program(join(bin, "gh"), GH(calls)); program(join(bin, "claude"), CLAUDE(seen)); program(join(bin, "git"), GIT(`${join(top, "remote")}/`));
  at("workspace", "config"); at("workspace", "Projects", "x");
  writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { dev: { nome: "Dev", personagem: "trabalho", faz: "programa", instrucoes: "x", modelo: "claude", contas: [], esteira: { etapas: { grill: false, produto: false, design: false, review: false, seguranca: false, qa: false } } } } }));
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ terminal: true, modulos: { desenvolvedor: true }, repos: { soLeitura: [], donos: ["acme"] }, esteira: { donosMain: ["acme"], orgsBarradas: [], qaBarrado: [] } }));
  writeFileSync(join(raiz, "Projects", "x", "INSTRUCOES.md"), "# x\n\nRepo: acme/x\nChecagem: `node --version`\nPreparo: ``\n");
  writeFileSync(join(raiz, "config", "identidade-git.json"), JSON.stringify({ padrao: { nome: "Ana", email: "ana@example.com" }, repos: {} }));
  git(raiz, "init", "-q");
  for (const s of ["implement", "tdd", "ponytail", "receiving-code-review", "verification-before-completion"]) { at("casa", ".claude", "skills", s); writeFileSync(join(casa, ".claude", "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: x\n---\n`); }

  const KEY = "k".repeat(43), talk = [], services = { "conversas.registrar": async (p, c) => { talk.push(...c.mensagens.map((m) => m.texto)); return { id: c.id }; }, "conversas.renomear": async () => null, step: async () => null };
  const link = createLink({ banco, keyHash: hashOf(KEY), services }), server = createServer((q, r) => link.handle(q, r));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const c0 = await criarCard(banco, { agente: "dev", pessoa: "ana", repo: "acme/x", projeto: "x", titulo: "Exportar CSV", pedido: "exporta", conversa: randomUUID() });
  writeFileSync(join(pastaDeTrabalho(raiz, c0.numero), "spec.md"), SPEC);
  await mudar(banco, c0.numero, { estado: "na-fila", etapa: "dev", despacho: randomUUID(), tipo: "feature", tamanho: "medio", tela: false, nivel: "normal" });

  const child = spawn(process.execPath, [join(HERE, "try-home.mjs")], { cwd: raiz, stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter), HOME: casa, TMPDIR: at("tmp"), LANG: "en_US.UTF-8", BRAIN_WORKSPACE: raiz, CLAUDE_BIN: join(bin, "claude"), LINK_URL: `http://127.0.0.1:${server.address().port}`, LINK_KEY: KEY, LINK_TICK_MS: "200" } });
  let said = "", wrong = ""; child.stdout.on("data", (d) => { said += d; }); child.stderr.on("data", (d) => { wrong += d; });
  const gone = new Promise((ok) => child.on("exit", ok));
  t.after(async () => { child.kill("SIGKILL"); await gone; link.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });

  let end = null;
  await ate(async () => { end = await lerCard(banco, c0.numero); return ["pr-pronta", "travou"].includes(end.estado) || child.exitCode !== null; }, 45_000).catch(() => {});
  assert.equal(end.estado, "pr-pronta", JSON.stringify({ end: [end.estado, end.etapa, end.motivo], said: said.slice(-2500), wrong: wrong.slice(-2500), events: (await eventos(banco, c0.numero)).map((e) => e.tipo) }, null, 1));
  assert.equal(end.pr, "https://github.com/acme/x/pull/1");
  const branch = git(remote, "for-each-ref", "--format=%(refname:short)").split("\n").find((b) => b !== "main");
  assert.match(git(remote, "show", `${branch}:export.mjs`), /csv/, "the code went to GitHub, and only there");
  assert.ok(talk.length > 0, "the conversation stays on the server");
  // Neither the key nor an address of the database reached what runs there.
  const envs = readFileSync(seen, "utf8");
  assert.equal(envs.includes(KEY) || /LINK_KEY|BRAIN_DB_URL|postgres:/.test(envs), false);
  child.stdin.write("stop\n"); await gone;
  const times = said.split("\n").filter((l) => l.includes('"times"')).map((l) => JSON.parse(l))[0];
  assert.ok(times.total > 10);
  t.diagnostic(`operations: ${JSON.stringify(times)}`);
  assert.ok(!existsSync(join(raiz, ".env")));
});
