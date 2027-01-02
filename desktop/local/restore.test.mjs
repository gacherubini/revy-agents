// Opening and restoring a backup, end to end: the engine's own backup function makes the file (real tar and encryption), the module opens it
// and puts it in place, in its separate process and with the app's Postgres. All the data is invented, and so is the home folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { NOME_DUMP, ambienteDoLocal, despejarPorUrl, rodadaDoBackup } from "../../ops/operations/backup.mjs";
import { lerVariaveis } from "../../ops/common/env-file.mjs";
import { ondeRodar } from "../../ops/agent/where.mjs";
import { primeiraLivre } from "../../ops/common/ports.mjs";
import { bancoEmbutido } from "./database.mjs";
import { voltaAoLocal } from "./local-logic.mjs";
import { primeiraTela } from "../logic.mjs";
import { BIN, FAKE_TOOLS, KEY, LOGIN, MADE_AT, MOTOR, NO_FAKE, NO_POSTGRES, NO_RESTORE, ROOT, SERVICE_KEY, abrir, app, breakable, clientOf, databases, dumpWith, hash, inside, installHere, killedAt, makeBackup, migrar, newFolder, postgresOf, put, restoredRows, snapshot, stages, tool, without } from "../restore-fixtures.mjs";

test("summary: date of the database inside, size and owner, whatever the file is called and dated", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { base, file } = await makeBackup(), renamed = join(base, "baixado (1).gbb");
  renameSync(file, renamed);
  utimesSync(renamed, new Date("2020-01-01T00:00:00Z"), new Date("2020-01-01T00:00:00Z"));
  const before = snapshot(base), a = app();
  assert.deepEqual(await a.open({ file: renamed }), { ok: true, summary: { madeAt: MADE_AT, bytes: statSync(renamed).size, owner: "Ana Souza", hadFullAccess: false, existing: null } });
  assert.deepEqual(snapshot(base), before, "neither the backup nor the person's folders changed");
});

// The app's first opening writes the typed name only in config/identidade-git.json: pessoas.json has no `nome`.
test("summary: the owner's name as typed at the first opening, of the backup and of the installation here", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const firstOpening = {
    "config/pessoas.json": JSON.stringify({ "helena-prado": { dono: true } }),
    "config/identidade-git.json": JSON.stringify({ padrao: { nome: "Helena Prado", email: "helena@exemplo.invalid" }, repos: {} }),
  };
  const { file } = await makeBackup({ change: (ws) => put(ws, firstOpening) });
  const folder = newFolder();
  put(folder, firstOpening);
  const { summary } = await app({ currentInstall: () => ({ owner: "helena-prado", folder }) }).open({ file });
  assert.equal(summary.owner, "Helena Prado");
  assert.deepEqual(summary.existing, { kind: "install", owner: "Helena Prado", folder });
});

test("summary: a Docker backup with any folder name, full access, and the installation already here", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup({ supervisor: "docker", name: "dados do cliente", change: (ws) => put(ws, { "config/pessoas.json": JSON.stringify({ "ana-souza": { dono: true } }) }) });
  const a = app({ currentInstall: () => ({ owner: "beto-lima", folder: "/casa/Revy" }) });
  const { ok, summary } = await a.open({ file });
  assert.equal(ok, true);
  assert.equal(summary.owner, "Ana Souza", "without a typed name, the one the dashboard makes from the id");
  assert.equal(summary.hadFullAccess, true);
  assert.deepEqual(summary.existing, { kind: "install", owner: "Beto Lima", folder: "/casa/Revy" });
});

// Refused: the code, the same backup file, and nothing left in the app's folder.
async function refused(code, file, { key = KEY, ...options } = {}) {
  const a = app(options), before = existsSync(file) && statSync(file).isFile() && hash(file);
  assert.deepEqual(await a.open({ file, key }), { ok: false, code });
  assert.deepEqual(a.left(), []);
  if (before) assert.equal(hash(file), before);
  return a;
}

test("wrong key or damaged file: one answer for both", { timeout: 60_000 }, async () => {
  const { base, file } = await makeBackup(), bytes = readFileSync(file), spoiled = (name, content) => { writeFileSync(join(base, name), content); return join(base, name); };
  const flipped = Buffer.from(bytes);
  flipped[bytes.length >> 1] ^= 1;
  await refused("wrong-key-or-damaged", file, { key: randomBytes(32).toString("base64") });
  await refused("wrong-key-or-damaged", file, { key: "curta" });
  await refused("wrong-key-or-damaged", file, { key: "" });
  await refused("wrong-key-or-damaged", spoiled("flipped.gbb", flipped));
  await refused("wrong-key-or-damaged", spoiled("half.gbb", bytes.subarray(0, bytes.length >> 1)));
  await refused("wrong-key-or-damaged", spoiled("start.gbb", bytes.subarray(0, 10)));
});

test("a key pasted with spaces and a line break opens", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup();
  assert.equal((await app().open({ file, key: `  ${KEY}\r\n` })).ok, true);
});

