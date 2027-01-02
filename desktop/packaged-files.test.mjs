// What the app loads has to be inside the installer: a file missing from `build.files` works from this folder, and the installed app does not even open.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, matchesGlob, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { developerStarts } from "./developer-starts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), { main, build } = JSON.parse(readFileSync(join(HERE, "package.json"), "utf8"));
const packed = (file) => build.files.reduce((is, glob) => (glob.startsWith("!") ? is && !matchesGlob(file, glob.slice(1)) : is || matchesGlob(file, glob)), false);

test("every file the app loads goes into the installer", () => {
  const seen = new Set(), walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, path] of readFileSync(join(HERE, file), "utf8").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) walk(relative(HERE, join(HERE, dirname(file), path)).replaceAll("\\", "/"));
  };
  walk(main);
  // The files beside main.mjs that it names without importing: the preload script, the icon.
  for (const [, name] of readFileSync(join(HERE, main), "utf8").matchAll(/["'](?:\.\/)?([\w-]+\.(?:mjs|cjs|js|png))["']/g)) if (existsSync(join(HERE, name))) seen.add(name);
  assert.ok(seen.size > 10 && seen.has("preload.cjs"), [...seen].join(" "));
  assert.deepEqual([...seen].filter((f) => !packed(f)), []);
});

// The proofs of the installed app run this check on the app's own engine; here, that the check tells the two apart.
// The one of the installer first, where it was built (desktop-release.yml), then this repository's.
const motor = [join(HERE, "recursos", "motor"), join(HERE, "..")].find((p) => existsSync(join(p, "node_modules")));
test("developerStarts: the program opens from the engine, and a missing one is not taken for good", { timeout: 60_000, skip: !motor && "no engine with its dependencies" }, async () => {
  assert.deepEqual([...new Set(await developerStarts({ node: process.execPath, motor }))], ["Bearer a-key"]);
  await assert.rejects(developerStarts({ node: process.execPath, motor: HERE }), /did not start/);
});

// The server and the app run the same engine. With an older Claude Code in the app, `opus` was the model before the one of the server.
test("the app brings the same Claude Code version as the engine", () => {
  const read = (...path) => JSON.parse(readFileSync(join(HERE, ...path), "utf8"));
  assert.equal(read("package.json").revy.claudeCode, read("..", "package.json").brain.claudeCode);
});

// The Mac's hardened signature closes the microphone to an app that doesn't declare it: no question, no error, only silence.
test("the Mac app declares the microphone, and asks the system for it", () => {
  for (const key of ["entitlements", "entitlementsInherit"]) assert.match(readFileSync(join(HERE, build.mac[key]), "utf8"), /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/, key);
  assert.ok(build.mac.extendInfo.NSMicrophoneUsageDescription);
  assert.match(readFileSync(join(HERE, main), "utf8"), /askForMediaAccess\("microphone"\)/);
});
