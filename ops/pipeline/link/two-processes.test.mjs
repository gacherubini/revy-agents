// Both computers on one: the server and Postgres in this process; the person's computer (computer.mjs) in another, with a folder of its own, empty, and real git.
// Only `claude` and `gh` are fake.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { atPlace, criarCard, eventos, lerCard, mudar } from "../cards.mjs";
import { pastaDeTrabalho } from "../folder.mjs";
import { SPEC, ate, comBanco, montar } from "../../tests/pipeline-fixture.mjs";
import { developerAtHome } from "./developer.mjs";
import { LINK_VERSION } from "./operations.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const program = (file, text) => { writeFileSync(file, `#!${process.execPath}\n${text}`, { mode: 0o755 }); return file; };
// Answers each stage as Claude Code does, and leaves its environment behind for the test to read.
const CLAUDE = (seen) => `
const fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2);
if (args.includes("--version")) { console.log("2.1.354 (Claude Code)"); process.exit(0); }
if (args[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, email: "ana@example.com", subscriptionType: "max", orgId: "o1", accessToken: "never-this" })); process.exit(0); }
fs.appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, env: process.env, cwd: process.cwd() }) + "\\n");
const id = args[args.indexOf("--session-id") + 1] || args[args.indexOf("--resume") + 1], out = (o) => console.log(JSON.stringify({ session_id: id, ...o }));
let rest = "";
process.stdin.on("data", (d) => { rest += d; if (!rest.includes("\\n")) return; rest = "";
  // Longer than one look at what is alive (LOOK_MS), so that the live state has time to be seen.
  setTimeout(() => {
  fs.writeFileSync("export.mjs", "export const csv = () => 'a,b';\\n");
  const text = "Pronto.\\nCommit: Add CSV export";
  out({ type: "system", subtype: "init", cwd: process.cwd(), tools: [], model: "claude-opus" });
  out({ type: "assistant", message: { id: "m1", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } } });
  out({ type: "result", subtype: "success", is_error: false, result: text, num_turns: 1, modelUsage: { "claude-opus-5-6": { inputTokens: 1, outputTokens: 1 } }, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });
  }, 2200);
});
process.stdin.on("end", () => setTimeout(() => process.exit(0), 2500));`;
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