test("not a backup: any other file, an empty one, a folder, or an encrypted file of something else", { timeout: 60_000 }, async () => {
  const folder = newFolder();
  put(folder, { "foto.gbb": "GBB2 qualquer coisa que não é um backup, com mais de trinta bytes", "vazio.gbb": "", "GBB1/x": "" });
  for (const name of ["foto.gbb", "vazio.gbb", "GBB1"]) await refused("not-a-backup", join(folder, name));
  const { file } = await makeBackup({ supervisor: "docker", change: (ws) => rmSync(join(ws, "config", "cliente.json")) });
  await refused("not-a-backup", file);
});

test("server without Docker: the backup has only part of the folder", { timeout: 60_000 }, async () => {
  const { file } = await makeBackup({ supervisor: "" });
  await refused("server-without-docker", file);
});

test("incomplete: without the database, the .env or the people, or with one that can't be read", { skip: NO_FAKE, timeout: 120_000 }, async () => {
  const without = (path) => ({ change: (ws) => rmSync(join(ws, path)) });
  const cases = [{ dump: null }, without(".env"), without("config/pessoas.json"), { change: (ws) => put(ws, { "config/pessoas.json": "{" }) }, { dump: (file) => writeFileSync(file, "SET row_security = off;\n") }];
  // A Revy folder whose name a Mac and Windows take for the agents' own: their chats would end up inside it.
  for (const spoiled of [...cases, { name: "Agents" }]) await refused("incomplete", (await makeBackup(spoiled)).file);
});

test("newer version: a migration this app doesn't know", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup({ dump: (f) => writeFileSync(f, dumpWith("001-conversas.sql", "999-do-futuro.sql")) });
  await refused("newer-version", file);
});

test("a failure of this computer is not blamed on the key: a fixed sentence, and nothing left", { skip: process.platform === "win32" && "no read-only folder there", timeout: 60_000 }, async () => {
  const { file } = await makeBackup(), fixed = (e) => { assert.equal(e.message, "Não deu para abrir o backup. Tente de novo."); return true; };
  const noTool = app({ postgres: join(ROOT, "no-postgres-here") });
  await assert.rejects(noTool.open({ file }), fixed);
  const gone = app();
  await assert.rejects(gone.open({ file: join(ROOT, "sumiu.gbb") }), fixed);
  const noFolder = app();
  chmodSync(noFolder.data, 0o555);
  await assert.rejects(noFolder.open({ file }), fixed);
  chmodSync(noFolder.data, 0o755);
  for (const a of [noTool, gone, noFolder]) {
    assert.deepEqual(a.left(), []);
    assert.equal(a.lines.length, 1);
    assert.ok(!a.lines[0].includes(ROOT) && !a.lines[0].includes(KEY), a.lines[0]);
  }
});

test("open and unencrypted: only the person reads it, and discard deletes it, read-only folders too", { skip: NO_FAKE, timeout: 60_000 }, async (t) => {
  const outside = join(newFolder(), "da-pessoa.txt");
  writeFileSync(outside, "x", { mode: 0o400 });
  const { file, workspace, saved } = await makeBackup({ change: (ws) => { put(ws, { "Projects/lib/trancada/a.txt": "a" }); symlinkSync(outside, join(ws, "Projects", "lib", "trancada", "atalho")); chmodSync(join(ws, "Projects", "lib", "trancada"), 0o555); } });
  t.after(() => chmodSync(join(workspace, "Projects", "lib", "trancada"), 0o755));
  const a = app();
  assert.equal((await a.open({ file })).ok, true);
  const [name] = a.left();
  assert.equal(statSync(join(a.data, name)).mode & 0o777, 0o700);
  const opened = Object.values(snapshot(join(a.data, name)));
  assert.ok(saved.every((h) => opened.includes(h)), "the whole workspace is there for the next step");
  await a.discard();
  assert.deepEqual(a.left(), []);
  assert.equal(statSync(outside).mode & 0o777, 0o400, "what a link of the backup points to was not touched");
  await a.discard(); // nothing open
});

test("a new open replaces the one before, finished or not", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const first = await makeBackup(), second = await makeBackup({ change: (ws) => put(ws, { "config/pessoas.json": JSON.stringify({ "caio-reis": { dono: true, nome: "Caio Reis" } }) }) }), a = app();
  await a.open({ file: first.file });
  const [cut, good] = await Promise.all([a.open({ file: first.file }), a.open({ file: second.file })]);
  assert.deepEqual(cut, { ok: false, code: "discarded" });
  assert.equal(good.summary.owner, "Caio Reis");
  assert.equal(a.progress.length, 4, "two notices for each that ran: the one cut before its turn didn't start");
  assert.ok(Object.keys(snapshot(a.data)).some((f) => f.normalize().endsWith("orçamento 🥐.md")));
});

