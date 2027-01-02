// Restoring over what is already here: a copy of it first, then the exchange, and everything back when something fails or the app dies in
// the middle. With the app's Postgres on both sides and invented data (restore-fixtures.mjs); opening and an empty computer are in restore.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NOME_DUMP, backupLocal, restaurarBackup, rodadaDoBackup } from "../../ops/operations/backup.mjs";
import { lerVariaveis } from "../../ops/common/env-file.mjs";
import { BIN, KEY, NO_RESTORE, app, breakable, databases, inside, installHere, killedAt, makeBackup, newFolder, postgresOf, put, restoredRows, snapshot, stages, without } from "../restore-fixtures.mjs";

const copiesOf = (a) => { try { return readdirSync(join(a.home, "Revy-backups")).filter((n) => n !== "LEIA-ME.txt"); } catch { return []; } };
// What the person has: every file but the guide beside the backups, the configuration, and the database by its rows, since turning it on
// changes its files.
const mine = (a) => ({ config: { ...a.config }, files: Object.fromEntries(Object.entries(snapshot(a.base)).filter(([f]) => !f.startsWith(join(a.data, "banco")) && !f.startsWith(join(a.data, "restore-open")) && !/LEIA-ME\.txt$|config\.json$/.test(f))) });
const LATER = [".env", "config/cliente.json", "estado/backup-result.json"];

test("replace: only with the yes, after a copy of what was here, which the pasted key opens", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), made = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN });
  const { folder, state, rows } = await installHere(a);
  // Names the daily backup leaves out as caches and locks: here they are the person's own files, and the old folder is deleted.
  put(folder, { "Projects/oficina/src/Cache/Singleton.java": "class Singleton {}\n", "Projects/oficina/GPUCache/notas.txt": "notas\n", "Projects/oficina/dados.pre-startup-migration-1.bak": "antes\n", "Singleton.md": "# Um só\n" });
  const old = { folder: inside(folder), state: inside(state) }, before = mine(a);
  const { summary } = await a.open({ file: made.file });
  assert.deepEqual(summary.existing, { kind: "install", owner: "Beto Lima", folder });
  assert.deepEqual(await a.restore(), { ok: false, code: "needs-yes", step: "check" });
  assert.deepEqual(mine(a), before);

  const done = await a.restore({ replace: true });
  assert.deepEqual({ ...done, keptCopy: null }, { ok: true, workspace: folder, owner: "Ana Souza", keptCopy: null, setAside: [], backupFolder: null }, a.lines.join("\n"));
  assert.match(done.keptCopy, /Revy-backups\/antes-de-restaurar-\d{4}-\d{2}-\d{2}T\d{6}\/openclaw-revy-\d{4}-\d{2}-\d{2}\.tgz\.gbb$/);
  assert.equal(statSync(dirname(done.keptCopy)).mode & 0o777, 0o700);
  assert.ok(existsSync(join(a.home, "Revy-backups", "LEIA-ME.txt")));
  assert.deepEqual([...new Set(a.progress.map((p) => p.passo))], ["open", "check", "keep", "files", "chats", "place"]);
  assert.ok(a.progress.every((p) => p.texto && p.fracao <= p.teto));

  for (const secret of [KEY, "senha-do-beto"]) assert.ok(!(a.lines.join("\n") + JSON.stringify(a.progress) + JSON.stringify(a.config)).includes(secret));

  // Nothing of the two is mixed, and nothing is left over.
  assert.deepEqual(without(inside(folder), ...LATER), without(inside(made.workspace), ...LATER));
  assert.deepEqual(inside(state), inside(join(made.home, ".openclaw-revy")));
  assert.deepEqual(await restoredRows(a, folder), source.rows);
  assert.deepEqual(a.config, { modo: "local", workspace: folder, dono: "ana-souza", endereco: null, conectarVisto: true });
  assert.deepEqual([stages(a), readdirSync(dirname(folder)), readdirSync(join(a.data, "banco")).filter((n) => n.startsWith("pg") && !n.includes("."))], [[], ["Revy"], ["pg"]]);
  assert.ok(!existsSync(join(a.home, "Revy")), "the backup goes to the folder of the installation, and not to the one on the screen");

  // The copy has what was here, and the app itself puts it back.
  const opened = join(newFolder(), "copy");
  await restaurarBackup({ arquivo: done.keptCopy, pasta: opened, chave: KEY });
  assert.deepEqual(inside(join(opened, "Revy")), old.folder);
  for (const [name, sum] of Object.entries(without(old.state, "memoria.sqlite"))) assert.equal(inside(opened)[name], sum, name);
  assert.ok(existsSync(join(opened, "memoria.sqlite")));
  const back = app({ postgres: BIN });
  assert.equal((await back.open({ file: done.keptCopy })).summary.owner, "Beto Lima");
  const again = await back.restore();
  assert.equal(again.ok, true, back.lines.join("\n"));
  assert.deepEqual(await restoredRows(back, again.workspace), rows);

  // The daily backups, with their limit, leave it alone.
  writeFileSync(join(folder, ".env"), "BACKUP_MANTER=1\n", { flag: "a" });
  for (const day of [1, 2, 3]) {
    const r = await backupLocal({ raiz: folder, casa: a.home, agora: Date.parse(`2027-02-0${day}T15:00:00Z`), ambiente: { BRAIN_SUPERVISOR: "desktop" }, rodada: (o) => rodadaDoBackup({ ...o, tmp: newFolder(), despejar: () => { const d = newFolder(); source.dump(join(d, NOME_DUMP)); return d; } }) });
    assert.equal(r.status, "ok", r.causa);
  }
  assert.equal(copiesOf(a).filter((n) => n.endsWith(".gbb")).length, 1);
  assert.ok(existsSync(done.keptCopy));
});

