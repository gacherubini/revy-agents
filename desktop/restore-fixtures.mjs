// What the tests of a restore share (local/restore*.test.mjs): invented backups, a computer for each test and the app's Postgres. It is beside
// local/, and not in it, so that it stays out of the installer.
import { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { NOME_DUMP, SEARCH_TABLES, despejarPorUrl, rodadaDoBackup } from "../ops/operations/backup.mjs";
import { lerVariaveis } from "../ops/common/env-file.mjs";
import { primeiraLivre } from "../ops/common/ports.mjs";
import { bancoEmbutido, pastaDosBinarios } from "./local/database.mjs";
import { createRestore } from "./local/restore.mjs";

// On a GitHub Mac only the engine built in recursos/ has dependencies (as in local/database.test.mjs): there the app's jobs run these tests.
const REPO = join(import.meta.dirname, ".."), BUILT = join(import.meta.dirname, "recursos", "motor");
export const MOTOR = !existsSync(join(REPO, "node_modules", "pg")) && existsSync(BUILT) ? BUILT : REPO;
export const { abrir, migrar } = await import(pathToFileURL(join(MOTOR, "ops", "common", "database.mjs")).href);
export const KEY = randomBytes(32).toString("base64"), SERVICE_KEY = "sk-falsa-da-integracao", LOGIN = "login-falso-do-claude";
export const MADE_AT = Date.parse("2026-12-28T05:31:00Z");

export const ROOT = realpathSync(mkdtempSync(join(tmpdir(), "restore-")));
after(() => rmSync(ROOT, { recursive: true, force: true }));
export const newFolder = () => mkdtempSync(join(ROOT, "t-"));
export const put = (folder, files) => { for (const [path, text] of Object.entries(files)) { const file = join(folder, path); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); } };

// Every file of a folder with its hash: what "nothing changed" means.
export const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
export const snapshot = (folder) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name)).sort().map((f) => [f, hash(f)]));

// A pg_restore that prints the file as it is: the fake dump already is the text the real one would print.
export const FAKE_TOOLS = join(ROOT, "fake-postgres");
put(FAKE_TOOLS, { pg_restore: '#!/bin/sh\nfor last; do :; done\nexec cat "$last"\n' });
chmodSync(join(FAKE_TOOLS, "pg_restore"), 0o755);
export const NO_FAKE = process.platform === "win32" && "the fake pg_restore is a shell script; the tests with the real one run here";
export const dumpWith = (...names) => `SET row_security = off;\n\nCOPY public.migracoes (nome, aplicada) FROM stdin;\n${names.map((n) => `${n}\t2026-12-01 10:00:00+00\n`).join("")}\\.\n\n`;

// An installation with one owner, two agents, conversations, a project, a service key and a login; and its backup, made by the real function.
// `supervisor`: "desktop" or "docker". `change(workspace)` spoils it before the backup. `dump()` writes the database's dump in a folder.
export async function makeBackup({ supervisor = "desktop", name = "Revy", dump = (file) => writeFileSync(file, dumpWith("001-conversas.sql")), madeAt = MADE_AT, change = () => {}, browser = "" } = {}) {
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
  change(workspace, home);
  const saved = Object.values(snapshot(workspace)), r = await rodadaDoBackup({
    raiz: workspace, casa: home, tmp,
    ambiente: { BRAIN_SUPERVISOR: supervisor, BRAIN_PERFIL: "revy", BACKUP_DESTINO: target, BACKUP_CHAVE: KEY, BRAIN_NAVEGADOR: browser },
    despejar: dump && (() => {
      const folder = mkdtempSync(join(tmp, "dump-"));
      dump(join(folder, NOME_DUMP));
      if (madeAt) utimesSync(join(folder, NOME_DUMP), new Date(madeAt), new Date(madeAt));
      return folder;
    }),
  });
  assert.equal(r.status, "ok", r.causa);
  return { base, home, file: r.arquivo, workspace, saved };
}

// An app on a computer: its data folder, a home and the configuration it saves. `config`: what `saveInstall` wrote.
export function app({ postgres = FAKE_TOOLS, exe, freeSpace, onProgress = () => {}, data, home, base = newFolder(), config = {}, currentInstall = () => (config.workspace ? { owner: config.dono, folder: config.workspace } : null), saveInstall = (change) => Object.assign(config, change) } = {}) {
  const lines = [], progress = [];
  data ??= join(base, "data");
  home ??= join(base, "home");
  put(data, { "config.json": "{}" });
  mkdirSync(home, { recursive: true });
  const restore = createRestore({ data, home, exe, resources: { motor: MOTOR, postgres }, currentInstall, saveInstall, freeSpace, log: (l) => lines.push(l) });
  return { ...restore, base, data, home, config, lines, progress, restore: (request = {}) => restore.restore({ folder: join(home, "Revy"), ...request }, (p) => { progress.push(p); onProgress(p); }), open: (request) => restore.open({ key: KEY, ...request }, (p) => progress.push(p)), left: () => readdirSync(data).filter((n) => n !== "config.json") };
}

