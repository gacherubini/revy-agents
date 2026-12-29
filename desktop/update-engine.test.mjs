import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHANNELS, createEngineUpdater, dependencyHash, engineIo, manifestUrl, packageUrl, publicKeyOf, readManifest, signManifest, whyNotUse,
} from "./update-engine.mjs";

const pair = () => { const { privateKey } = generateKeyPairSync("ed25519"); return { secret: privateKey.export({ format: "pem", type: "pkcs8" }), public: publicKeyOf(privateKey) }; };
const OWNER = pair(), STRANGER = pair();
const PACKAGE = Buffer.from("the engine, compressed"), SHA = createHash("sha512").update(PACKAGE).digest("base64");
const DEPS = dependencyHash(JSON.stringify({ name: "brain", lockfileVersion: 3, packages: { "": { version: "1.0.0" }, "node_modules/pg": { version: "8.0.0" } } }));
const unsigned = (o = {}) => ({
  format: 1, channel: "estavel", number: 120, commit: "a".repeat(40), date: "2026-12-29T20:00:00.000Z", minimumApp: "0.7.0",
  dependencies: DEPS, migrations: ["001-conversas.sql"], linkVersion: 1, file: "motor-120.tar.gz", size: PACKAGE.length, sha512: SHA, ...o,
});
const signed = (o, key = OWNER.secret) => JSON.stringify(signManifest(unsigned(o), key));
const BASE = { app: "0.7.0", number: 100, dependencies: DEPS, migrations: ["001-conversas.sql", "002-whatsapp-copiado.sql"], linkVersion: 1 };

test("manifest: signed by the owner's key passes; another key, no signature or a changed field, refused", () => {
  const keys = [OWNER.public];
  assert.equal(readManifest(signed(), { channel: "estavel", keys }).number, 120);
  assert.throws(() => readManifest(signed({}, STRANGER.secret), { channel: "estavel", keys }), /signature/);
  assert.throws(() => readManifest(JSON.stringify(unsigned()), { channel: "estavel", keys }), /signature/);
  const changed = JSON.parse(signed()); changed.sha512 = createHash("sha512").update("other").digest("base64");
  assert.throws(() => readManifest(JSON.stringify(changed), { channel: "estavel", keys }), /signature/);
  assert.throws(() => readManifest(signed(), { channel: "estavel", keys: [] }), /no key/);
  assert.equal(readManifest(signed(), { channel: "estavel", keys: [STRANGER.public, OWNER.public] }).number, 120, "rotating: either listed key");
});

test("manifest: the main channel's one is refused on the public channel, and a loose file name is required", () => {
  const keys = [OWNER.public];
  assert.throws(() => readManifest(signed({ channel: "main" }), { channel: "estavel", keys }), /channel/);
  for (const file of ["../motor.tar.gz", "a/b.tar.gz", "https://evil.example/motor.tar.gz", "motor.zip"]) assert.throws(() => readManifest(signed({ file }), { channel: "estavel", keys }), /file/, file);
  assert.throws(() => readManifest("not json", { channel: "estavel", keys }), /unreadable/);
  assert.throws(() => readManifest(signed({ number: 0 }), { channel: "estavel", keys }), /number/);
});

test("addresses: each channel's fixed release in the installers repository", () => {
  assert.equal(manifestUrl("estavel"), "https://github.com/gacherubini/revy-releases/releases/download/motor-estavel/motor.json");
  assert.equal(manifestUrl("main"), "https://github.com/gacherubini/revy-releases/releases/download/motor-main/motor.json");
  assert.equal(packageUrl("main", "motor-7.tar.gz"), "https://github.com/gacherubini/revy-releases/releases/download/motor-main/motor-7.tar.gz");
  assert.throws(() => manifestUrl("outro"), /channel/);
  assert.equal(CHANNELS.estavel.everyMs, 60 * 60_000, "public: within an hour of Release");
  assert.equal(CHANNELS.main.everyMs, 10 * 60_000);
});

test("dependencies: only the packages count, not the engine's own version", () => {
  const lock = (v, pg) => JSON.stringify({ name: "brain", version: v, packages: { "": { version: v }, "node_modules/pg": { version: pg } } });
  assert.equal(dependencyHash(lock("1.0.0", "8.0.0")), dependencyHash(lock("1.0.1", "8.0.0")));
  assert.notEqual(dependencyHash(lock("1.0.0", "8.0.0")), dependencyHash(lock("1.0.0", "8.0.1")));
});