// A tar that stops in the middle: says it started, waits, and only then does its work. The module's process finds it in PATH.
async function withSlowTar(seconds, run) {
  const folder = newFolder(), started = join(folder, "started"), path = process.env.PATH;
  put(folder, { "bin/tar": `#!/bin/sh\necho $$ > '${started}'\nsleep ${seconds}\nPATH='${path}' exec tar "$@"\n` });
  chmodSync(join(folder, "bin", "tar"), 0o755);
  process.env.PATH = `${join(folder, "bin")}:${path}`;
  try { return await run(async () => { await until(() => existsSync(started) && readFileSync(started, "utf8").trim()); return Number(readFileSync(started, "utf8")); }); } finally { process.env.PATH = path; }
}
async function until(check) {
  for (const end = Date.now() + 20_000; !check();) { assert.ok(Date.now() < end, "waited too long"); await new Promise((r) => setTimeout(r, 20)); }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const NO_TREE = process.platform !== "darwin" && "only the app's systems kill the whole tree, and on Windows tar is not looked for in PATH";

test("discard in the middle: stops the processes, tar included, and leaves nothing", { skip: NO_TREE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup(), a = app();
  await withSlowTar(30, async (tarStarted) => {
    const opening = a.open({ file }), tar = await tarStarted();
    await a.discard();
    assert.equal(alive(tar), false);
    assert.deepEqual(a.left(), []);
    assert.deepEqual(await opening, { ok: false, code: "discarded" });
  });
});

test("recover: what an app killed in the middle left is deleted, and its loose process doesn't bring it back", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup(), a = app();
  assert.equal(await a.recover(), "nothing");
  await withSlowTar(1, async (tarStarted) => {
    const script = `import { createRestore } from ${JSON.stringify(new URL("./restore.mjs", import.meta.url).href)};
      createRestore(${JSON.stringify({ data: a.data, resources: { motor: MOTOR, postgres: FAKE_TOOLS } })}).open(${JSON.stringify({ file, key: KEY })}, () => {});`;
    const other = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "ignore" }), tar = await tarStarted();
    const loose = Number(execFileSync("ps", ["-o", "ppid=", "-p", String(tar)], { encoding: "utf8" }));
    other.kill("SIGKILL");
    assert.equal(a.left().length, 1, "there was something to delete");
    assert.equal(await a.recover(), "nothing");
    assert.deepEqual(a.left(), []);
    await until(() => !alive(loose));
    assert.deepEqual(a.left(), []);
  });
});

test("the key and what is in the backup don't appear in the log, the progress, the answers or the process list", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup(), a = app(), seen = [];
  await withSlowTar(0.5, async (tarStarted) => {
    const opening = a.open({ file });
    await tarStarted();
    const list = execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" });
    assert.match(list, /task\.mjs open-backup/);
    seen.push(list, JSON.stringify(await opening));
  });
  seen.push(JSON.stringify(await a.open({ file, key: randomBytes(32).toString("base64") })));
  await assert.rejects(app({ postgres: ROOT }).open({ file }), (e) => { seen.push(e.stack); return true; });
  seen.push(a.lines.join("\n"), JSON.stringify(a.progress), readFileSync(join(a.data, "config.json"), "utf8"));
  assert.ok(a.lines.length && a.progress.length);
  for (const p of a.progress) assert.ok(p.passo === "open" && p.texto && p.fracao <= p.teto, JSON.stringify(p));
  for (const text of seen) for (const secret of [KEY, SERVICE_KEY, LOGIN]) assert.ok(!text.includes(secret));
});

test("on a Mac, the quarantine mark of a downloaded app leaves before its programs run", { skip: process.platform !== "darwin" && "only the Mac has it", timeout: 60_000 }, async () => {
  const { file } = await makeBackup(), contents = join(newFolder(), "Revy.app", "Contents"), postgres = join(contents, "Resources", "postgres", "bin"), exe = join(contents, "MacOS", "node");
  put(postgres, { postgres: "", pg_restore: readFileSync(join(FAKE_TOOLS, "pg_restore"), "utf8") });
  chmodSync(join(postgres, "pg_restore"), 0o755);
  mkdirSync(join(contents, "MacOS"));
  symlinkSync(process.execPath, exe);
  for (const f of ["postgres", "pg_restore"]) execFileSync("xattr", ["-w", "com.apple.quarantine", "0181;00000000;Safari;", join(postgres, f)]);
  assert.equal((await app({ postgres, exe }).open({ file })).ok, true);
  assert.equal(execFileSync("xattr", [join(postgres, "pg_restore")], { encoding: "utf8" }).includes("quarantine"), false);
});