export const BIN = pastaDosBinarios(), tool = (name) => join(BIN, process.platform === "win32" ? `${name}.exe` : name);
export const NO_POSTGRES = !existsSync(tool("pg_ctl")) ? "only on Windows and on the Mac, with the app's Postgres" : !existsSync(tool("pg_restore")) || !existsSync(tool("pg_dump")) ? "this Postgres came without pg_dump and pg_restore" : !existsSync(join(MOTOR, "node_modules", "pg")) && "the engine has no dependencies here";

// A database with invented chats, dumped once: as the app makes it, and as an older Docker one (its `public` schema made by hand).
let invented;
export const databases = () => (invented ??= (async () => {
  const folder = newFolder(), port = await primeiraLivre(42000 + Math.floor(Math.random() * 6000)), server = bancoEmbutido({ bin: BIN, dados: join(folder, "pg"), porta: port, senha: "senha-de-teste" });
  await server.criarSeFalta();
  await server.subir();
  process.env.BRAIN_PG_DUMP = tool("pg_dump");
  try {
    const url = `postgres://brain:senha-de-teste@127.0.0.1:${port}/postgres`, db = abrir(url), made = {};
    try {
      for (const kind of ["app", "older"]) {
        if (kind === "older") await db.consultar("drop schema public cascade; create schema public");
        await migrar(db, kind === "older" ? olderMigrations(folder) : undefined);
        await db.consultar("insert into conversas (id, pessoa, titulo) values ('00000000-0000-4000-8000-000000000001', 'ana-souza', 'Orçamento da padaria 🥐')");
        await db.consultar("insert into mensagens (conversa, ordem, papel, texto) values ('00000000-0000-4000-8000-000000000001', 0, 'user', 'Olá! Amanhã às 9h? 🚀'), ('00000000-0000-4000-8000-000000000001', 1, 'assistant', 'Combinado, até lá')");
        const file = join(folder, `${kind}.dump`);
        renameSync(join(despejarPorUrl({ url, tmp: folder }), NOME_DUMP), file);
        made[kind] = { dump: (to) => cpSync(file, to), rows: await rowsOf(db) };
      }
      return made;
    } finally { await db.fechar(); }
  } finally { delete process.env.BRAIN_PG_DUMP; await server.parar(); }
})());
function olderMigrations(folder) {
  const all = join(MOTOR, "ops", "common", "database", "migrations"), some = join(folder, "migrations");
  mkdirSync(some);
  for (const name of readdirSync(all)) if (name < "045") cpSync(join(all, name), join(some, name));
  return some;
}
// Every row of every table, but the search index, which the backup leaves out.
export async function rowsOf(db) {
  const { rows } = await db.consultar("select tablename from pg_tables where schemaname = 'public' order by 1"), found = {};
  for (const { tablename: name } of rows) if (!SEARCH_TABLES.includes(name)) found[name] = (await db.consultar(`select to_jsonb(t)::text as row from "${name}" t order by 1`)).rows.map((r) => r.row);
  return found;
}
// The restored database, turned on as the app does: by the restored .env.
export async function restoredRows(a, folder) {
  const env = lerVariaveis(folder), server = bancoEmbutido({ bin: BIN, dados: join(a.data, "banco", "pg"), porta: Number(env.BRAIN_DB_PORTA), senha: env.BRAIN_DB_SENHA });
  await server.subir();
  const db = abrir(env.BRAIN_DB_URL);
  try { return await rowsOf(db); } finally { await db.fechar(); await server.parar(); }
}
// A folder's files by name inside it. A Mac's tar takes names apart (NFD).
export const inside = (folder) => Object.fromEntries(Object.entries(snapshot(folder)).map(([f, h]) => [f.slice(folder.length + 1).replaceAll("\\", "/").normalize(), h]));
export const without = (files, ...names) => Object.fromEntries(Object.entries(files).filter(([name]) => !names.includes(name)));
export const clientOf = (folder) => JSON.parse(readFileSync(join(folder, "config", "cliente.json"), "utf8"));
export const NO_RESTORE = NO_POSTGRES || (process.platform === "win32" && "its helpers are shell scripts");
export const stages = (a) => [a.home, a.data, join(a.home, "..")].flatMap((f) => readdirSync(f)).filter((n) => n.startsWith(".revy-restoring") || n.startsWith("restore"));

