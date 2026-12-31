// Where the backup goes, as Settings changes it. The choice has no setting of its own: it is what the workspace .env says
// (BACKUP_S3_* complete: the cloud; a BACKUP_DESTINO other than the standard folder: a folder; otherwise, only this computer).
//
// Settings uses only the last four functions here: readBackup, changeDestination, startBackup and readKey. Whoever calls them already
// checked who the person is and, where needed, the password. A refused change is an error with `code` (and `status`, the number the cloud
// service answered), and then nothing changed. `ambiente`, `casa`, `agora`, `buscar` (fetch) and `run` come from outside only in tests.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { lerCliente } from "../common/client.mjs";
import { setVariables } from "../common/env-file.mjs";
import { ambienteComRaizes, raizDoMotor } from "../common/roots.mjs";
import { configDoBackup, createDefaultFolder, currentBackupEnv, defaultFolder, dentroDe, failureMark, listarBackups, newBackupKey } from "./backup.mjs";
import { lastResult, runningBackup } from "./backup-lock.mjs";
import { recordChange, recordRun } from "./backup-result.mjs";
import { checkCloud, configDaNuvem } from "./cloud.mjs";
import { noDocker } from "./service.mjs";

// Writes the new destination, all at once. `change`: { to: "cloud", endpoint, bucket, region, accessKey, secretKey }, { to: "folder", path }
// or { to: "here" }, already checked by the caller. Creates the standard folder and the key if they are missing, never swaps a key that
// exists and never deletes a copy. The next backup, whoever starts it, reads the file again: nothing restarts.
export function saveDestination({ raiz, change, ambiente = process.env, casa = homedir(), agora = Date.now() }) {
  const env = currentBackupEnv(raiz, ambiente), cloud = change.to === "cloud", standard = defaultFolder(casa);
  const values = {
    BACKUP_S3_ENDPOINT: cloud ? change.endpoint : null,
    BACKUP_S3_BUCKET: cloud ? change.bucket : null,
    BACKUP_S3_CHAVE: cloud ? change.accessKey : null,
    BACKUP_S3_SEGREDO: cloud ? change.secretKey : null,
    BACKUP_S3_REGIAO: (cloud && change.region) || null,
  };
  if (!env.BACKUP_CHAVE?.trim()) values.BACKUP_CHAVE = newBackupKey();
  // In the container the folder is always /backups, which every start writes.
  if (!noDocker(ambiente)) {
    // The cloud keeps the folder already in use.
    const folder = change.to === "folder" ? change.path : (cloud && env.BACKUP_DESTINO?.trim()) || standard;
    if (folder === standard) createDefaultFolder(casa);
    // A local installation already uses the standard one without the variable, and the watchdog knows that computer may stay off for days.
    values.BACKUP_DESTINO = folder === standard && lerCliente(raiz).local === true ? null
      // With forward slashes, a Windows path with an apostrophe can be written too.
      : process.platform === "win32" ? folder.replaceAll("\\", "/") : folder;
  }
  setVariables(raiz, values);
  recordChange(raiz, agora);
  rmSync(failureMark(raiz), { force: true }); // the wait after a failure belonged to the old destination
}

const refuse = (code) => Object.assign(new Error(`backup destination refused: ${code}`), { code });

