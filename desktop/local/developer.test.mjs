import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { GH, ambienteDoGh, baixarGh, codigoDoGh, entrarNoGithub, estadoDoGithub, ghDaPasta, gitAsksGh, githubHere, navegadorPronto } from "./developer.mjs";
import { criarModoLocal } from "./local-mode.mjs";
import { pastasDeDados } from "./paths.mjs";

test("gh code: the two lines it uses", () => {
  assert.equal(codigoDoGh("\n! One-time code (5BC6-5C40) copied to clipboard\nOpen this URL"), "5BC6-5C40");
  assert.equal(codigoDoGh("! First copy your one-time code: AB12-CD34\n"), "AB12-CD34");
  assert.equal(codigoDoGh("nada aqui"), null);
});

test("gh environment: never opens browser by itself, carries no outside token", () => {
  const e = ambienteDoGh({ PATH: "x", GH_TOKEN: "t", GITHUB_TOKEN: "t" }, "win32");
  assert.equal(e.GH_TOKEN, undefined);
  assert.equal(e.GITHUB_TOKEN, undefined);
  assert.equal(e.GH_BROWSER, "cmd /c rem");
});

test("downloading gh: checks sha256; wrong zip leaves nothing; right one stays with version mark", async () => {
  const base = mkdtempSync(join(tmpdir(), "gh-"));
  const pasta = join(base, "gh");
  const ruim = async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode("outro").buffer });
  await assert.rejects(baixarGh({ pasta, buscar: ruim }), /sha256/);
  assert.equal(existsSync(pasta), false);
  const conteudo = new TextEncoder().encode("zip");
  const fonte = { versao: "9.9.9", url: "https://x/gh.zip", sha256: createHash("sha256").update(conteudo).digest("hex") };
  const extrair = (_zip, destino) => { mkdirSync(join(destino, "bin"), { recursive: true }); writeFileSync(ghDaPasta(destino), ""); return { status: 0 }; };
  assert.deepEqual(await baixarGh({ pasta, fonte, buscar: async () => ({ ok: true, arrayBuffer: async () => conteudo.buffer }), extrair }), { baixou: true });
  assert.ok(existsSync(join(pasta, "versao-9.9.9")));
  assert.equal(existsSync(`${pasta}.baixando`), false);
  rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
  mkdirSync(join(pasta, "bin"), { recursive: true });
  writeFileSync(ghDaPasta(pasta), "");
  writeFileSync(join(pasta, `versao-${GH.versao}`), "");
  assert.deepEqual(await baixarGh({ pasta, buscar: () => { throw new Error("não devia baixar"); } }), { baixou: false });
  rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
});

test("GitHub state: without gh, off; with gh, reads auth status", () => {
  assert.deepEqual(estadoDoGithub({ gh: "C:\\nao\\existe\\gh.exe", env: {} }), { gh: false, logado: false, conta: null });
  const base = mkdtempSync(join(tmpdir(), "gh-"));
  const gh = join(base, "gh.exe"); writeFileSync(gh, "");
  const logado = () => ({ status: 0, stdout: "github.com\n  ✓ Logged in to github.com account ana-souza (keyring)\n", stderr: "" });
  assert.deepEqual(estadoDoGithub({ gh, env: {}, rodar: logado }), { gh: true, logado: true, conta: "ana-souza" });
  assert.deepEqual(estadoDoGithub({ gh, env: {}, rodar: () => ({ status: 1, stdout: "", stderr: "not logged" }) }), { gh: true, logado: false, conta: null });
  rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
});

test("GitHub sign in: warns code once, links git to gh at end, fails with last line", async () => {
  const processo = () => { const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter(); p.kill = () => p.emit("exit", 1); return p; };
  let p = processo(); const codigos = [], chamadas = [];
  const login = entrarNoGithub({ gh: "gh.exe", env: { GH_TOKEN: "x" }, aoCodigo: (c) => codigos.push(c), gerar: (cmd, args, o) => { chamadas.push([args, o.env]); return p; }, rodar: (cmd, args) => { chamadas.push([args]); return { status: 0 }; } });
  p.stderr.emit("data", "! One-time code (5BC6-");
  p.stderr.emit("data", "5C40) copied\n");
  p.stdout.emit("data", "! One-time code (5BC6-5C40) de novo\n");
  p.emit("exit", 0);
  assert.deepEqual(await login.fim, { ok: true });
  assert.deepEqual(codigos, ["5BC6-5C40"]);
  assert.deepEqual(chamadas[0][0].slice(0, 2), ["auth", "login"]);
  assert.equal(chamadas[0][1].GH_TOKEN, undefined);
  assert.deepEqual(chamadas[1][0], ["auth", "setup-git", "--hostname", "github.com"]);
  p = processo();
  const outro = entrarNoGithub({ gh: "gh.exe", env: {}, gerar: () => p });
  p.stderr.emit("data", "linha 1\nerror: expirou\n");
  outro.cancelar();
  await assert.rejects(outro.fim, /expirou/);
});