// The Revy Agents of someone else on `a`'s computer, turned off, with its own key, chats and agents. `started: false`: its first opening stopped
// halfway, before the database and the agents.
let theirs;
export async function installHere(a, { perfil = "revy", started = true } = {}) {
  const folder = join(a.base, "place", "Revy"), port = await primeiraLivre(42000 + Math.floor(Math.random() * 6000)), password = "senha-do-beto";
  put(folder, {
    ".env": `BACKUP_CHAVE=${randomBytes(32).toString("base64")}\nBRAIN_DB_SENHA=${password}\nBRAIN_DB_PORTA=${port}\nBRAIN_DB_URL=postgres://brain:${password}@127.0.0.1:${port}/brain\n`,
    "config/cliente.json": JSON.stringify({ nome: "Revy", local: true, perfil }),
    "config/pessoas.json": JSON.stringify({ "beto-lima": { dono: true, nome: "Beto Lima" } }),
    "Projects/oficina/preços ⚙️.md": "# Preços\n",
  });
  Object.assign(a.config, { modo: null, workspace: folder, dono: "beto-lima", endereco: null, conectarVisto: true });
  const state = join(a.home, `.openclaw-${perfil}`), pg = join(a.data, "banco", "pg");
  if (!started) return { folder, state };
  put(state, { "openclaw.json": "{}", "agents/beto-lima/sessions/9.jsonl": "Bom dia\n" });
  const db = new DatabaseSync(join(state, "memoria.sqlite"));
  db.exec("create table notas (texto); insert into notas values ('do Beto')");
  db.close();
  theirs ??= (async () => {
    const made = join(newFolder(), "pg"), server = bancoEmbutido({ bin: BIN, dados: made, porta: port, senha: password });
    await server.criarSeFalta();
    await server.subir();
    try {
      const admin = abrir(`postgres://brain:${password}@127.0.0.1:${port}/postgres`);
      try { await admin.consultar("create database brain"); } finally { await admin.fechar(); }
      const db = abrir(`postgres://brain:${password}@127.0.0.1:${port}/brain`);
      try {
        await migrar(db);
        await db.consultar("insert into conversas (id, pessoa, titulo) values ('00000000-0000-4000-8000-000000000009', 'beto-lima', 'Oficina')");
        return { made, rows: await rowsOf(db) };
      } finally { await db.fechar(); }
    } finally { await server.parar(); }
  })();
  const { made, rows } = await theirs;
  cpSync(made, pg, { recursive: true });
  chmodSync(pg, 0o700); // some versions of Node copy a folder without its mode, and Postgres refuses it
  return { folder, state, rows };
}
// Runs a restore in another process, which dies without warning at the moment `at`: a step of the progress ("chats", or "chats+" when it has
// gone a bit further), the nth renaming ("place 2"), or just before ("placed") or after ("saved") saving the configuration.
export async function killedAt(a, at, { file, folder, replace, install = null }) {
  const script = `import { createRestore } from ${JSON.stringify(new URL("./local/restore.mjs", import.meta.url).href)};
    import { writeFileSync } from "node:fs";
    const { at, file, key, folder, replace, install, config, ...options } = JSON.parse(process.env.REQUEST), die = (when) => { if (when === at) process.kill(process.pid, "SIGKILL"); };
    const r = createRestore({ ...options, currentInstall: () => install, saveInstall: (c) => { die("placed"); writeFileSync(config, JSON.stringify(c)); die("saved"); } });
    await r.open({ file, key });
    let n = 0;
    await r.restore({ folder, replace }, (p) => { die(p.passo + (p.fracao > 0 ? "+" : "")); if (p.passo === "place") die("place " + n++); });`;
  const config = join(a.data, "config.json"), request = { at, file, key: KEY, folder, replace, install, config, data: a.data, home: a.home, resources: { motor: MOTOR, postgres: BIN } };
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "ignore", env: { ...process.env, REQUEST: JSON.stringify(request) } });
  assert.equal(await new Promise((done) => child.on("exit", (_code, signal) => done(signal))), "SIGKILL", at);
  Object.assign(a.config, JSON.parse(readFileSync(config, "utf8")));
}

// The app's Postgres, with a pg_restore that fails while `broken` has what it says, and a server that doesn't turn on while `off` is there.
export function breakable() {
  const folder = newFolder(), broken = join(folder, "broken"), off = join(folder, "off");
  for (const name of ["initdb", "pg_dump"]) put(folder, { [name]: `#!/bin/sh\nexec '${tool(name)}' "$@"\n` });
  put(folder, { pg_ctl: `#!/bin/sh\nif [ "$1" = start ] && [ -f '${off}' ]; then exit 1; fi\nexec '${tool("pg_ctl")}' "$@"\n` });
  put(folder, { pg_restore: `#!/bin/sh\ncase "$*" in *--single-transaction*) if [ -f '${broken}' ]; then cat '${broken}' >&2; exit 1; fi;; esac\nexec '${tool("pg_restore")}' "$@"\n` });
  for (const name of ["initdb", "pg_dump", "pg_ctl", "pg_restore"]) chmodSync(join(folder, name), 0o755);
  return { folder, say: (text) => (text ? writeFileSync(broken, text) : rmSync(broken, { force: true })), turnsOn: (yes) => (yes ? rmSync(off, { force: true }) : writeFileSync(off, "")) };
}
export const postgresOf = (folder) => execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" }).split("\n").filter((l) => l.includes(folder) && /postgres/.test(l));