test("real Postgres: backups of the app and of Docker, an older one, a newer one and a broken database", { skip: NO_POSTGRES, timeout: 180_000 }, async (t) => {
  const port = await primeiraLivre(42000 + Math.floor(Math.random() * 6000)), server = bancoEmbutido({ bin: BIN, dados: join(newFolder(), "pg"), porta: port, senha: "senha-de-teste" });
  let db = null;
  t.after(async () => { await db?.fechar(); await server.parar(); });
  await server.criarSeFalta();
  await server.subir();
  const url = `postgres://brain:senha-de-teste@127.0.0.1:${port}/postgres`;
  db = abrir(url);
  await migrar(db);
  process.env.BRAIN_PG_DUMP = tool("pg_dump");
  t.after(() => { delete process.env.BRAIN_PG_DUMP; });
  const dump = (file) => renameSync(join(despejarPorUrl({ url, tmp: newFolder() }), NOME_DUMP), file);
  const open = async (options) => { const { file } = await makeBackup({ dump, ...options }); return app({ postgres: BIN }).open({ file }); };

  const start = Date.now(), docker = await open({ supervisor: "docker", name: "dados", madeAt: null });
  assert.equal(docker.ok, true);
  assert.ok(docker.summary.madeAt >= start - 1000 && docker.summary.madeAt <= Date.now(), "the instant the dump was written, in any time zone");
  assert.equal((await open()).summary.madeAt, MADE_AT);
  assert.deepEqual(await open({ dump: (file) => { dump(file); writeFileSync(file, readFileSync(file).subarray(0, 200)); } }), { ok: false, code: "incomplete" });

  await db.consultar("delete from migracoes where nome > '045'");
  assert.equal((await open()).ok, true, "older");
  await db.consultar("insert into migracoes (nome) values ('999-do-futuro.sql')");
  assert.deepEqual(await open(), { ok: false, code: "newer-version" });
  await db.consultar("drop table migracoes");
  assert.deepEqual(await open(), { ok: false, code: "incomplete" });
});

// ---- restoring ----

const LOCAL_ONLY = ["BRAIN_DB_SENHA", "BRAIN_DB_URL", "BRAIN_DB_PORTA"];

test("restore: the app's backup on an empty computer brings the same files, chats, agents and keys, and the app opens inside it", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), made = await makeBackup({ dump: source.dump, change: (ws) => writeFileSync(join(ws, ".env"), "# minhas chaves\nPAINEL_PORT=8790\nOUTRA='com espaço'\n", { flag: "a" }) });
  const sealed = hash(made.file), a = app({ postgres: BIN }), folder = join(a.home, "Revy");
  assert.equal((await a.open({ file: made.file })).ok, true);
  assert.deepEqual(await a.restore(), { ok: true, workspace: folder, owner: "Ana Souza", keptCopy: null, setAside: [], backupFolder: null });

  const changed = [".env", "config/cliente.json", "estado/backup-result.json"]; // the last one is written when the backup is already done
  assert.deepEqual(without(inside(folder), ...changed), without(inside(made.workspace), ...changed));
  assert.deepEqual(without(lerVariaveis(folder), ...LOCAL_ONLY), lerVariaveis(made.workspace));
  assert.match(readFileSync(join(folder, ".env"), "utf8"), /^# minhas chaves$/m);
  assert.equal(statSync(join(folder, ".env")).mode & 0o777, 0o600);
  assert.deepEqual(clientOf(folder), { ...clientOf(made.workspace), claudeSemTerminal: true, ocultar: ["tela"] });
  assert.deepEqual(inside(join(a.home, ".openclaw-revy")), inside(join(made.home, ".openclaw-revy")));
  assert.equal(statSync(join(a.home, ".openclaw-revy")).mode & 0o777, 0o700);
  assert.equal(readFileSync(join(a.home, ".claude", ".credentials.json"), "utf8"), LOGIN);
  assert.deepEqual(await restoredRows(a, folder), source.rows);

  assert.deepEqual(a.config, { modo: "local", workspace: folder, dono: "ana-souza", endereco: null, conectarVisto: true });
  assert.deepEqual(primeiraTela(a.config, "darwin"), { local: true });
  assert.equal(voltaAoLocal(a.config, existsSync), "religar");
  assert.deepEqual([...new Set(a.progress.map((p) => p.passo))], ["open", "check", "files", "chats", "place"]);
  assert.ok(a.progress.every((p) => p.texto && p.fracao <= p.teto));
  assert.deepEqual(a.left(), ["banco"]);
  assert.deepEqual(stages(a), []);
  assert.equal(hash(made.file), sealed);
  for (const secret of [KEY, SERVICE_KEY, LOGIN]) assert.ok(!(a.lines.join("\n") + JSON.stringify(a.progress) + JSON.stringify(a.config)).includes(secret));

  // The next backup goes to the default folder and opens with the same key.
  const next = await rodadaDoBackup({ raiz: folder, casa: a.home, tmp: newFolder(), ambiente: ambienteDoLocal({ raiz: folder, ambiente: { BRAIN_SUPERVISOR: "desktop" }, casa: a.home }), despejar: () => { const d = newFolder(); source.dump(join(d, NOME_DUMP)); return d; } });
  assert.equal(next.status, "ok", next.causa);
  assert.equal(join(next.arquivo, ".."), join(a.home, "Revy-backups"));
  assert.equal((await app({ postgres: BIN }).open({ file: next.arquivo })).ok, true);
});