test("compatibility: each reason sends it to the full update", () => {
  const m = unsigned();
  assert.equal(whyNotUse(m, BASE), null);
  assert.equal(whyNotUse(m, { ...BASE, app: "0.7.1" }), null);
  assert.match(whyNotUse(m, { ...BASE, app: "0.6.9" }), /0\.7\.0/);
  assert.match(whyNotUse(m, { ...BASE, dependencies: "b".repeat(64) }), /dependencies/);
  assert.match(whyNotUse(unsigned({ migrations: ["001-conversas.sql", "050-nova.sql"] }), BASE), /050-nova\.sql/);
  assert.match(whyNotUse(m, { ...BASE, linkVersion: 2 }), /LINK_VERSION/);
  assert.equal(whyNotUse(m, { ...BASE, server: 1 }), null, "connected to a server that speaks the same link");
  assert.match(whyNotUse(m, { ...BASE, server: 2 }), /server/);
  assert.match(whyNotUse(m, { ...BASE, server: null }), /server/, "linked to a server it cannot reach: waits");
});

// Fake disk and network. `paths`: what exists; `done`: what ran, in order.
function fakeIo({ manifest = signed(), content = PACKAGE, state = {}, base = BASE, failDownload = false } = {}) {
  const io = {
    asked: [], done: [], paths: new Set(), state: structuredClone(state), restarted: false,
    async fetchText(url) { io.asked.push(url); return manifest; },
    async download(url, file) { io.asked.push(url); io.done.push(`download ${file}`); if (failDownload) throw new Error("download: cut short"); io.paths.add(file); return createHash("sha512").update(content).digest("base64"); },
    async extract(file, folder) { io.done.push(`extract ${folder}`); io.paths.add(folder); },
    async remove(p) { io.done.push(`remove ${p}`); for (const x of io.paths) if (x === p || x.startsWith(`${p}/`)) io.paths.delete(x); },
    async rename(a, b) { io.done.push(`rename ${a} ${b}`); io.paths.delete(a); io.paths.add(b); },
    async exists(p) { return io.paths.has(p); },
    async readState() { return structuredClone(io.state); },
    async writeState(s) { io.state = structuredClone(s); },
    async base() { return base; },
    restart() { io.restarted = true; },
  };
  return io;
}
const FOLDER = "/data/motor";
const make = (io, { channel = () => "estavel", keys = [OWNER.public], lines = [] } = {}) => createEngineUpdater({ folder: FOLDER, channel, keys, io, log: (l) => lines.push(l) });
const VERSION = `${FOLDER}/versions/120-aaaaaaaaaaaa`;

test("updater: downloads, checks the hash, opens it beside its folder and only then names it; the pill gets the usual event", async () => {
  const io = fakeIo(), at = make(io), events = [];
  at.on("update-available", (i) => events.push(`available ${i.version}`));
  at.on("update-downloaded", (i) => events.push(`downloaded ${i.version}`));
  await at.checkForUpdates();
  assert.deepEqual(io.asked, [manifestUrl("estavel"), packageUrl("estavel", "motor-120.tar.gz")]);
  assert.deepEqual(events, ["available 0.7.0 (aaaaaaa)", "downloaded 0.7.0 (aaaaaaa)"]);
  assert.ok(io.paths.has(VERSION));
  assert.ok(io.done.indexOf(`extract ${VERSION}.partial`) < io.done.indexOf(`rename ${VERSION}.partial ${VERSION}`));
  assert.ok(!io.paths.has(`${FOLDER}/download/motor-120.tar.gz`), "the downloaded file leaves");
  assert.deepEqual(io.state.ready, { number: 120, commit: "a".repeat(40), channel: "estavel", folder: VERSION });
  assert.equal(at.acao, "reiniciar");
  await at.quitAndInstall();
  assert.equal(io.restarted, true);
});

test("updater: same or older version than the one running, or one that already failed, is not downloaded", async () => {
  for (const [state, base] of [
    [{}, { ...BASE, number: 120 }],
    [{}, { ...BASE, number: 130 }],
    [{ current: { number: 125 } }, BASE],
    [{ refused: [120] }, BASE],
  ]) {
    const io = fakeIo({ state, base }), at = make(io); let none = false;
    at.on("update-not-available", () => { none = true; });
    await at.checkForUpdates();
    assert.equal(none, true, JSON.stringify(state));
    assert.deepEqual(io.asked, [manifestUrl("estavel")]);
  }
});

test("updater: a changed package is refused and nothing becomes a version", async () => {
  const io = fakeIo({ content: Buffer.from("changed on the way") }), at = make(io); let ready = false;
  at.on("update-downloaded", () => { ready = true; });
  await assert.rejects(at.checkForUpdates(), /sha512/);
  assert.equal(ready, false);
  assert.ok(!io.done.some((d) => d.startsWith("extract")));
  assert.deepEqual([...io.paths], []);
  assert.equal(io.state.ready, undefined);
  await assert.rejects(at.quitAndInstall(), /nothing downloaded/);
});

