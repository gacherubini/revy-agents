// Opening a backup, end to end: the engine's own backup function makes the file (real tar and encryption), the module opens it in its
// separate process. All the data is invented.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOME_DUMP, despejarPorUrl, rodadaDoBackup } from "../../ops/operations/backup.mjs";
import { abrir, migrar } from "../../ops/common/database.mjs";
import { primeiraLivre } from "../../ops/common/ports.mjs";
import { bancoEmbutido, pastaDosBinarios } from "./database.mjs";
import { createRestore } from "./restore.mjs";

const MOTOR = join(import.meta.dirname, "..", "..");
const KEY = randomBytes(32).toString("base64"), SERVICE_KEY = "sk-falsa-da-integracao", LOGIN = "login-falso-do-claude";
const MADE_AT = Date.parse("2026-12-28T05:31:00Z");

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "restore-")));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const newFolder = () => mkdtempSync(join(ROOT, "t-"));
const put = (folder, files) => { for (const [path, text] of Object.entries(files)) { const file = join(folder, path); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); } };

// Every file of a folder with its hash: what "nothing changed" means.
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const snapshot = (folder) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name)).sort().map((f) => [f, hash(f)]));

// A pg_restore that prints the file as it is: the fake dump already is the text the real one would print.
const FAKE_TOOLS = join(ROOT, "fake-postgres");
put(FAKE_TOOLS, { pg_restore: '#!/bin/sh\nfor last; do :; done\nexec cat "$last"\n' });
chmodSync(join(FAKE_TOOLS, "pg_restore"), 0o755);
const NO_FAKE = process.platform === "win32" && "the fake pg_restore is a shell script; the tests with the real one run here";
const dumpWith = (...names) => `SET row_security = off;\n\nCOPY public.migracoes (nome, aplicada) FROM stdin;\n${names.map((n) => `${n}\t2026-12-01 10:00:00+00\n`).join("")}\\.\n\n`;

// An installation with one owner, two agents, conversations, a project, a service key and a login; and its backup, made by the real function.
// `supervisor`: "desktop" or "docker". `change(workspace)` spoils it before the backup. `dump()` writes the database's dump in a folder.
async function makeBackup({ supervisor = "desktop", name = "Revy", dump = (file) => writeFileSync(file, dumpWith("001-conversas.sql")), madeAt = MADE_AT, change = () => {} } = {}) {
  const base = newFolder(), home = join(base, "home"), workspace = join(base, "place", name), target = join(base, "backups"), tmp = join(base, "tmp");
  for (const p of [target, tmp]) mkdirSync(p);
  put(join(home, ".openclaw-revy"), { "openclaw.json": "{}", "agents/ana-souza/sessions/1.jsonl": "Olá, amanhã às 9h? 🚀\n" });
  put(join(home, ".claude"), { ".credentials.json": LOGIN });
  put(workspace, {
    ".env": `BACKUP_CHAVE=${KEY}\nCOMPOSIO_API_KEY=${SERVICE_KEY}\n`,
    "config/cliente.json": JSON.stringify({ nome: "Revy", local: supervisor === "desktop", perfil: "revy", terminal: supervisor === "docker" }),
    "config/pessoas.json": JSON.stringify({ "ana-souza": { dono: true, nome: "Ana Souza" }, "beto-lima": {} }),
    "config/agentes.json": JSON.stringify({ financeiro: { nome: "Financeiro" }, suporte: { nome: "Suporte" } }),
    "estado/crons.log": "ok\n",
    "Projects/padaria/orçamento 🥐.md": "# Orçamento\n",
  });
  change(workspace);
  const saved = Object.values(snapshot(workspace)), r = await rodadaDoBackup({
    raiz: workspace, casa: home, tmp,
    ambiente: { BRAIN_SUPERVISOR: supervisor, BRAIN_PERFIL: "revy", BACKUP_DESTINO: target, BACKUP_CHAVE: KEY },
    despejar: dump && (() => {
      const folder = mkdtempSync(join(tmp, "dump-"));
      dump(join(folder, NOME_DUMP));
      if (madeAt) utimesSync(join(folder, NOME_DUMP), new Date(madeAt), new Date(madeAt));
      return folder;
    }),
  });
  assert.equal(r.status, "ok", r.causa);
  return { base, file: r.arquivo, workspace, saved };
}

function app({ postgres = FAKE_TOOLS, exe, currentInstall = () => null } = {}) {
  const data = newFolder(), lines = [], progress = [];
  put(data, { "config.json": "{}" });
  const restore = createRestore({ data, exe, resources: { motor: MOTOR, postgres }, currentInstall, log: (l) => lines.push(l) });
  return { ...restore, data, lines, progress, open: (request) => restore.open({ key: KEY, ...request }, (p) => progress.push(p)), left: () => readdirSync(data).filter((n) => n !== "config.json") };
}

test("summary: date of the database inside, size and owner, whatever the file is called and dated", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { base, file } = await makeBackup(), renamed = join(base, "baixado (1).gbb");
  renameSync(file, renamed);
  utimesSync(renamed, new Date("2020-01-01T00:00:00Z"), new Date("2020-01-01T00:00:00Z"));
  const before = snapshot(base), a = app();
  assert.deepEqual(await a.open({ file: renamed }), { ok: true, summary: { madeAt: MADE_AT, bytes: statSync(renamed).size, owner: "Ana Souza", hadFullAccess: false, existing: null } });
  assert.deepEqual(snapshot(base), before, "neither the backup nor the person's folders changed");
});

test("summary: a Docker backup with any folder name, full access, and the installation already here", { skip: NO_FAKE, timeout: 60_000 }, async () => {
  const { file } = await makeBackup({ supervisor: "docker", name: "dados do cliente", change: (ws) => put(ws, { "config/pessoas.json": JSON.stringify({ "ana-souza": { dono: true } }) }) });
  const a = app({ currentInstall: () => ({ owner: "Beto Lima", folder: "/casa/Revy" }) });
  const { ok, summary } = await a.open({ file });
  assert.equal(ok, true);
  assert.equal(summary.owner, "ana-souza", "an owner without a display name is known by the id");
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
  for (const spoiled of cases) await refused("incomplete", (await makeBackup(spoiled)).file);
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

const BIN = pastaDosBinarios(), tool = (name) => join(BIN, process.platform === "win32" ? `${name}.exe` : name);
const NO_POSTGRES = !existsSync(tool("pg_ctl")) ? "only on Windows and on the Mac, with the app's Postgres" : !existsSync(tool("pg_restore")) || !existsSync(tool("pg_dump")) ? "this Postgres came without pg_dump and pg_restore" : !existsSync(join(MOTOR, "node_modules", "pg")) && "the engine has no dependencies here";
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