// The Docker template sets a profile; a folder the person brought may have none, and then the engine would not start its agents.
test("restore: a backup without a profile gets the app's, never OpenClaw's default", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases();
  const made = await makeBackup({ supervisor: "docker", name: "dados", dump: source.dump, change: (ws) => put(ws, { "config/cliente.json": JSON.stringify({ nome: "Revy" }) }) });
  const a = app({ postgres: BIN }), theirs = join(a.home, ".openclaw");
  put(theirs, { "openclaw.json": "de outro programa" });
  await a.open({ file: made.file });
  const done = await a.restore();
  assert.equal(done.ok, true, a.lines.join("\n"));
  assert.equal(ondeRodar({ env: { BRAIN_WORKSPACE: done.workspace }, motor: MOTOR }).perfil, "revy");
  assert.deepEqual(inside(join(a.home, ".openclaw-revy")), inside(join(made.home, ".openclaw-revy")));
  assert.deepEqual(Object.keys(inside(theirs)), ["openclaw.json"]);
});

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=ana@exemplo.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const DOCKER_ENV = "BRAIN_DB_SENHA=da-outra-maquina\nBRAIN_DB_URL=postgres://brain:da-outra-maquina@banco:5432/brain\nBRAIN_DB_PORTA=5432\nPAINEL_PORT=8787\nPAINEL_DOMINIO=painel.exemplo.com.br\nPAINEL_APPS_DOMINIO=app.exemplo.com.br\nBRAIN_NAVEGADOR=servico\nBACKUP_DESTINO=/backups\n";

test("restore: an older Docker backup, in a folder with another name, keeps nothing of the other machine", { skip: NO_RESTORE, timeout: 120_000 }, async (t) => {
  const { older, app: newest } = await databases(), id = "0a1b2c3d";
  const made = await makeBackup({
    supervisor: "docker", name: "dados do cliente", browser: "servico", dump: older.dump,
    change: (ws, home) => {
      writeFileSync(join(ws, ".env"), DOCKER_ENV, { flag: "a" });
      put(ws, { "config/cliente.json": JSON.stringify({ ...clientOf(ws), local: true, pastaDados: ".local/share/revy", ocultar: ["whatsapp"] }), "Projects/lib/trancada/a.txt": "a" });
      put(home, { ".local/share/revy/navegador-claude-code/Cookies": "do container", ".config/gh/hosts.yml": "github.com: do backup\n" });
      git(ws, "init", "-q"); git(ws, "add", "config"); git(ws, "commit", "-qm", "one"); git(ws, "worktree", "add", "-q", "-b", "tarefa", join(".claude", "worktrees", id));
      chmodSync(join(ws, "Projects", "lib", "trancada"), 0o555);
    },
  });
  const a = app({ postgres: BIN }), folder = join(a.home, "Minha Revy");
  t.after(() => { for (const ws of [made.workspace, folder]) chmodSync(join(ws, "Projects", "lib", "trancada"), 0o755); });
  mkdirSync(folder); put(folder, { ".DS_Store": "do sistema" });
  assert.equal((await a.open({ file: made.file })).summary.hadFullAccess, true);
  const done = await a.restore({ folder });
  assert.deepEqual(done, { ok: true, workspace: folder, owner: "Ana Souza", keptCopy: null, setAside: [], backupFolder: { before: "/backups", now: join(a.home, "Revy-backups") } });

  const env = lerVariaveis(folder);
  assert.deepEqual(Object.keys(env).sort(), ["BACKUP_CHAVE", "BRAIN_DB_PORTA", "BRAIN_DB_SENHA", "BRAIN_DB_URL", "COMPOSIO_API_KEY", "PAINEL_PORT"]);
  assert.equal(env.BACKUP_CHAVE, KEY);
  assert.equal(env.BRAIN_DB_URL, `postgres://brain:${env.BRAIN_DB_SENHA}@127.0.0.1:${env.BRAIN_DB_PORTA}/brain`);
  assert.ok(!/da-outra-maquina|@banco|exemplo\.com|\/backups/.test(readFileSync(join(folder, ".env"), "utf8")));
  const client = clientOf(folder);
  assert.deepEqual([client.terminal, client.claudeSemTerminal, client.ocultar], [false, true, ["tela", "whatsapp"]], "the access is the one of the screen");
  assert.equal(readFileSync(join(a.data, "gh-config", "hosts.yml"), "utf8"), "github.com: do backup\n", "Revy's own GitHub login, where the app looks for it");
  assert.equal(existsSync(join(a.home, ".local")), false, "the container's browser doesn't come");
  assert.equal(existsSync(join(folder, ".DS_Store")), false);
  const copy = join(folder, ".claude", "worktrees", id);
  assert.equal(git(copy, "status", "--porcelain"), "");
  assert.equal(git(copy, "rev-parse", "--show-toplevel"), copy);
  assert.match(git(folder, "worktree", "list"), new RegExp(`worktrees/${id} `));
  assert.ok(!git(folder, "worktree", "list").includes("prunable"));
  const rows = await restoredRows(a, folder);
  assert.deepEqual(Object.keys(rows), Object.keys(newest.rows), "brought up to this version");
  assert.equal(rows.migracoes.length, newest.rows.migracoes.length);
  assert.deepEqual(rows.mensagens.length, older.rows.mensagens.length);
  assert.ok(rows.mensagens.some((r) => r.includes("Olá! Amanhã às 9h? 🚀")));
  assert.deepEqual(stages(a), []);
});