test("browser ready: the versions the engine asks for, whole; an old or half downloaded one is not", (t) => {
  const base = mkdtempSync(join(tmpdir(), "nav-")), folder = join(base, "browsers"), core = join(base, "node_modules", "playwright-core");
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const put = (name) => { mkdirSync(join(folder, name), { recursive: true }); writeFileSync(join(folder, name, "INSTALLATION_COMPLETE"), ""); };
  assert.equal(navegadorPronto(folder, base), false);
  put("chromium-1"); assert.equal(navegadorPronto(folder, base), true, "without the engine's list, any whole one");
  mkdirSync(core, { recursive: true }); writeFileSync(join(core, "browsers.json"), JSON.stringify({ browsers: [{ name: "chromium", revision: "2" }, { name: "chromium-headless-shell", revision: "2" }, { name: "firefox", revision: "9" }] }));
  assert.equal(navegadorPronto(folder, base), false, "the one of before the update");
  put("chromium-2"); mkdirSync(join(folder, "chromium_headless_shell-2")); assert.equal(navegadorPronto(folder, base), false, "half downloaded");
  put("chromium_headless_shell-2"); assert.equal(navegadorPronto(folder, base), true);
});

// A computer where the person already signed in with their own gh. `gh` here is only a file: the state is asked with a fake `run`.
function computer(t, { hosts = "github.com:\n    user: ana-souza\n" } = {}) {
  const home = mkdtempSync(join(tmpdir(), "home-")), bin = join(home, "programs"), config = join(home, ".config", "gh"), gh = join(bin, process.platform === "win32" ? "gh.exe" : "gh");
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  mkdirSync(bin); mkdirSync(config, { recursive: true }); writeFileSync(gh, "", { mode: 0o755 });
  if (hosts !== null) writeFileSync(join(config, "hosts.yml"), hosts);
  return { home, bin, config, gh, env: { PATH: ["/nowhere", bin].join(delimiter) } };
}

test("GitHub of this computer: their sign-in and their gh; signed out, another host or no gh is none", (t) => {
  const c = computer(t);
  assert.deepEqual(githubHere(c), { gh: c.gh, config: c.config });
  assert.equal(githubHere({ ...c, env: { PATH: "/nowhere" } }), null);
  const elsewhere = join(c.home, "other"); mkdirSync(elsewhere);
  assert.equal(githubHere({ ...c, env: { ...c.env, GH_CONFIG_DIR: elsewhere } }), null, "gh itself looks only there");
  for (const hosts of [null, "{}\n", "git.acme.com:\n    user: ana\n"]) assert.equal(githubHere(computer(t, { hosts })), null, String(hosts));
});

test("git learns to ask gh only when it does not know how to reach GitHub", () => {
  const asked = [], run = (helper, status = 0) => (cmd, args) => { asked.push([cmd, args[0]]); return cmd === "git" ? { status: 0, stdout: helper } : { status, stdout: "", stderr: "no" }; };
  assert.equal(gitAsksGh({ gh: "gh", git: "git", env: {}, run: run("osxkeychain\n") }), false);
  assert.deepEqual(asked, [["git", "config"]]);
  assert.equal(gitAsksGh({ gh: "gh", git: "git", env: {}, run: run("") }), true);
  assert.deepEqual(asked.at(-1), ["gh", "auth"]);
  assert.throws(() => gitAsksGh({ gh: "gh", git: "git", env: {}, run: run("", 1) }), /not connected/);
});

test("the Developer of a server uses the GitHub sign-in of the computer, until there is one made in the app; a local Revy never does", { skip: process.platform !== "darwin" && "a fake gh that runs, found the way the app does on a Mac" }, (t) => {
  const c = computer(t), data = join(c.home, "data"), folders = pastasDeDados(data), before = process.env.PATH;
  // Tests started by the app itself (its Developer agent) inherit the app's own gh folder, which would win over the invented home.
  for (const name of ["GH_CONFIG_DIR", "XDG_CONFIG_HOME"]) {
    const value = process.env[name];
    delete process.env[name];
    t.after(() => { if (value !== undefined) process.env[name] = value; });
  }
  // Says who is signed in from the folder it was told to look at.
  writeFileSync(c.gh, '#!/bin/sh\nif [ -f "$GH_CONFIG_DIR/hosts.yml" ]; then echo "Logged in to github.com account $(sed -n "s/.*user: //p" "$GH_CONFIG_DIR/hosts.yml")"; else exit 1; fi\n', { mode: 0o755 });
  process.env.PATH = `${c.bin}${delimiter}${before}`; t.after(() => { process.env.PATH = before; });
  const resources = { motor: data, mingit: data, npm: join(data, "npm", "bin", "npm-cli.js"), postgres: data };
  const account = (useGithubHere) => criarModoLocal({ dados: data, casa: c.home, recursos: resources, useGithubHere }).estadoDoDesenvolvedor().github;
  mkdirSync(data);
  assert.deepEqual(account(true), { gh: true, logado: true, conta: "ana-souza" });
  assert.equal(account(false).logado, false);
  mkdirSync(folders.ghConfig, { recursive: true }); writeFileSync(join(folders.ghConfig, "hosts.yml"), "github.com:\n    user: ana-app\n");
  mkdirSync(dirname(ghDaPasta(folders.gh)), { recursive: true }); writeFileSync(ghDaPasta(folders.gh), '#!/bin/sh\necho "Logged in to github.com account ana-app"\n', { mode: 0o755 });
  assert.equal(account(true).conta, "ana-app");
});
