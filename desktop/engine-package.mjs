#!/usr/bin/env node
// The light update's package (update-engine.mjs): the engine's git files without tests, docs, landing, desktop and signin (the
// same cut as the factory engine, resources.mjs), plus motor.json; and its manifest, signed with the owner's Ed25519 key.
// The workflow engine-package.yml runs it for the `main` and `estavel` channels. Node's own modules only: CI installs nothing.
//
//   ENGINE_SIGNING_KEY=<pem> node desktop/engine-package.mjs --channel main --out dist [--current published-motor.json]
//     writes dist/motor-<number>-<commit>.tar.gz and dist/motor.json. With --current, when the published manifest is already
//     this version or newer, it writes nothing and prints `skip` (a slower run of an older commit never goes back).
//   node desktop/engine-package.mjs new-key | gh secret set ENGINE_SIGNING_KEY --repo gacherubini/revy-agents
//     a new key pair: the public key goes into engine-keys.mjs (beside the old ones), the secret goes only to stdout.
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dependencyHash, publicKeyOf, signManifest } from "./engine-manifest.mjs";

export const OUTSIDE_ENGINE = [/^desktop\//, /^docs\//, /^landing\//, /^signin\//, /\.test\.mjs$/, /^\.github\//];

const git = (repo, ...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();
export const engineFiles = (repo) => git(repo, "ls-files", "-z").split("\0").filter(Boolean).filter((a) => !OUTSIDE_ENGINE.some((r) => r.test(a)));

// The count of commits up to HEAD: grows on main, and the `estavel` tag sits on main's line, so both channels compare.
// A shallow clone would count only what it fetched.
export function engineNumber(repo) {
  if (git(repo, "rev-parse", "--is-shallow-repository") === "true") throw new Error("shallow clone: the engine number needs the whole history (fetch-depth: 0)");
  return Number(git(repo, "rev-list", "--count", "HEAD"));
}

// Copies the engine's files to `into` and writes its motor.json (the factory one too: the app reads `number` from it).
export function copyEngine(repo, into, extra = {}) {
  const files = engineFiles(repo);
  for (const rel of files) {
    const from = join(repo, ...rel.split("/"));
    if (!existsSync(from)) continue;
    const to = join(into, ...rel.split("/"));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  const me = { number: engineNumber(repo), commit: git(repo, "rev-parse", "HEAD"), ...extra };
  writeFileSync(join(into, "motor.json"), `${JSON.stringify(me, null, 2)}\n`);
  return { files, ...me };
}

export async function buildEnginePackage({ repo, channel, secret, out }) {
  if (!["estavel", "main"].includes(channel)) throw new Error(`unknown channel: ${channel}`);
  const staging = join(out, ".staging");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const { files, number, commit } = copyEngine(repo, staging, { channel });
    const name = `motor-${number}-${commit.slice(0, 12)}.tar.gz`, file = join(out, name);
    execFileSync("tar", ["-czf", file, "-C", staging, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    const bytes = readFileSync(file);
    const linkVersion = (await import(pathToFileURL(join(repo, "ops", "pipeline", "link", "version.mjs")).href)).LINK_VERSION;
    const manifest = signManifest({
      format: 1, channel, number, commit, date: git(repo, "log", "-1", "--format=%cI"),
      minimumApp: JSON.parse(readFileSync(join(repo, "desktop", "package.json"), "utf8")).version,
      dependencies: dependencyHash(readFileSync(join(repo, "package-lock.json"), "utf8")),
      migrations: files.filter((f) => /^ops\/common\/database\/migrations\/[^/]+\.sql$/.test(f)).map((f) => f.split("/").pop()).sort(),
      linkVersion, file: name, size: bytes.length, sha512: createHash("sha512").update(bytes).digest("base64"),
    }, secret);
    writeFileSync(join(out, "motor.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    return { manifest, file };
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

// The published manifest's text (or null): replace it only with a newer version.
export function newer(manifest, publishedText) {
  try { return !(JSON.parse(publishedText).number >= manifest.number); } catch { return true; }
}

export function addKey(text, x) {
  const keys = JSON.parse(text.match(/ENGINE_KEYS = (\[[^\]]*\])/)[1]);
  return keys.includes(x) ? text : text.replace(/ENGINE_KEYS = \[[^\]]*\]/, `ENGINE_KEYS = ${JSON.stringify([...keys, x]).replaceAll(",", ", ")}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = dirname(fileURLToPath(import.meta.url)), arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  if (process.argv[2] === "new-key") {
    const { privateKey } = generateKeyPairSync("ed25519"), keys = join(here, "engine-keys.mjs");
    writeFileSync(keys, addKey(readFileSync(keys, "utf8"), publicKeyOf(privateKey)));
    process.stderr.write(`New public key added to ${keys}. The secret one went to stdout only: keep it as the ENGINE_SIGNING_KEY secret, never in a file.\n`);
    process.stdout.write(privateKey.export({ format: "pem", type: "pkcs8" }));
  } else {
    const secret = process.env.ENGINE_SIGNING_KEY, out = arg("--out") ?? "dist", current = arg("--current");
    if (!secret) throw new Error("ENGINE_SIGNING_KEY is empty");
    mkdirSync(out, { recursive: true });
    const { manifest } = await buildEnginePackage({ repo: join(here, ".."), channel: arg("--channel"), secret, out });
    if (current && !newer(manifest, existsSync(current) ? readFileSync(current, "utf8") : null)) {
      rmSync(join(out, manifest.file), { force: true }); rmSync(join(out, "motor.json"), { force: true });
      console.log("skip");
    } else console.log(`${manifest.file} ${manifest.size}`);
  }
}
