import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setVariables } from "../common/env-file.mjs";
import { backupLocal, backupNow } from "./backup.mjs";
import { readBackup } from "./backup-control.mjs";
import { oneBackupAtATime, runningBackup } from "./backup-lock.mjs";
import { lerAvisos } from "./notices.mjs";
import { rodadaDoVigia } from "./watchdog.mjs";

const DAY = Date.parse("2026-10-10T15:00:00Z");
const KEY = Buffer.alloc(32, 7).toString("base64");

function setup(t) {
  const base = mkdtempSync(join(tmpdir(), "backup-lock-"));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const raiz = join(base, "ws"), casa = join(base, "home"), folder = join(base, "backups");
  for (const d of [join(raiz, "config"), join(casa, ".openclaw"), folder]) mkdirSync(d, { recursive: true });
  writeFileSync(join(casa, ".openclaw", "openclaw.json"), "{}");
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ local: true }));
  setVariables(raiz, { BACKUP_DESTINO: folder, BACKUP_CHAVE: KEY });
  return { raiz, casa, folder };
}

// Another process in the middle of a copy, as the daily one is for the dashboard.
async function anotherProcess(t, raiz) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import { oneBackupAtATime } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "backup-lock.mjs")).href)};
    await oneBackupAtATime(${JSON.stringify(raiz)}, () => new Promise((ok) => { console.log("copying"); setTimeout(ok, 60_000); }));`], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");
  return child;
}

test("one copy at a time, in any process; one that is killed midway doesn't hold the next", async (t) => {
  const { raiz } = setup(t);
  assert.equal(runningBackup(raiz), null);
  const child = await anotherProcess(t, raiz);
  assert.equal(runningBackup(raiz).step, "copying");
  assert.deepEqual(await oneBackupAtATime(raiz, () => assert.fail("two at once")), { status: "em-andamento" });
  child.kill("SIGKILL");
  await once(child, "exit");
  assert.equal(runningBackup(raiz), null);
  assert.equal(await oneBackupAtATime(raiz, async () => runningBackup(raiz).step), "copying");
  assert.equal(runningBackup(raiz), null);
});

test("the daily copy that finds another running tries again at the next round, not 3 hours later", async (t) => {
  const { raiz, casa } = setup(t), daily = () => backupLocal({ raiz, casa, ambiente: {}, agora: DAY, rodada: async () => ({ status: "ok" }) });
  await oneBackupAtATime(raiz, async () => assert.equal((await daily()).status, "em-andamento"));
  assert.equal((await daily()).status, "ok");
});

test("in the container, a copy that waited doesn't cover the first of the day, and uses the destination saved meanwhile", async (t) => {
  const { raiz, casa, folder } = setup(t), sent = [];
  const now = (extra) => backupNow({ raiz, casa, ambiente: { BRAIN_SUPERVISOR: "docker" }, plataforma: "darwin", agora: DAY, enviar: async () => {}, buscar: async (url, op) => { sent.push(op.method); return new Response(null, { status: 403 }); }, ...extra });
  let waited = false;
  const first = now(), second = now({ onWait: () => { waited = true; setVariables(raiz, { BACKUP_S3_ENDPOINT: "https://s3.example", BACKUP_S3_BUCKET: "copies", BACKUP_S3_CHAVE: "a", BACKUP_S3_SEGREDO: "b" }); } });
  assert.equal((await first).status, "ok");
  assert.equal((await second).nuvem, "falhou");
  assert.deepEqual([waited, sent], [true, ["PUT"]]);
  assert.deepEqual(readdirSync(folder).sort(), ["extra-2026-10-10T150000", "openclaw-2026-10-10.tgz.gbb"]);
  assert.deepEqual(readdirSync(join(folder, "extra-2026-10-10T150000")), ["openclaw-2026-10-10.tgz.gbb"]);
  // A failed one leaves no empty folder among the 5 extras.
  rmSync(join(casa, ".openclaw"), { recursive: true });
  assert.equal((await now({ agora: DAY + 60_000 })).status, "falhou");
  assert.deepEqual(readdirSync(folder).sort(), ["extra-2026-10-10T150000", "openclaw-2026-10-10.tgz.gbb"]);
});

const S3 = { BACKUP_S3_ENDPOINT: "https://s3.example", BACKUP_S3_BUCKET: "copies", BACKUP_S3_CHAVE: "a", BACKUP_S3_SEGREDO: "b" };
// The computer turned off in the middle of the upload: a real copy, killed when the bucket is asked to take it. The day before went well.
async function dieWhileSending(t, { raiz, casa }) {
  execFileSync("git", ["init", "-q", raiz]);
  setVariables(raiz, S3);
  mkdirSync(join(raiz, "estado"), { recursive: true });
  writeFileSync(join(raiz, "estado", "backup-result.json"), JSON.stringify({ lastRun: { at: DAY, ok: true, reason: null, cloud: "sent", cloudReason: null }, lastGood: { at: DAY, bytes: 1 }, lastSent: { at: DAY, endpoint: "https://s3.example", bucket: "copies" } }));
  const url = (file) => JSON.stringify(pathToFileURL(join(import.meta.dirname, file)).href);
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import { backupNow } from ${url("backup.mjs")};
    setInterval(() => {}, 1000);
    await backupNow({ raiz: ${JSON.stringify(raiz)}, casa: ${JSON.stringify(casa)}, ambiente: {}, plataforma: "darwin", buscar: () => { console.log("sending"); return new Promise(() => {}); } });`], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");
  const during = readBackup({ raiz, casa, ambiente: {} });
  child.kill("SIGKILL");
  await once(child, "exit");
  return during;
}

test("a copy that dies while sending shows as not sent, keeps the local one as the last good, and the watchdog rings once", async (t) => {
  const { raiz, casa } = setup(t);
  const during = await dieWhileSending(t, { raiz, casa });
  assert.deepEqual([during.running.step, Object.keys(during.running), during.lastRun.cloud, during.onlyHere], ["sending", ["since", "step"], "sent", false], "nothing has failed yet");

  const now = () => readBackup({ raiz, casa, ambiente: {} });
  const dead = now();
  assert.deepEqual([dead.running, dead.lastRun.ok, dead.lastRun.cloud, dead.lastRun.cloudReason, dead.onlyHere], [null, true, "failed", "interrupted", true]);
  assert.ok(dead.lastGood.at > DAY && dead.lastGood.bytes > 1);
  const rings = () => lerAvisos(raiz).avisos.map((a) => a.titulo).filter((x) => /backup/.test(x));
  const watch = () => rodadaDoVigia({ raiz, home: casa, ambiente: {}, enviar: async () => {}, buscar: async () => ({ json: async () => ({ ready: true }) }), saudeDoBanco: async () => true });
  for (let i = 0; i < 2; i++) await watch();
  assert.deepEqual(rings(), ["A cópia do backup na nuvem falhou."]);
  assert.deepEqual(now(), dead);
});

test("the copy after one that died while sending doesn't lose what that one had made", async (t) => {
  const { raiz, casa } = setup(t);
  await dieWhileSending(t, { raiz, casa });
  const { lastGood } = readBackup({ raiz, casa, ambiente: {} });
  assert.ok(lastGood.at > DAY);
  rmSync(join(casa, ".openclaw"), { recursive: true });
  assert.equal((await backupNow({ raiz, casa, ambiente: {}, plataforma: "darwin", enviar: async () => {} })).status, "falhou");
  const after = readBackup({ raiz, casa, ambiente: {} });
  assert.deepEqual([after.lastRun.ok, after.lastGood], [false, lastGood]);
});