test("updater: a manifest signed by someone else is refused before downloading", async () => {
  const io = fakeIo({ manifest: signed({}, STRANGER.secret) }), at = make(io);
  await assert.rejects(at.checkForUpdates(), /signature/);
  assert.deepEqual(io.asked, [manifestUrl("estavel")]);
});

test("updater: a download cut short leaves no half version", async () => {
  const io = fakeIo({ failDownload: true }), at = make(io);
  await assert.rejects(at.checkForUpdates(), /cut short/);
  assert.deepEqual([...io.paths], []);
  assert.ok(!io.done.some((d) => d.startsWith("extract")));
  assert.equal(io.state.ready, undefined);
});

test("updater: incompatible with this app, does not download and says why in the log", async () => {
  const lines = [], io = fakeIo({ base: { ...BASE, app: "0.6.3" } }), at = make(io, { lines }); let none = false;
  at.on("update-not-available", () => { none = true; });
  await at.checkForUpdates();
  assert.equal(none, true);
  assert.deepEqual(io.asked, [manifestUrl("estavel")]);
  assert.ok(lines.some((l) => /engine 120: waits for the full update \(.*0\.7\.0/.test(l)), lines.join("\n"));
});

test("updater: without keys or without a numbered factory engine, it stays off and asks nothing", async () => {
  for (const [keys, base] of [[[], BASE], [[OWNER.public], { ...BASE, number: null }]]) {
    const io = fakeIo({ base }), at = make(io, { keys }); let none = false;
    at.on("update-not-available", () => { none = true; });
    await at.checkForUpdates();
    assert.equal(none, true);
    assert.deepEqual(io.asked, []);
  }
});

test("updater: the public never reads main; following main reads main's release and checks sooner", async () => {
  let follow = false;
  const io = fakeIo({ manifest: signed({ channel: "main" }) }), at = make(io, { channel: () => (follow ? "main" : "estavel") });
  await assert.rejects(at.checkForUpdates(), /channel/, "main's manifest served on the public release");
  assert.deepEqual(io.asked, [manifestUrl("estavel")]);
  assert.equal(at.everyMs(), 60 * 60_000);
  follow = true; io.asked.length = 0;
  await at.checkForUpdates();
  assert.equal(io.asked[0], manifestUrl("main"));
  assert.equal(at.everyMs(), 10 * 60_000);
});

test("updater: already downloaded, says it is ready again without downloading", async () => {
  const io = fakeIo({ state: { ready: { number: 120, commit: "a".repeat(40), channel: "estavel", folder: VERSION } } }), at = make(io), events = [];
  io.paths.add(VERSION);
  at.on("update-downloaded", (i) => events.push(i.version));
  await at.checkForUpdates();
  assert.deepEqual(events, ["0.7.0 (aaaaaaa)"]);
  assert.deepEqual(io.asked, [manifestUrl("estavel")]);
});

test("engineIo: reads the base from the factory engine; linked to a server it only knows its link when connected", async (t) => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const motor = mkdtempSync(join(tmpdir(), "revy-motor-")); t.after(() => rmSync(motor, { recursive: true, force: true }));
  mkdirSync(join(motor, "ops", "common", "database", "migrations"), { recursive: true });
  mkdirSync(join(motor, "ops", "pipeline", "link"), { recursive: true });
  writeFileSync(join(motor, "ops", "common", "database", "migrations", "001-conversas.sql"), "");
  writeFileSync(join(motor, "ops", "pipeline", "link", "version.mjs"), "export const LINK_VERSION = 3;\n");
  writeFileSync(join(motor, "package-lock.json"), JSON.stringify({ packages: { "": {}, "node_modules/pg": { version: "8.0.0" } } }));
  let link;
  const io = engineIo({ factory: motor, folder: join(motor, "dados"), app: "0.7.0", server: () => link, restart: () => {} });
  assert.deepEqual(await io.base(), { app: "0.7.0", number: null, dependencies: dependencyHash(JSON.stringify({ packages: { "": {}, "node_modules/pg": { version: "8.0.0" } } })), migrations: ["001-conversas.sql"], linkVersion: 3, server: undefined });
  writeFileSync(join(motor, "motor.json"), JSON.stringify({ number: 99, commit: "b".repeat(40) }));
  link = true; assert.equal((await io.base()).server, 3);
  link = false; assert.equal((await io.base()).server, null);
  assert.equal((await io.base()).number, 99);
  await io.writeState({ ready: { number: 1 } });
  assert.deepEqual(await io.readState(), { ready: { number: 1 } });
  await assert.rejects(io.fetchText("https://evil.example/motor.json"), /refused/);
});