// The cloud as the person typed it, tidied up. R2 shows the address with the bucket at the end.
function cloudChange({ endpoint, bucket, region, accessKey, secretKey }) {
  const typed = Object.fromEntries(Object.entries({ endpoint, bucket, region, accessKey, secretKey }).map(([k, v]) => [k, typeof v === "string" ? v.trim() : ""]));
  if (!typed.endpoint) throw refuse("endpoint-missing");
  let url;
  try { url = new URL(typed.endpoint); } catch { throw refuse("endpoint-https"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw refuse("endpoint-https");
  if (!typed.bucket) throw refuse("bucket-missing");
  if (!typed.accessKey) throw refuse("access-key-missing");
  if (!typed.secretKey) throw refuse("secret-key-missing");
  // They go in a request header, which only takes these.
  if (![typed.accessKey, typed.secretKey].every((k) => /^[\x21-\x7e]+$/.test(k))) throw refuse("bad-keys");
  if (!/^[\w-]*$/.test(typed.region)) throw refuse("wrong-region");
  let address = (url.origin + url.pathname).replace(/\/+$/, "");
  if (address.endsWith(`/${typed.bucket}`) && address !== url.origin) address = address.slice(0, -typed.bucket.length).replace(/\/+$/, "");
  return { to: "cloud", ...typed, endpoint: address };
}

// The folder as the person typed it, if a backup can live there.
function folderChange({ path }, { raiz, casa, ambiente }) {
  const typed = typeof path === "string" ? path.trim() : "";
  if (!typed) throw refuse("folder-missing");
  if (/[\r\n\0]/.test(typed)) throw refuse("folder-bad-character");
  // On Windows "\\backups" has no disk, and would be another folder depending on where each program runs.
  if (!isAbsolute(typed) || (process.platform === "win32" && !/^([A-Za-z]:[\\/]|[\\/]{2})/.test(typed))) throw refuse("folder-incomplete");
  const folder = resolve(typed);
  let stat, real;
  try { stat = statSync(folder); real = realpathSync.native(folder); } catch (e) { throw refuse(["EACCES", "EPERM"].includes(e.code) ? "folder-not-writable" : "folder-not-found"); }
  if (!stat.isDirectory()) throw refuse("folder-is-file");
  const { estado } = configDoBackup({ BACKUP_DESTINO: folder, BRAIN_PERFIL: profileOf(raiz, ambiente) }, casa);
  const ours = [raiz, raizDoMotor(), estado].map((p) => { try { return realpathSync.native(p); } catch { return p; } });
  if (ours.some((p) => dentroDe(p, real))) throw refuse("folder-inside-revy");
  const probe = join(folder, `.revy-check-${randomUUID()}`);
  try { writeFileSync(probe, "revy", { flag: "wx" }); rmSync(probe); } catch { throw refuse("folder-not-writable"); }
  return { to: "folder", path: folder };
}

const profileOf = (raiz, ambiente) => ambiente.BRAIN_PERFIL ?? lerCliente(raiz).perfil ?? "";

// A server where nobody ever chose a folder: its daily backup doesn't run. A local installation and the container have theirs without choosing.
const neverChosen = (raiz, ambiente) => !currentBackupEnv(raiz, ambiente).BACKUP_DESTINO?.trim() && !noDocker(ambiente) && lerCliente(raiz).local !== true;

function fillInFolder({ raiz, ambiente, casa, agora }) {
  if (!neverChosen(raiz, ambiente)) return;
  createDefaultFolder(casa);
  setVariables(raiz, { BACKUP_DESTINO: defaultFolder(casa) });
  recordChange(raiz, agora);
}

// The backup command in another process: tar and pg_dump would freeze the dashboard. Ends when the copy does.
function runBackup({ raiz, ambiente }) {
  return new Promise((done) => {
    const command = ["--env-file=.env", join(raizDoMotor(), "ops", "operations", "backup.mjs"), "--raiz", raiz];
    const child = spawn(process.execPath, command, { cwd: raiz, env: ambienteComRaizes(raiz, { env: currentBackupEnv(raiz, ambiente) }), stdio: "ignore", windowsHide: true });
    child.once("error", done).once("exit", done);
    child.unref();
  });
}

// The copies this process asked for and that haven't ended, by workspace: until one has the lock, nobody else knows about it.
const asked = new Map();
const runningNow = (raiz) => runningBackup(raiz) ?? asked.get(raiz)?.[0] ?? null;

function launch({ raiz, ambiente, casa, agora, run = runBackup }) {
  const copy = { since: agora, step: "copying" };
  asked.set(raiz, [...(asked.get(raiz) ?? []), copy]);
  Promise.resolve().then(() => run({ raiz, ambiente, casa })).catch(() => {}).finally(() => {
    asked.set(raiz, asked.get(raiz).filter((c) => c !== copy));
    // Died before it could say what happened (killed, for one): without this the screen would show the previous result as if nothing had been asked.
    if (!(lastResult(raiz).lastRun?.at >= agora)) recordRun(raiz, { at: agora, reason: "other" });
  });
}

// What Settings shows. Only reads, and carries no key. `destination` is null when no backup is being made: the person has yet to choose.
export function readBackup({ raiz, ambiente = process.env, casa = homedir() }) {
  const env = currentBackupEnv(raiz, ambiente), docker = noDocker(ambiente), nuvem = configDaNuvem(env), result = lastResult(raiz);
  const { destino: folder, perfil } = configDoBackup({ BRAIN_PERFIL: profileOf(raiz, ambiente), BACKUP_DESTINO: env.BACKUP_DESTINO?.trim() || defaultFolder(casa) }, casa);
  const destination = neverChosen(raiz, ambiente) ? null : nuvem ? "cloud" : !docker && folder !== defaultFolder(casa) ? "folder" : "here";
  // An installation from before the results were kept: the newest file in the folder.
  const newest = () => {
    try {
      const { mtimeMs, size } = statSync(join(folder, listarBackups(folder, perfil)[0]));
      return { at: Math.round(mtimeMs), bytes: size };
    } catch { return null; }
  };
  const inFolder = newest(), lastGood = result.lastGood ?? inFolder, lastSent = nuvem && result.lastSent?.endpoint === nuvem.endpoint && result.lastSent.bucket === nuvem.bucket ? result.lastSent : null;
  const sent = lastSent ? true : result.lastRun || result.changedAt ? false : null;
  return {
    destination, folder, docker,
    cloud: nuvem && { endpoint: nuvem.endpoint, bucket: nuvem.bucket, region: env.BACKUP_S3_REGIAO?.trim() ?? "", sent },
    // A result from before the destination changed says nothing about the new one.
    lastGood, lastRun: result.lastRun?.at >= (result.changedAt ?? 0) ? result.lastRun : null, running: runningNow(raiz),
    inFolder: inFolder !== null, // the last good copy may be in the folder that was in use before
    // With the cloud, also when the last good copy didn't get there.
    onlyHere: destination === "here" || (destination === "cloud" && (sent === false || (sent === true && lastGood?.at > lastSent.at))),
  };
}

// `change`: { to: "cloud", endpoint, bucket, region, accessKey, secretKey }, { to: "folder", path } or { to: "here" }. Checks it, saves it
// and starts a copy, without which the new place would stay empty until the next day. Returns the new state.
export async function changeDestination({ raiz, change, ambiente = process.env, casa = homedir(), agora = Date.now(), buscar, run }) {
  let checked;
  if (change.to === "cloud") {
    checked = cloudChange(change);
    await checkCloud({ endpoint: checked.endpoint, bucket: checked.bucket, chave: checked.accessKey, segredo: checked.secretKey, regiao: checked.region || "auto" }, { buscar });
  } else if (change.to === "folder" && !noDocker(ambiente)) checked = folderChange(change, { raiz, casa, ambiente });
  else if (change.to === "here") checked = { to: "here" };
  else throw refuse("other");
  try { saveDestination({ raiz, change: checked, ambiente, casa, agora }); } catch (e) {
    throw e.code === "unsafe-value" ? refuse(e.variable === "BACKUP_DESTINO" ? "folder-bad-character" : "other") : e;
  }
  // Even with another running: that one began with the old destination, and this one waits for it.
  launch({ raiz, ambiente, casa, agora, run });
  return readBackup({ raiz, ambiente, casa });
}

// A copy now, in the background. { started: true }, or { started: false, running } if there is already one.
export function startBackup({ raiz, ambiente = process.env, casa = homedir(), agora = Date.now(), run }) {
  const running = runningNow(raiz);
  if (running) return { started: false, running };
  readKey({ raiz, ambiente });
  fillInFolder({ raiz, ambiente, casa, agora });
  launch({ raiz, ambiente, casa, agora, run });
  return { started: true };
}

// The key that opens the backups; created if there isn't one yet.
export function readKey({ raiz, ambiente = process.env }) {
  const saved = currentBackupEnv(raiz, ambiente).BACKUP_CHAVE?.trim();
  if (saved) return saved;
  const key = newBackupKey();
  setVariables(raiz, { BACKUP_CHAVE: key });
  return key;
}