test("restore: full access when chosen, a backup folder that exists here stays, and so do this computer's logins", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), kept = newFolder(), a = app({ postgres: BIN });
  const { file } = await makeBackup({ dump: source.dump, change: (ws, home) => {
    writeFileSync(join(ws, ".env"), `BACKUP_DESTINO=${kept}\n`, { flag: "a" });
    put(home, { ".config/gh/hosts.yml": "do backup", ".claude-contas/empresa/.credentials.json": "da empresa" });
  } });
  put(a.home, { ".claude/.credentials.json": "daqui", ".config/gh/hosts.yml": "daqui" });
  await a.open({ file });
  const done = await a.restore({ fullAccess: true });
  assert.equal(done.ok, true);
  assert.equal(done.backupFolder, null);
  assert.equal(lerVariaveis(done.workspace).BACKUP_DESTINO, kept);
  assert.equal(clientOf(done.workspace).terminal, true);
  assert.deepEqual([[".claude", ".credentials.json"], [".config", "gh", "hosts.yml"], [".claude-contas", "empresa", ".credentials.json"]].map((p) => readFileSync(join(a.home, ...p), "utf8")), ["daqui", "daqui", "da empresa"]);
  assert.equal(existsSync(join(a.data, "gh-config")), false, "the person's own login isn't handed to the app");
});

test("restore: refused before anything changes, and the backup stays open", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup(), roomy = async () => ({ bytes: 1e12, disk: "Macintosh HD" });
  const refused = async (code, { prepare = () => {}, folder, more = {}, ...options } = {}) => {
    const a = app({ freeSpace: roomy, ...options }), target = folder?.(a) ?? join(a.home, "Revy");
    prepare(a);
    await a.open({ file });
    const before = snapshot(a.base);
    for (const replace of code === "needs-yes" ? [undefined, false, "true"] : [undefined, true]) assert.deepEqual(await a.restore({ folder: target, replace }), { ok: false, code, step: "check", ...more, ...(code.startsWith("folder") && { folder: target }) });
    assert.deepEqual(snapshot(a.base), before);
    assert.ok(a.lines.every((l) => !l.includes(KEY)));
  };
  await refused("needs-yes", { currentInstall: () => ({ owner: "beto-lima", folder: "/casa/Revy" }) });
  await refused("needs-yes", { prepare: (a) => put(a.home, { ".openclaw-revy/openclaw.json": "{}" }) });
  await refused("needs-yes", { prepare: (a) => put(a.data, { "banco/pg/PG_VERSION": "16" }) });
  await refused("folder-in-use", { prepare: (a) => put(a.home, { "Revy/foto.jpg": "x" }) });
  await refused("folder-in-use", { prepare: (a) => put(a.home, { "Revy": "a file" }) });
  await refused("folder-of-another-install", { prepare: (a) => put(a.home, { "Revy/config/cliente.json": "{}" }) });
  const small = (...bytes) => { let n = 0; return async () => ({ bytes: bytes[Math.min(n++, bytes.length - 1)], disk: "HD" }); };
  const a = app({ freeSpace: small(1e12, 5e6) });
  await a.open({ file });
  const { missing, ...short } = await a.restore();
  assert.deepEqual(short, { ok: false, code: "no-space", step: "check", disk: "HD" });
  assert.ok(missing > 190e6 && missing < 230e6, `the files, the state and a new database: ${missing}`);
  const before = app({ freeSpace: small(1000) });
  assert.deepEqual(await before.open({ file }), { ok: false, code: "no-space", missing: 2 * statSync(file).size - 1000, disk: "HD" });
  assert.deepEqual(before.left(), []);
  await assert.rejects(before.restore(), /Não deu para abrir o backup/, "nothing is open");
});