test("replace: an installation whose first opening stopped halfway, and the agents of another profile", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN });
  const { folder } = await installHere(a, { perfil: "loja", started: false }), stranger = join(a.home, ".openclaw-revy");
  put(stranger, { "openclaw.json": "de outro programa" });
  assert.deepEqual((await a.open({ file })).summary.existing, { kind: "install", owner: "Beto Lima", folder, paths: [stranger] });
  const done = await a.restore({ replace: true });
  assert.equal(done.ok, true, a.lines.join("\n"));
  assert.equal(done.setAside.length, 1);
  assert.match(done.setAside[0], /\.openclaw-revy-antes-de-restaurar-\d{4}-\d{2}-\d{2}T\d{6}$/);
  assert.equal(readFileSync(join(done.setAside[0], "openclaw.json"), "utf8"), "de outro programa");
  assert.deepEqual(await restoredRows(a, folder), source.rows);
  assert.equal((await app({ postgres: BIN }).open({ file: done.keptCopy })).ok, true, "a whole copy, with an empty database");
});

test("leftovers of an installation the app doesn't know are set aside with the yes, never deleted", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump });
  for (const kind of ["state", "database"]) {
    const a = app({ postgres: BIN }), { folder: unknown, state } = await installHere(a), pg = join(a.data, "banco", "pg");
    for (const k of Object.keys(a.config)) delete a.config[k];
    rmSync(kind === "state" ? pg : state, { recursive: true });
    const loose = kind === "state" ? state : pg, had = inside(loose), before = mine(a);
    assert.deepEqual((await a.open({ file })).summary.existing, { kind: "leftovers", paths: [loose] });
    assert.deepEqual(await a.restore(), { ok: false, code: "needs-yes", step: "check" });
    assert.deepEqual(await a.restore({ replace: true, folder: unknown }), { ok: false, code: "folder-of-another-install", step: "check", folder: unknown });
    assert.deepEqual([mine(a), inside(loose)], [before, had]);
    const done = await a.restore({ replace: true });
    assert.equal(done.ok, true, a.lines.join("\n"));
    assert.equal(done.keptCopy, null);
    assert.equal(done.setAside.length, 1);
    assert.ok(done.setAside[0].startsWith(`${loose}-antes-de-restaurar-`));
    assert.deepEqual(inside(done.setAside[0]), had);
    assert.deepEqual(await restoredRows(a, done.workspace), source.rows);
  }
});

// An installation here, the backup open, and what has to be true after a refusal: everything as before, and trying again possible.
async function exchange({ postgres, ...options } = {}) {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), a = Object.assign(app({ postgres: postgres ?? BIN, ...options }), { file }), here = await installHere(a);
  await a.open({ file });
  const before = mine(a), fails = async (expected) => {
    const answer = await a.restore({ replace: true });
    assert.deepEqual(answer, { ok: false, ...expected }, a.lines.join("\n"));
    assert.deepEqual([mine(a), stages(a), copiesOf(a), postgresOf(a.base)], [before, ["restore-open"], [], []]);
    assert.deepEqual(await restoredRows(a, here.folder), here.rows);
  };
  return { a, here, source, fails, file };
}

