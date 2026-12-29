// Light update: only the engine (ops, site, templates, skills), about 11 MB, instead of the whole app. The base (window, Node,
// Postgres, git, OpenClaw, node_modules) still comes by the full update (update.mjs, update-mac.mjs).
//
// Each channel has a fixed release in gacherubini/revy-releases that is never "latest": `motor-estavel` (what the owner
// released) and `motor-main` (main after its tests passed; only with "Follow main" on). It holds `motor.json` and the package
// it names. The manifest is signed with Ed25519 by a key that lives only as a GitHub Actions secret; the public keys are
// in the base (engine-keys.mjs). The app refuses a manifest without a valid signature, of the other channel, not newer than
// the engine running, or that does not fit this base (whyNotUse): then it waits for the full update.
//
// A version opens in <folder>/versions/<number>-<commit>, never inside Revy.app: first in a `.partial` folder beside it,
// renamed only after the whole package was downloaded and its sha512 matched. State in <folder>/state.json:
//   { current, previous, trying, ready, refused: [number] }  (current/previous/trying/ready: { number, commit, date, channel, folder })
// This file imitates the part of autoUpdater that criarAtualizacao uses, like update-mac.mjs. Disk, network and processes come in `io`.
import { EventEmitter } from "node:events";
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { REPO, compararVersoes, dentroDoRepo, download, hashConfere, lerVersao } from "./update-mac.mjs";

const run = promisify(execFile);

export const CHANNELS = {
  estavel: { tag: "motor-estavel", everyMs: 60 * 60_000 },
  main: { tag: "motor-main", everyMs: 10 * 60_000 },
};
const channelOf = (channel) => { if (!Object.hasOwn(CHANNELS, channel)) throw new Error(`unknown channel: ${channel}`); return CHANNELS[channel]; };
export const manifestUrl = (channel) => `${REPO}/releases/download/${channelOf(channel).tag}/motor.json`;
export const packageUrl = (channel, file) => `${REPO}/releases/download/${channelOf(channel).tag}/${file}`;

// --- the manifest and its signature (the release workflow signs with the same functions) ---
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v));
const signedBytes = (manifest) => { const { signature, ...rest } = manifest; return Buffer.from(canonical(rest)); };

export const publicKeyOf = (secret) => createPublicKey(secret).export({ format: "jwk" }).x;
export function signManifest(manifest, secretPem) {
  const { signature, ...rest } = manifest;
  return { ...rest, signature: sign(null, signedBytes(rest), createPrivateKey(secretPem)).toString("base64") };
}
function signedBy(manifest, keys) {
  const sig = Buffer.from(String(manifest.signature ?? ""), "base64");
  if (sig.length !== 64) return false;
  return keys.some((x) => { try { return verify(null, signedBytes(manifest), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }), sig); } catch { return false; } });
}

// The lockfile's packages, without the root entry (its version changes with every engine release, the dependencies do not).
export function dependencyHash(lockText) {
  const { "": _root, ...packages } = JSON.parse(String(lockText)).packages ?? {};
  return createHash("sha256").update(canonical(packages)).digest("hex");
}

const MAX_PACKAGE = 200 * 1024 * 1024;
// Checks signature first, then every field. Throws with the reason.
export function readManifest(text, { channel, keys }) {
  if (!keys.length) throw new Error("no key to check the engine package");
  let m;
  try { m = JSON.parse(String(text)); } catch { throw new Error("motor.json unreadable"); }
  if (!m || typeof m !== "object" || !signedBy(m, keys)) throw new Error("motor.json: signature not valid");
  const bad = (what) => { throw new Error(`motor.json: ${what}`); };
  if (m.format !== 1) bad(`format ${m.format}`);
  if (m.channel !== channel) bad(`channel ${m.channel}, expected ${channel}`);
  if (!Number.isSafeInteger(m.number) || m.number < 1) bad("number");
  if (!/^[0-9a-f]{40}$/.test(m.commit)) bad("commit");
  if (!lerVersao(m.minimumApp)) bad("minimumApp");
  if (!/^[0-9a-f]{64}$/.test(m.dependencies)) bad("dependencies");
  if (!Array.isArray(m.migrations) || !m.migrations.every((x) => typeof x === "string" && /^[\w.-]+\.sql$/.test(x))) bad("migrations");
  if (!Number.isSafeInteger(m.linkVersion)) bad("linkVersion");
  if (typeof m.file !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/.test(m.file) || m.file.includes("..")) bad("file");
  if (!Number.isSafeInteger(m.size) || m.size < 1 || m.size > MAX_PACKAGE) bad("size");
  if (typeof m.sha512 !== "string" || !m.sha512) bad("sha512");
  return m;
}