test("restore: a failure at any step leaves nothing half done, and trying again works without opening the file again", { skip: NO_RESTORE, timeout: 180_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), tools = breakable();
  let onProgress = () => {}, save = null;
  const a = app({ postgres: tools.folder, onProgress: (p) => onProgress(p), saveInstall: (change) => { if (save) save(); Object.assign(a.config, change); } }), folder = join(a.home, "Revy");
  mkdirSync(folder);
  put(a.home, { ".claude/.credentials.json": "daqui" });
  await a.open({ file });
  const before = snapshot(a.base), fails = async (expected, request) => {
    const { missing, ...answer } = await a.restore(request);
    assert.deepEqual(answer, { ok: false, ...expected });
    assert.deepEqual(snapshot(a.base), before);
    assert.deepEqual(stages(a), ["restore-open"]);
    assert.deepEqual([readdirSync(folder), postgresOf(a.base), a.config], [[], [], {}]);
    return missing;
  };
  tools.say("pg_restore: error: could not write to file: No space left on device");
  assert.ok(await fails({ code: "no-space", step: "chats", disk: await diskHere() }) >= 200 * 1024 * 1024);
  tools.say("CONTEXT: COPY mensagens, line 1: a conversa secreta");
  await fails({ code: "database-failed", step: "chats" });
  assert.ok(!a.lines.join().includes("secreta"));
  tools.say(null);
  save = () => { throw new Error("config.json"); };
  await fails({ code: "place-failed", step: "place", folder });
  save = null;
  const closed = join(a.home, "fechada");
  mkdirSync(closed, { mode: 0o555 });
  await fails({ code: "place-failed", step: "check", folder: join(closed, "Revy") }, { folder: join(closed, "Revy") });
  chmodSync(closed, 0o755);
  // The person puts something in the folder while the app works.
  onProgress = (p) => { if (p.passo === "place") put(folder, { "foto.jpg": "da pessoa" }); };
  assert.deepEqual(await a.restore(), { ok: false, code: "folder-in-use", step: "place", folder });
  assert.equal(readFileSync(join(folder, "foto.jpg"), "utf8"), "da pessoa");
  rmSync(join(folder, "foto.jpg"));
  onProgress = () => {};
  assert.deepEqual(snapshot(a.base), before);

  assert.equal((await a.restore()).ok, true, a.lines.join("\n"));
  assert.deepEqual(await restoredRows(a, folder), source.rows);
  assert.deepEqual(stages(a), []);
});
// The name of the disk of the tests' folder, as the answer has it: on a Mac, the one its Finder shows.
const diskHere = async () => (process.platform === "darwin" ? execFileSync("diskutil", ["info", "-plist", "/"], { encoding: "utf8" }).match(/<key>VolumeName<\/key>\s*<string>(.*)<\/string>/)[1] : "/");

test("recover: an app killed in the middle of a restore goes back to an empty computer, or is already restored", { skip: NO_RESTORE, timeout: 180_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump });
  for (const at of ["files", "chats+", "place", "placed", "saved"]) {
    const a = app({ postgres: BIN }), folder = join(a.home, "Revy"), before = snapshot(a.base);
    await killedAt(a, at, { file, folder });
    assert.ok(stages(a).length > 1, `${at}: there was something to clean`);
    assert.equal(await a.recover(), ["placed", "saved"].includes(at) ? "finished" : "undone", at);
    assert.deepEqual(stages(a), [], at);
    assert.deepEqual(postgresOf(a.base), [], at);
    if (["placed", "saved"].includes(at)) assert.deepEqual([a.config.workspace, await restoredRows(a, folder)], [folder, source.rows]);
    else assert.deepEqual(snapshot(a.base), before, at);
    assert.equal(await a.recover(), "nothing", at);
  }
});

test("a real disk that fills up: opening, copying what is here, preparing the files and preparing the chats say so, and leave nothing", { skip: NO_RESTORE || (process.platform !== "darwin" && "only the Mac makes a small disk without asking"), timeout: 120_000 }, async (t) => {
  const { app: source } = await databases(), small = await makeBackup({ dump: source.dump });
  const big = await makeBackup({ dump: source.dump, change: (ws) => writeFileSync(join(ws, "Projects", "video.bin"), randomBytes(22 * 1024 * 1024)) });
  const folder = newFolder(), disk = join(folder, "disk");
  execFileSync("hdiutil", ["create", "-quiet", "-size", "40m", "-fs", "HFS+", "-volname", "Pequeno", join(folder, "small.dmg")]);
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-mountpoint", disk, join(folder, "small.dmg")]);
  t.after(() => execFileSync("hdiutil", ["detach", "-quiet", "-force", disk]));
  // The app believes there is room: what is tried here is the disk filling up in the middle.
  const onDisk = (options) => app({ postgres: BIN, freeSpace: async () => ({ bytes: 1e12, disk: "Pequeno" }), ...options });
  const opening = onDisk({ data: join(disk, "a") });
  const { missing, ...answer } = await opening.open({ file: big.file });
  assert.deepEqual(answer, { ok: false, code: "no-space", disk: "Pequeno" });
  assert.ok(missing > 0);
  assert.deepEqual(opening.left(), []);

  writeFileSync(join(disk, "outras-coisas.bin"), randomBytes(20 * 1024 * 1024));
  for (const [step, options, file] of [["files", { home: join(disk, "b") }, big.file], ["chats", { data: join(disk, "c") }, small.file]]) {
    const a = onDisk(options);
    assert.equal((await a.open({ file })).ok, true, step);
    const before = [snapshot(a.home), snapshot(a.data)], { missing, ...answer } = await a.restore();
    assert.deepEqual(answer, { ok: false, code: "no-space", step, disk: "Pequeno" });
    assert.ok(missing > 0);
    assert.deepEqual([snapshot(a.home), snapshot(a.data)], before);
    await a.discard();
  }
  const a = onDisk({ home: join(disk, "d") }), { folder: here, rows } = await installHere(a);
  writeFileSync(join(here, "Projects", "video.bin"), randomBytes(10 * 1024 * 1024));
  await a.open({ file: small.file });
  const before = [snapshot(here), inside(join(a.home, ".openclaw-revy"))], { missing: more, ...full } = await a.restore({ replace: true });
  assert.deepEqual(full, { ok: false, code: "no-space", step: "keep", disk: "Pequeno" });
  assert.ok(more > 0);
  assert.deepEqual([snapshot(here), inside(join(a.home, ".openclaw-revy"))], before);
  assert.deepEqual([stages(a), readdirSync(join(a.home, "Revy-backups"))], [["restore-open"], ["LEIA-ME.txt"]]);
  assert.deepEqual(await restoredRows(a, here), rows);
});