test("replace: when the copy fails, nothing is replaced, and the answer says why", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const tools = breakable(), { a, here, source, fails } = await exchange({ postgres: tools.folder }), backups = join(a.home, "Revy-backups");
  mkdirSync(backups, { mode: 0o555 });
  await fails({ code: "copy-failed", step: "keep", reason: "folder", folder: backups });
  chmodSync(backups, 0o755);
  tools.turnsOn(false);
  assert.deepEqual(await a.restore({ replace: true }), { ok: false, code: "copy-failed", step: "keep", reason: "database", folder: backups });
  tools.turnsOn(true);
  assert.deepEqual(copiesOf(a), []);
  assert.deepEqual(await restoredRows(a, here.folder), here.rows);
  const small = await exchange({ freeSpace: (() => { let n = 0; return async () => ({ bytes: n++ ? 1000 : 1e12, disk: "HD" }); })() });
  const { missing, ...short } = await small.a.restore({ replace: true });
  assert.deepEqual(short, { ok: false, code: "no-space", step: "check", disk: "HD" });
  assert.ok(missing > 20e6, `three times the files and the database: ${missing}`);
  assert.equal((await a.restore({ replace: true })).ok, true, a.lines.join("\n"));
  assert.deepEqual(await restoredRows(a, here.folder), source.rows);
});

test("replace: a failure after the copy brings back the folder, the database, the agents, the logins and the configuration", { skip: NO_RESTORE, timeout: 180_000 }, async () => {
  const tools = breakable();
  let onProgress = () => {}, save = () => {};
  const { a, here, source, fails } = await exchange({ postgres: tools.folder, onProgress: (p) => onProgress(p), saveInstall: (change) => { save(); Object.assign(a.config, change); } });
  const { folder } = here, login = join(a.home, ".claude");
  mkdirSync(login);
  tools.say("error");
  await fails({ code: "database-failed", step: "chats" });
  tools.say(null);
  // Real refusals of the disk: of the third renaming, and of the last, when all the others are done.
  for (const closed of [join(a.data, "banco"), login]) {
    onProgress = (p) => { if (p.passo === "place") chmodSync(closed, 0o555); };
    const answer = await a.restore({ replace: true });
    chmodSync(closed, 0o755);
    assert.deepEqual(answer, { ok: false, code: "place-failed", step: "place", folder });
    assert.deepEqual([stages(a), copiesOf(a), postgresOf(a.base)], [["restore-open"], [], []]);
    assert.deepEqual(await restoredRows(a, folder), here.rows);
  }
  // A program that is on makes the agents' folder again as soon as it goes.
  let moved = 0;
  onProgress = (p) => { if (p.passo === "place" && moved++ === 2) put(here.state, { "outro.log": "de outro programa" }); };
  assert.deepEqual(await a.restore({ replace: true }), { ok: false, code: "place-failed", step: "place", folder });
  const other = readdirSync(a.home).find((n) => n.startsWith(".openclaw-revy-antes-de-restaurar-"));
  assert.deepEqual([readdirSync(join(a.home, other)), readdirSync(here.state).sort()], [["outro.log"], ["agents", "memoria.sqlite", "openclaw.json"]]);
  rmSync(join(a.home, other), { recursive: true });
  onProgress = () => {};
  save = () => { throw new Error("config.json"); };
  await fails({ code: "place-failed", step: "place", folder });
  save = () => {};
  assert.equal((await a.restore({ replace: true })).ok, true, a.lines.join("\n"));
  assert.deepEqual(await restoredRows(a, folder), source.rows);
});