// Why this package cannot run on this base (then the full update brings it), or null. `base.server`: undefined when the app
// is not linked to a server; the server's LINK_VERSION when it is; null when linked but the server's is not known now.
export function whyNotUse(m, base) {
  if ((compararVersoes(base.app, m.minimumApp) ?? -1) < 0) return `needs app ${m.minimumApp} or newer, this is ${base.app}`;
  if (m.dependencies !== base.dependencies) return "the dependencies changed";
  const missing = m.migrations.filter((x) => !base.migrations.includes(x));
  if (missing.length) return `brings a new database migration (${missing.join(", ")})`;
  if (m.linkVersion !== base.linkVersion) return `LINK_VERSION ${m.linkVersion} differs from this app's ${base.linkVersion}`;
  if (base.server === null) return "linked to a server whose LINK_VERSION is not known now";
  if (base.server !== undefined && m.linkVersion !== base.server) return `LINK_VERSION ${m.linkVersion} differs from the server's ${base.server}`;
  return null;
}

// --- the updater ---
// `folder`: <userData>/motor. `channel()`: "estavel", or "main" with the owner's option on. `keys`: ENGINE_KEYS.
export function createEngineUpdater({ folder, channel, keys, io, log = () => {} }) {
  const at = new EventEmitter();
  let ready = null;
  at.acao = "reiniciar";
  at.setFeedURL = () => {};
  at.everyMs = () => channelOf(channel()).everyMs;

  at.checkForUpdates = async () => {
    const base = await io.base();
    if (!keys.length || base.number == null) { at.emit("update-not-available", {}); return; }
    const ch = channel();
    const m = readManifest(await io.fetchText(manifestUrl(ch)), { channel: ch, keys });
    const state = await io.readState();
    const running = Math.max(state.current?.number ?? 0, state.trying?.number ?? 0, base.number); // the tried one is not downloaded again while it opens
    const name = `${m.number}-${m.commit.slice(0, 12)}`, version = join(folder, "versions", name), partial = `${version}.partial`;
    const entry = { number: m.number, commit: m.commit, date: m.date, channel: ch, folder: version };
    const label = `${base.app} (${m.commit.slice(0, 7)})`; // what the pill and the tray say: the app's version and the engine's commit

    if (state.ready?.number === m.number && await io.exists(version)) { ready = entry; at.emit("update-downloaded", { version: label }); return; }
    if (m.number <= running || (state.refused ?? []).includes(m.number)) { at.emit("update-not-available", { version: String(m.number) }); return; }
    const why = whyNotUse(m, base);
    if (why) { log(`engine ${m.number}: waits for the full update (${why})`); at.emit("update-not-available", { version: String(m.number) }); return; }

    at.emit("update-available", { version: label });
    const file = join(folder, "download", m.file);
    try {
      const hash = await io.download(packageUrl(ch, m.file), file);
      if (!hashConfere(m.sha512, hash)) throw new Error(`the sha512 of ${m.file} does not match motor.json: refused`);
      await io.remove(partial);
      await io.extract(file, partial);
      await io.remove(version);
      await io.rename(partial, version);
    } catch (e) {
      await io.remove(partial).catch(() => {});
      throw e;
    } finally {
      await io.remove(file).catch(() => {});
    }
    await io.writeState({ ...(await io.readState()), ready: entry });
    ready = entry;
    log(`engine ${m.number}: downloaded to ${version}`);
    at.emit("update-downloaded", { version: label });
  };

  // The next opening tries it (openingChoice). Quitting without Restart does the same, without restarting.
  at.markForNextOpening = async () => {
    if (!ready) throw new Error("nothing downloaded");
    await io.writeState(markTrying(await io.readState()));
  };
  at.quitAndInstall = async () => { await at.markForNextOpening(); io.restart(); };
  return at;
}

// --- applying, confirming and going back: how state.json moves ---
// A light package never brings a migration (whyNotUse), so going back to the version before never meets a newer database.
const without = (o, ...keys) => { const c = { ...o }; for (const k of keys) delete c[k]; return c; };
const short = (x) => x?.commit?.slice(0, 7) ?? null;

// Restart clicked, or the app quit with one ready: the next opening tries it.
export function markTrying(state) {
  return state.ready ? { ...without(state, "ready"), trying: { ...state.ready, attempted: false } } : state;
}

// On opening, before the engine starts: which engine runs (null: the one that came with the app) and the new state, to save first.
// A try is marked attempted before it runs, so a try that never confirmed (failed, hung, the app closed) is undone on the next
// opening: back to the version before, the tried one refused for good, and `back` says so to this opening only.
export function openingChoice(state, exists) {
  const s = without(state, "back"), t = s.trying;
  if (t && !t.attempted && exists(t.folder)) return { state: { ...s, trying: { ...t, attempted: true } }, engine: t.folder, back: null };
  const base = t ? { ...without(s, "trying"), refused: [...new Set([...(s.refused ?? []), t.number])] } : s;
  const current = base.current && exists(base.current.folder) ? base.current : null;
  const back = t ? { version: short(t), previous: short(current) } : null;
  return { state: { ...(current ? base : without(base, "current")), ...(back && { back }) }, engine: current?.folder ?? null, back };
}