test("home and the app's data on the same full disk: with no byte left, what was being built is still deleted", { skip: NO_RESTORE || (process.platform !== "darwin" && "only the Mac makes a small disk without asking"), timeout: 120_000 }, async (t) => {
  const { app: source } = await databases(), many = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`Projects/many/${i}.txt`, randomBytes(4000)]));
  const made = await makeBackup({ dump: source.dump, change: (ws) => put(ws, many) }), folder = newFolder(), disk = join(folder, "disk");
  execFileSync("hdiutil", ["create", "-quiet", "-size", "60m", "-fs", "HFS+", "-volname", "Cheio", join(folder, "full.dmg")]);
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-mountpoint", disk, join(folder, "full.dmg")]);
  t.after(() => execFileSync("hdiutil", ["detach", "-quiet", "-force", disk]));
  const a = app({ postgres: BIN, data: join(disk, "data"), home: join(disk, "home"), freeSpace: async () => ({ bytes: 1e12, disk: "Cheio" }) });
  assert.equal((await a.open({ file: made.file })).ok, true);
  const { bavail, bsize } = statfsSync(disk);
  writeFileSync(join(disk, "outras-coisas.bin"), randomBytes(bavail * bsize - 6e6));
  const { missing, ...answer } = await a.restore();
  assert.deepEqual(answer, { ok: false, code: "no-space", step: "files", disk: "Cheio" }, a.lines.join("\n"));
  assert.ok(missing > 0);
  assert.deepEqual([stages(a), readdirSync(a.home), a.pending()], [["restore-open"], [], false]);
});

test("a pipe a program left in a project doesn't stop the restore", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), made = await makeBackup({ dump: source.dump, change: (ws) => execFileSync("mkfifo", [join(ws, "Projects", "padaria", "cano")]) }), a = app({ postgres: BIN });
  assert.equal((await a.open({ file: made.file })).ok, true);
  const done = await a.restore();
  assert.equal(done.ok, true, a.lines.join("\n"));
  assert.deepEqual(readdirSync(join(done.workspace, "Projects", "padaria")).map((n) => n.normalize()), ["orçamento 🥐.md"]);
});

// The app's own Node is Electron, whose `fs` takes a .asar file for a folder. REVY_TEST_ELECTRON: an Electron that is not in node_modules.
const ELECTRON = process.env.REVY_TEST_ELECTRON ?? (() => { try { return createRequire(import.meta.url)("electron"); } catch { return null; } })();
test("in the app's Electron, a project with a .asar file is opened, given up, restored and replaced like any other", { skip: NO_RESTORE || (!ELECTRON && "without Electron here"), timeout: 180_000 }, async () => {
  const withOne = (ws) => put(ws, { "Projects/app/dist/app.asar": "only the name matters" }), { app: source } = await databases();
  const { file } = await makeBackup({ dump: source.dump, change: withOne }), a = app({ postgres: BIN }), { folder } = await installHere(a);
  withOne(folder);
  const request = { file, key: KEY, folder, options: { data: a.data, home: a.home, resources: { motor: MOTOR, postgres: BIN } } };
  const script = `import { createRestore } from ${JSON.stringify(new URL("./restore.mjs", import.meta.url).href)};
    import { existsSync } from "node:fs";
    const { file, key, folder, options } = JSON.parse(process.env.REQUEST), r = createRestore({ ...options, currentInstall: () => ({ owner: "beto-lima", folder }), saveInstall() {}, log: console.error });
    await r.open({ file, key });
    await r.discard();
    const gone = !existsSync(options.data + "/restore-open");
    await r.open({ file, key });
    const { ok, setAside } = await r.restore({ replace: true });
    console.log(JSON.stringify({ electron: Boolean(process.versions.electron), gone, ok, setAside }));`;
  const said = execFileSync(ELECTRON, ["--input-type=module", "-e", script], { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", REQUEST: JSON.stringify(request) } });
  assert.deepEqual(JSON.parse(said.trim().split("\n").pop()), { electron: true, gone: true, ok: true, setAside: [] });
  assert.equal(readFileSync(join(folder, "Projects", "app", "dist", "app.asar"), "utf8"), "only the name matters");
  assert.deepEqual([stages(a), readdirSync(join(folder, ".."))], [[], ["Revy"]]);
});