test("recover: an app killed in the middle of an exchange is as before or already restored, never a mix", { skip: NO_RESTORE, timeout: 240_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump });
  for (const at of ["keep", "keep+", "chats+", "place 0", "place 1", "place 3", "place 4", "place 7", "placed", "saved"]) {
    const a = app({ postgres: BIN }), { folder, rows } = await installHere(a), before = mine(a);
    await killedAt(a, at, { file, folder, replace: true, install: { owner: "beto-lima", folder } });
    assert.ok(stages(a).length > 1, `${at}: there was something to clean`);
    const over = ["placed", "saved"].includes(at);
    assert.equal(await a.recover(), over ? "finished" : "undone", at);
    assert.deepEqual([stages(a), postgresOf(a.base), copiesOf(a).length], [[], [], over ? 1 : 0], at);
    if (!over) assert.deepEqual(mine(a), before, at);
    else assert.deepEqual([a.config.dono, lerVariaveis(folder).BACKUP_CHAVE], ["ana-souza", KEY], at);
    assert.deepEqual(await restoredRows(a, folder), over ? source.rows : rows, at);
    assert.equal(await a.recover(), "nothing", at);
  }
});

test("recover: what can't go back yet stops the app from going on, and the next try ends it", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN }), { folder, rows } = await installHere(a), before = mine(a);
  assert.equal(a.pending(), false);
  await killedAt(a, "place 4", { file, folder, replace: true, install: { owner: "beto-lima", folder } });
  chmodSync(dirname(folder), 0o555);
  assert.equal(await a.recover(), "stuck");
  assert.equal(a.pending(), "undo");
  await a.open({ file });
  assert.deepEqual(await a.restore({ replace: true }), { ok: false, code: "place-failed", step: "check", stuck: true }, "a new restore doesn't lose the way back");
  chmodSync(dirname(folder), 0o755);
  assert.equal(await a.recover(), "undone");
  assert.equal(a.pending(), false);
  assert.deepEqual(mine(a), before);
  assert.deepEqual(await restoredRows(a, folder), rows);
});

test("recover: with the disk of the folder disconnected nothing is given up, and everything goes back once it is here", { skip: NO_RESTORE, timeout: 180_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump });
  for (const at of ["place 1", "place 4", "place 7"]) {
    const a = app({ postgres: BIN }), { folder, rows } = await installHere(a), before = mine(a), disk = dirname(folder);
    await killedAt(a, at, { file, folder, replace: true, install: { owner: "beto-lima", folder } });
    renameSync(disk, `${disk}-away`);
    for (const _again of [1, 2]) assert.deepEqual([await a.recover(), a.pending(), copiesOf(a).length], ["stuck", "undo", 1], at);
    renameSync(`${disk}-away`, disk);
    assert.equal(await a.recover(), "undone", at);
    assert.deepEqual([mine(a), stages(a), copiesOf(a)], [before, [], []], at);
    assert.deepEqual(await restoredRows(a, folder), rows, at);
  }
});

test("recover: a journal that can't be read stops the app, and isn't taken for none", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN }), { folder, rows } = await installHere(a), before = mine(a), journal = join(a.data, "restore.json");
  await killedAt(a, "place 4", { file, folder, replace: true, install: { owner: "beto-lima", folder } });
  chmodSync(journal, 0);
  await a.open({ file });
  assert.deepEqual([a.pending(), await a.restore({ replace: true }), await a.recover()], ["undo", { ok: false, code: "place-failed", step: "check", stuck: true }, "stuck"]);
  chmodSync(journal, 0o600);
  assert.equal(await a.recover(), "undone");
  assert.deepEqual(mine(a), before);
  assert.deepEqual(await restoredRows(a, folder), rows);
});

test("replace: what the person wrote after the copy started is set aside and not deleted, and a login made meanwhile stays", { skip: NO_RESTORE, timeout: 180_000 }, async () => {
  for (const where of ["folder", "state"]) {
    let here, wrote = false;
    const { a, here: installed, source } = await exchange({ onProgress: (p) => {
      if (p.passo !== "chats" || wrote || !here) return;
      wrote = true;
      put(here[where], { "novo.md": "trabalho de agora\n" });
      put(a.home, { ".claude/.credentials.json": "login de agora" });
    } });
    here = installed;
    const had = { ...inside(here[where]) }, done = await a.restore({ replace: true });
    assert.equal(done.ok, true, a.lines.join("\n"));
    assert.ok(wrote);
    assert.equal(done.setAside.length, 1, where);
    assert.ok(done.setAside[0].startsWith(`${here[where]}-antes-de-restaurar-`), done.setAside[0]);
    assert.equal(readFileSync(join(done.setAside[0], "novo.md"), "utf8"), "trabalho de agora\n");
    assert.deepEqual(without(inside(done.setAside[0]), "novo.md"), had);
    assert.ok(!existsSync(join(here[where], "novo.md")), "the two are not mixed");
    assert.equal(readFileSync(join(a.home, ".claude", ".credentials.json"), "utf8"), "login de agora");
    assert.deepEqual([stages(a), await restoredRows(a, here.folder)], [[], source.rows]);
  }
});