// Opened and answered in time: the try becomes current, and the one before becomes previous.
export function confirmTrying(state) {
  if (!state.trying?.attempted) return state;
  const { attempted, ...current } = state.trying;
  return { ...without(state, "trying"), current, ...(state.current && { previous: state.current }) };
}

// After a full update: downloaded versions not newer than its engine leave (it already brings them).
export function afterFullUpdate(state, factoryNumber) {
  const old = (k) => state[k] && state[k].number <= factoryNumber;
  return without(state, ...["current", "previous", "ready", "trying"].filter(old));
}

// The owner's "Back to released on restart": main's versions leave the state (their folders go on the next good opening) and the
// newest released one on disk becomes current; none, and the engine that came with the app runs.
export function backToReleased(state) {
  const main = ["current", "previous", "ready", "trying"].filter((k) => state[k] && state[k].channel !== "estavel");
  if (!main.length) return state;
  const released = [state.current, state.previous].filter((x) => x?.channel === "estavel").sort((a, b) => b.number - a.number)[0];
  return { ...without(state, "current", "previous", "ready", "trying"), ...(released && { current: released }) };
}

// Version folders that may leave: all but the current, the previous and the ready or tried one. A `.partial` is being opened.
export function foldersToRemove(names, state) {
  const keep = new Set([state.current, state.previous, state.ready, state.trying].filter(Boolean).map((x) => x.folder.split(/[\\/]/).pop()));
  return names.filter((n) => !keep.has(n) && !n.endsWith(".partial"));
}

// The database backup before applying: banco-<when>.dump in <folder>/backups, the newest 3 stay.
export const backupName = (when) => `banco-${when.toISOString().slice(0, 19).replaceAll(":", "-")}.dump`;
export const backupsToRemove = (names, keep = 3) => names.filter((n) => /^banco-[\dT-]+\.dump$/.test(n)).sort().reverse().slice(keep);
// With the database up. For recovering by hand (pg_restore): going back never needs it.
export async function backupDatabase({ pgDump, url, folder, when = new Date() }) {
  if (!url) throw new Error("no database address for the backup");
  await mkdir(folder, { recursive: true });
  const file = join(folder, backupName(when)), partial = `${file}.partial`;
  try { await run(pgDump, ["-Fc", "-f", partial, "--dbname", url]); await rename(partial, file); }
  finally { await rm(partial, { force: true }); }
  for (const n of backupsToRemove(await readdir(folder))) await rm(join(folder, n), { force: true });
  return file;
}

// --- disk, network and processes, for real ---
// `factory`: the engine that came with the base. `server()`: undefined when not linked to a server; true when the Developer is
// connected to it (then the server speaks this app's LINK_VERSION); false when linked but not connected now.
export function engineIo({ factory, folder, app, server = () => undefined, restart }) {
  const stateFile = join(folder, "state.json");
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "/usr/bin/tar";
  return {
    async fetchText(url) {
      if (!dentroDoRepo(url)) throw new Error(`address refused: ${url}`);
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(`motor.json: ${r.status}`);
      const text = await r.text();
      if (text.length > 64 * 1024) throw new Error("motor.json too big");
      return text;
    },
    async download(url, file) {
      if (!dentroDoRepo(url)) throw new Error(`address refused: ${url}`);
      await mkdir(join(file, ".."), { recursive: true });
      return download(url, file);
    },
    async extract(file, into) { await mkdir(into, { recursive: true }); await run(tar, ["-xzf", file, "-C", into]); },
    remove: (p) => rm(p, { recursive: true, force: true }),
    rename: (a, b) => rename(a, b),
    exists: async (p) => existsSync(p),
    async readState() { try { return JSON.parse(await readFile(stateFile, "utf8")); } catch { return {}; } },
    async writeState(s) {
      await mkdir(folder, { recursive: true });
      await writeFile(`${stateFile}.tmp`, `${JSON.stringify(s, null, 2)}\n`);
      await rename(`${stateFile}.tmp`, stateFile);
    },
    async base() {
      const linkVersion = (await import(pathToFileURL(join(factory, "ops", "pipeline", "link", "version.mjs")).href)).LINK_VERSION;
      let number = null;
      try { number = JSON.parse(await readFile(join(factory, "motor.json"), "utf8")).number ?? null; } catch { /* a base without it takes no light update */ }
      const linked = server();
      return {
        app, number,
        dependencies: dependencyHash(await readFile(join(factory, "package-lock.json"), "utf8")),
        migrations: (await readdir(join(factory, "ops", "common", "database", "migrations"))).filter((f) => f.endsWith(".sql")).sort(),
        linkVersion,
        server: linked === undefined ? undefined : linked ? linkVersion : null,
      };
    },
    restart,
  };
}
