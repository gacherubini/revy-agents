import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { addKey, buildEnginePackage, engineNumber, newer } from "./engine-package.mjs";
import { dependencyHash, publicKeyOf } from "./engine-manifest.mjs";
import { readManifest } from "./update-engine.mjs";

const LOCK = JSON.stringify({ name: "brain", lockfileVersion: 3, packages: { "": { version: "1.0.0" }, "node_modules/pg": { version: "8.0.0" } } });

function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "revy-pacote-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    "package.json": "{}", "package-lock.json": LOCK, "desktop/package.json": JSON.stringify({ version: "0.7.0" }),
    "ops/pipeline/link/version.mjs": "export const LINK_VERSION = 2;\n", "ops/common/database/migrations/001-conversas.sql": "",
    "ops/x.mjs": "export {};\n", "ops/x.test.mjs": "", "site/server/server.mjs": "", "docs/a.md": "", "landing/i.html": "", "signin/w.js": "", ".github/workflows/t.yml": "",
  };
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); }
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q"); git("-c", "user.name=t", "-c", "user.email=t@t", "add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "two", "--allow-empty");
  return { dir, git };
}

test("package: the engine without tests, docs, landing, desktop or signin, with a manifest the app accepts", async (t) => {
  const { dir, git } = repo(t), out = join(dir, "dist");
  const { privateKey } = generateKeyPairSync("ed25519"), secret = privateKey.export({ format: "pem", type: "pkcs8" });
  const { manifest, file } = await buildEnginePackage({ repo: dir, channel: "main", secret, out });
  const m = readManifest(readFileSync(join(out, "motor.json"), "utf8"), { channel: "main", keys: [publicKeyOf(privateKey)] });
  assert.deepEqual(m, manifest);
  const commit = git("rev-parse", "HEAD");
  assert.equal(m.number, 2, "the count of commits: main's and the released tag's grow on the same line");
  assert.equal(m.commit, commit);
  assert.equal(m.file, `motor-2-${commit.slice(0, 12)}.tar.gz`);
  assert.equal(file, join(out, m.file));
  assert.equal(m.minimumApp, "0.7.0");
  assert.equal(m.dependencies, dependencyHash(LOCK));
  assert.deepEqual(m.migrations, ["001-conversas.sql"]);
  assert.equal(m.linkVersion, 2);
  const bytes = readFileSync(file);
  assert.equal(m.size, bytes.length);
  assert.equal(m.sha512, createHash("sha512").update(bytes).digest("base64"));
  const inside = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).split("\n").filter(Boolean).map((x) => x.replace(/^\.\//, "")).filter((x) => x && !x.endsWith("/")).sort();
  assert.deepEqual(inside, ["motor.json", "ops/common/database/migrations/001-conversas.sql", "ops/pipeline/link/version.mjs", "ops/x.mjs", "package-lock.json", "package.json", "site/server/server.mjs"]);
});

test("package: refuses a shallow clone, whose count would go backwards", (t) => {
  const { dir } = repo(t), copy = join(dir, "raso");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${dir}`, copy]);
  assert.equal(engineNumber(dir), 2);
  assert.throws(() => engineNumber(copy), /shallow/);
});

test("publishing: only a version newer than the published one replaces it", () => {
  assert.equal(newer({ number: 5 }, null), true);
  assert.equal(newer({ number: 5 }, "not json"), true);
  assert.equal(newer({ number: 5 }, JSON.stringify({ number: 4 })), true);
  assert.equal(newer({ number: 5 }, JSON.stringify({ number: 5 })), false);
  assert.equal(newer({ number: 5 }, JSON.stringify({ number: 9 })), false);
});

test("new key: the public one joins the list beside the old ones, once", () => {
  const text = "// keys\nexport const ENGINE_KEYS = [];\n";
  const one = addKey(text, "AAA");
  assert.equal(one, '// keys\nexport const ENGINE_KEYS = ["AAA"];\n');
  assert.equal(addKey(one, "BBB"), '// keys\nexport const ENGINE_KEYS = ["AAA", "BBB"];\n');
  assert.equal(addKey(one, "AAA"), one);
});

test("the Release workflow calls engine-package after moving estavel", () => {
  const release = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(release, /uses: \.\/\.github\/workflows\/engine-package\.yml/);
  assert.match(release, /channel: estavel/);
  assert.match(release, /secrets: inherit/);
  assert.match(release, /needs: release/);
  assert.match(release, /moved=true/);
});