comBanco("a card goes to its PR with the pipeline alone in another process, its app opens there, and nothing of the server does", { timeout: 90_000 }, async (t, banco) => {
  if (process.platform === "win32") return t.skip("the fake programs are Unix ones");
  const top = realpathSync(mkdtempSync(join(tmpdir(), "two-"))); t.after(() => rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const at = (...p) => { const d = join(top, ...p); mkdirSync(d, { recursive: true }); return d; };
  // GitHub is a folder: only what git would send over the network goes to it, and the remote keeps its real address, which the pipeline checks before a push.
  const seed = at("seed"), remote = join(at("remote", "acme"), "x.git"), casa = at("casa"), bin = at("bin"), raiz = at("workspace"), mine = at("mine"), seen = join(top, "claude.jsonl"), calls = join(top, "gh.jsonl");
  writeFileSync(join(casa, ".gitconfig"), `[user]\n\tname = Ana\n\temail = ana@example.com\n`);
  git(seed, "init", "-q", "-b", "main"); writeFileSync(join(seed, "README.md"), "x\n"); git(seed, "add", "-A"); git(seed, "-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-qm", "first");
  execFileSync("git", ["clone", "-q", "--bare", seed, remote]);
  program(join(bin, "gh"), GH(calls)); program(join(bin, "claude"), CLAUDE(seen)); program(join(bin, "git"), GIT(`${join(top, "remote")}/`));
  at("workspace", "config"); at("workspace", "Projects", "x");
  writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { dev: { nome: "Dev", personagem: "trabalho", faz: "programa", instrucoes: "x", modelo: "claude", contas: [], esteira: { etapas: { grill: false, produto: false, design: false, review: false, seguranca: false, qa: false } } } } }));
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ terminal: true, modulos: { desenvolvedor: true }, repos: { soLeitura: [], donos: ["acme"] }, esteira: { donosMain: ["acme"], orgsBarradas: [], qaBarrado: [] } }));
  writeFileSync(join(raiz, "Projects", "x", "INSTRUCOES.md"), "# x\n\nRepo: acme/x\nChecagem: `node --version`\nPreparo: ``\n");
  writeFileSync(join(raiz, "config", "identidade-git.json"), JSON.stringify({ padrao: { nome: "Ana", email: "ana@example.com" }, repos: {} }));
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ ana: { nome: "Ana", dono: true } }));
  writeFileSync(join(raiz, ".env"), "SERVER_ONLY=planted-secret\n");
  for (const s of ["implement", "tdd", "ponytail", "receiving-code-review", "verification-before-completion"]) { at("casa", ".claude", "skills", s); writeFileSync(join(casa, ".claude", "skills", s, "SKILL.md"), `---\nname: ${s}\ndescription: x\n---\n`); }

  const talk = [], steps = [], published = [], told = [], turns = [];
  const conversas = { registrar: async (p, c) => { talk.push(...c.mensagens.map((m) => m.texto)); return { id: c.id }; }, renomear: async () => null };
  const local = montar(t, atPlace(banco, null), { raiz: at("unused") }).esteira;
  const home = developerAtHome({ raiz, banco, local, conversas, placeOf: () => true, writeStep: (id, e) => steps.push([id, e.tipo]), writeTurn: async (row) => { turns.push(row); }, sincronizar: async (o) => { published.push(o.mensagem); return { status: "feito" }; },
    avisos: { depois: async (antes, c) => { told.push([antes, c.estado, c.numero]); } } });
  const { id: mac, key: KEY } = await home.computers.connect({ ticket: home.computers.newTicket(), name: "Mac", platform: "darwin", version: LINK_VERSION });
  const server = createServer((q, r) => home.link.handle(q, r));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const c0 = await criarCard(atPlace(banco, mac), { agente: "dev", pessoa: "ana", repo: "acme/x", projeto: "x", titulo: "Exportar CSV", pedido: "exporta", conversa: randomUUID() });
  writeFileSync(join(pastaDeTrabalho(raiz, c0.numero), "spec.md"), SPEC);
  await mudar(banco, c0.numero, { estado: "na-fila", etapa: "dev", despacho: randomUUID(), tipo: "feature", tamanho: "medio", tela: false, nivel: "normal" });

  const child = spawn(process.execPath, [join(HERE, "computer.mjs")], { cwd: mine, stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter), HOME: casa, TMPDIR: at("tmp"), LANG: "en_US.UTF-8", BRAIN_WORKSPACE: mine, CLAUDE_BIN: join(bin, "claude") } });
  child.stdin.write(`${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, key: KEY })}\n`);
  let said = "", wrong = ""; child.stdout.on("data", (d) => { said += d; }); child.stderr.on("data", (d) => { wrong += d; });
  const gone = new Promise((ok) => child.on("exit", ok));
  t.after(async () => { child.kill("SIGKILL"); await gone; home.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });

  let end = null, phases = 0, live = 0, connected = false;
  await ate(async () => {
    if (home.esteira.fase(c0.numero)) phases++; if (home.andamento("ana").some((x) => x.conversa === c0.conversa)) live++; connected ||= (await home.status()).connected;
    end = await lerCard(banco, c0.numero); return ["pr-pronta", "travou"].includes(end.estado) || child.exitCode !== null;
  }, 45_000).catch(() => {});
  assert.equal(end.estado, "pr-pronta", JSON.stringify({ end: [end.estado, end.etapa, end.motivo], said: said.slice(-2500), wrong: wrong.slice(-2500), events: (await eventos(banco, c0.numero)).map((e) => e.tipo) }, null, 1));
  assert.equal(end.pr, "https://github.com/acme/x/pull/1");
  const branch = git(remote, "for-each-ref", "--format=%(refname:short)").split("\n").find((b) => b !== "main");
  assert.match(git(remote, "show", `${branch}:export.mjs`), /csv/, "the code went to GitHub, and only there");
  // The screens of the server show it as if it ran there.
  await ate(() => steps.some(([, k]) => k === "fim") && told.some(([, estado]) => estado === "pr-pronta"));
  assert.ok(connected && phases + live > 0, `the live state arrives: ${phases} ${live}`);
  assert.ok(talk.length > 0 && steps.every(([id]) => id === c0.conversa) && told.some(([, estado, n]) => estado === "pr-pronta" && n === c0.numero), JSON.stringify({ talk: talk.length, steps: steps.length, told }));
  // The Monitor of the server has its replies, and the card's diary has the model that answered.
  const [turn] = turns.filter((x) => x.etapa === "dev");
  assert.deepEqual([turn?.pessoa, turn?.agente, turn?.canal, turn?.conversa, turn?.card, turn?.resultado], ["ana", "dev", "fabrica", c0.conversa, c0.numero, "ok"], JSON.stringify(turns));
  assert.deepEqual((await eventos(banco, c0.numero)).find((e) => e.tipo === "gasto")?.dados.modelos, ["claude-opus-5-6"]);
  assert.ok(turn.duracaoMs > 0 && Number.isFinite(turn.quando), JSON.stringify(turn));
  assert.equal(readFileSync(join(pastaDeTrabalho(mine, c0.numero), "spec.md"), "utf8"), SPEC, "the plan came down before the stage");
  assert.deepEqual((await home.status()).claude, { state: "signed", email: "ana@example.com", plan: "max", org: "o1" }, "the account signed in there, and nothing else of it");
  // "Open the app" on the ready PR: the code comes from GitHub to that computer, starts there, and the server only hears how it is.
  git(remote, "update-ref", "refs/pull/1/head", branch);
  writeFileSync(join(pastaDeTrabalho(mine, c0.numero), "app.json"), JSON.stringify({ comando: `node -e 'const { existsSync } = require("node:fs"); require("node:http").createServer((q, r) => r.end("ok")).listen(existsSync("export.mjs") ? {porta} : 1, "127.0.0.1")'` }));
  await home.apps.abrir(end, { tarefa: true, commit: "c1" });
  await ate(() => home.apps.situacao(end, true).estado !== "abrindo", 20_000);
  assert.deepEqual(home.apps.situacao(end, true), { estado: "aberto", acesso: [], prCommit: "c1" }, JSON.stringify(home.apps.erroDe(end, true)));
  assert.equal(home.apps.situacao(end, false).estado, "pronto", "main's version is another one");
  await home.apps.parar(end); assert.equal(home.apps.situacao(end, true).estado, "pronto");
  // Neither the key nor anything of the server reached what runs there, nor is it on that disk.
  const envs = readFileSync(seen, "utf8");
  assert.equal([KEY, "BRAIN_DB_URL", "postgres:", "planted-secret"].some((x) => envs.includes(x)), false);
  // `-e`: the key is random and may start with "-".
  assert.throws(() => execFileSync("grep", ["-rlF", "-e", KEY, "-e", "planted-secret", mine], { encoding: "utf8" }), (e) => e.status === 1);
  child.stdin.write(`${JSON.stringify({ pause: true })}\n`); await gone;
  assert.equal((await home.status()).paused, true);
  assert.match(said, /"what":"ended","pause":true/);
});