// Whose profile that installation is can't be read: ~/.openclaw may be the person's own OpenClaw.
test("replace: an installation with a damaged cliente.json never claims OpenClaw's default profile", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN }), { folder, state } = await installHere(a);
  put(folder, { "config/cliente.json": "{ damaged" });
  const theirs = join(a.home, ".openclaw"), had = inside(state);
  put(theirs, { "openclaw.json": "de outro programa", "cache/x": "x" });
  const before = inside(theirs);
  assert.deepEqual((await a.open({ file })).summary.existing.paths, [state]);
  const done = await a.restore({ replace: true });
  assert.equal(done.ok, true, a.lines.join("\n"));
  assert.deepEqual(inside(theirs), before);
  assert.deepEqual([done.setAside.length, inside(done.setAside[0])], [1, had], "its agents are set aside, not deleted");
  assert.deepEqual(await restoredRows(a, folder), source.rows);
});

test("replace: an installation reached through a link stays a link, and the new files go where it leads", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  const { app: source } = await databases(), made = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN }), { folder } = await installHere(a);
  const disk = join(a.base, "disk", "Revy");
  mkdirSync(dirname(disk));
  renameSync(folder, disk);
  symlinkSync(disk, folder);
  await a.open({ file: made.file });
  assert.equal((await a.restore({ replace: true })).ok, true, a.lines.join("\n"));
  assert.ok(lstatSync(folder).isSymbolicLink());
  assert.deepEqual(without(inside(disk), ...LATER), without(inside(made.workspace), ...LATER));
  assert.deepEqual(readdirSync(dirname(disk)), ["Revy"]);
});

// A file locked in Finder: its folder still changes places, and only deleting it fails, every time.
test("leftovers that can't be deleted don't leave the restore as if it hadn't ended, and go once they can", { skip: NO_RESTORE || (process.platform !== "darwin" && "only a Mac locks a file this way"), timeout: 180_000 }, async () => {
  const { app: source } = await databases(), { file } = await makeBackup({ dump: source.dump }), a = app({ postgres: BIN }), { folder } = await installHere(a), place = dirname(folder);
  put(folder, { "travado.txt": "travado no Finder" });
  const lock = (flag) => execFileSync("find", [a.base, "-name", "travado.txt", "-exec", "chflags", flag, "{}", "+"]);
  lock("uchg");
  try {
    await a.open({ file });
    assert.equal((await a.restore({ replace: true })).ok, true, a.lines.join("\n"));
    assert.equal(readdirSync(place).length, 2, "the old folder is still there");
    assert.equal(a.pending(), false);
    assert.equal(await a.recover(), "finished");
    assert.equal(a.pending(), false);
    // Another restore meanwhile doesn't forget the first one's leftovers.
    await a.open({ file });
    assert.equal((await a.restore({ replace: true })).ok, true, a.lines.join("\n"));
    assert.equal(a.pending(), false);
    assert.deepEqual(await restoredRows(a, folder), source.rows);
  } finally { lock("nouchg"); }
  await a.recover();
  assert.deepEqual([readdirSync(place), stages(a)], [["Revy"], []]);
});

// Quitting the app calls discard.
test("discard in the middle of an exchange: it stops, everything goes back, and nothing stays open", { skip: NO_RESTORE, timeout: 120_000 }, async () => {
  let at = "", leaving;
  const { a, here } = await exchange({ onProgress: (p) => { if (p.passo === at) leaving ??= a.discard(); } }), before = mine(a);
  for (at of ["keep", "chats"]) {
    leaving = null;
    const answer = await a.restore({ replace: true });
    assert.deepEqual([answer.ok, answer.step], [false, at]);
    await leaving;
    assert.deepEqual([mine(a), stages(a), copiesOf(a), postgresOf(a.base)], [before, [], [], []]);
    assert.deepEqual(await restoredRows(a, here.folder), here.rows);
    await a.open({ file: a.file });
  }
});
