import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerVariaveis } from "../common/env-file.mjs";
import { backupLocal, currentBackupEnv } from "./backup.mjs";
import { saveDestination } from "./backup-control.mjs";
import { readBackupResult } from "./backup-result.mjs";
import { rodar } from "./service.mjs";

const NOW = Date.parse("2026-10-10T15:00:00Z");
const CLOUD = { to: "cloud", endpoint: "https://s3.example", bucket: "copies", region: "", accessKey: "MARK-ACCESS", secretKey: "MARK-SECRET" };
const S3 = { BACKUP_S3_ENDPOINT: "https://s3.example", BACKUP_S3_BUCKET: "copies", BACKUP_S3_CHAVE: "MARK-ACCESS", BACKUP_S3_SEGREDO: "MARK-SECRET" };
const KEY = Buffer.alloc(32, 7).toString("base64");

function setup(t, { local = true, env = "" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "backup-control-"));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const raiz = join(base, "ws"), casa = join(base, "home"), chosen = join(base, "My Drive & co");
  for (const d of [join(raiz, "config"), casa, chosen]) mkdirSync(d, { recursive: true });
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ local }));
  writeFileSync(join(raiz, ".env"), env);
  const save = (change, extra) => saveDestination({ raiz, casa, ambiente: {}, agora: NOW, change, ...extra });
  return { raiz, casa, chosen, standard: join(casa, "Revy-backups"), save, env: () => lerVariaveis(raiz) };
}

test("without folder or key, saving creates the standard folder and the key; a key that exists never changes", (t) => {
  for (const local of [true, false]) {
    const s = setup(t, { local });
    s.save(CLOUD);
    const { BACKUP_CHAVE, BACKUP_DESTINO, ...rest } = s.env();
    assert.equal(Buffer.from(BACKUP_CHAVE, "base64").length, 32);
    assert.deepEqual(rest, S3);
    assert.deepEqual(readdirSync(s.standard), ["LEIA-ME.txt"]);
    // A local installation already uses the standard folder by itself, and the watchdog treats that one apart.
    assert.equal(BACKUP_DESTINO, local ? undefined : s.standard);
    for (const change of [{ to: "folder", path: s.chosen }, { to: "here" }, CLOUD]) { s.save(change); assert.equal(s.env().BACKUP_CHAVE, BACKUP_CHAVE); }
  }
});

test("the cloud keeps the folder in use; a folder and this computer take the cloud's data out and leave the copies alone", (t) => {
  const s = setup(t, { env: `# mine\nOTHER=1\nBACKUP_CHAVE=${KEY}\nBACKUP_MANTER=9\n` });
  s.save({ to: "folder", path: s.chosen });
  writeFileSync(join(s.chosen, "openclaw-2026-10-09.tgz.gbb"), "x");
  const kept = { OTHER: "1", BACKUP_CHAVE: KEY, BACKUP_MANTER: "9" };
  s.save({ ...CLOUD, region: "us-east-1" });
  assert.deepEqual(s.env(), { ...kept, BACKUP_DESTINO: s.chosen, ...S3, BACKUP_S3_REGIAO: "us-east-1" });
  s.save({ to: "folder", path: s.chosen });
  assert.deepEqual(s.env(), { ...kept, BACKUP_DESTINO: s.chosen });
  s.save(CLOUD);
  s.save({ to: "here" });
  assert.deepEqual(s.env(), kept);
  assert.match(readFileSync(join(s.raiz, ".env"), "utf8"), /^# mine\n/);
  assert.deepEqual(readdirSync(s.chosen), ["openclaw-2026-10-09.tgz.gbb"]);
});

test("in the container the folder stays /backups, and nothing is created at home", (t) => {
  const s = setup(t, { env: `BACKUP_DESTINO=/backups\nBACKUP_CHAVE=${KEY}\n` });
  s.save(CLOUD, { ambiente: { BRAIN_SUPERVISOR: "docker" } });
  assert.equal(s.env().BACKUP_DESTINO, "/backups");
  assert.equal(existsSync(s.standard), false);
});

test("a value that can't be written safely changes nothing", (t) => {
  const s = setup(t, { env: `BACKUP_CHAVE=${KEY}\n` });
  assert.throws(() => s.save({ to: "folder", path: "/it's $HOME" }), { code: "unsafe-value" });
  assert.deepEqual(s.env(), { BACKUP_CHAVE: KEY });
  assert.deepEqual(readBackupResult(s.raiz), {});
});

test("a process that started before the change uses the file: the new cloud goes in and the removed one doesn't stay", async (t) => {
  const s = setup(t, { env: `BACKUP_CHAVE=${KEY}\n` }), rounds = [];
  const daily = (ambiente) => backupLocal({ raiz: s.raiz, casa: s.casa, ambiente, agora: NOW, rodada: async (o) => { rounds.push(o.ambiente); return { status: "ok" }; } });
  const cloudOf = (env) => Object.fromEntries(Object.entries(env).filter(([n]) => n.startsWith("BACKUP_S3_")));
  s.save(CLOUD);
  await daily({ BACKUP_DESTINO: "/old" });
  assert.deepEqual([cloudOf(rounds[0]), rounds[0].BACKUP_DESTINO], [S3, s.standard]);
  s.save({ to: "here" });
  await daily({ ...S3, BACKUP_DESTINO: "/old", PATH: "/bin" });
  assert.deepEqual([cloudOf(rounds[1]), rounds[1].BACKUP_DESTINO, rounds[1].PATH], [{}, s.standard, "/bin"]);
  assert.deepEqual(currentBackupEnv(s.raiz, { ...S3, PATH: "/bin" }), { PATH: "/bin", BACKUP_CHAVE: KEY });
});

test("a change lets the daily copy run at once, even after a failure", async (t) => {
  const s = setup(t), daily = (status) => backupLocal({ raiz: s.raiz, casa: s.casa, ambiente: {}, agora: NOW, rodada: async () => ({ status }) });
  await daily("falhou");
  assert.equal(await daily("ok"), null, "waits 3 hours");
  s.save({ to: "folder", path: s.chosen });
  assert.equal((await daily("ok")).status, "ok");
});

test("the scheduled backup of a server and of the container starts with what was just saved", (t) => {
  // The real start of the service, with the backup swapped for a script that says what reached it.
  const seen = (s, ambiente) => {
    let out;
    rodar("backup", { raiz: s.raiz, ambiente, executar: (node, [envFile], options) => (out = spawnSync(node, [envFile, "-p", "JSON.stringify([process.env.BACKUP_DESTINO, process.env.BACKUP_S3_BUCKET])"], { ...options, stdio: "pipe", encoding: "utf8" })) });
    return JSON.parse(out.stdout);
  };
  for (const [local, extra] of [[false, {}], [true, { BRAIN_SUPERVISOR: "docker" }]]) {
    const s = setup(t, { local, env: "BACKUP_DESTINO='/back ups'\n" }), ambiente = { PATH: process.env.PATH, ...extra };
    execFileSync("git", ["init", "-q", s.raiz]);
    s.save(CLOUD, { ambiente });
    assert.deepEqual(seen(s, ambiente), ["/back ups", "copies"]);
    s.save({ to: "here" }, { ambiente });
    assert.deepEqual(seen(s, ambiente), [local ? "/back ups" : s.standard, null]);
  }
});
