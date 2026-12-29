import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ambienteDoFilho, ambienteLivre } from "../claude-code/environment.mjs";

const FILE = fileURLToPath(new URL("./app-node.cjs", import.meta.url));
// Each way of opening a program with a clean environment prints what the child got.
const PROGRAM = `
import { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } from "node:child_process";
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? "", MINE: "1" }, node = process.execPath;
const say = "process.stdout.write([process.env.ELECTRON_RUN_AS_NODE, process.env.MINE, (process.env.NODE_OPTIONS ?? '').includes('app-node')].join())";
const out = {}, read = (c) => new Promise((ok) => { let t = ""; c.stdout.on("data", (d) => t += d); c.on("close", () => ok(t)); });
out.spawn = await read(spawn(node, ["-e", say], { env }));
out.execFile = await read(execFile(node, ["-e", say], { env }));
out.exec = await read(exec('"' + node + '" -e "' + say + '"', { env }));
out.fork = await read(fork(process.argv[2], { env, silent: true }));
out.spawnSync = spawnSync(node, ["-e", say], { env, encoding: "utf8" }).stdout;
out.execFileSync = execFileSync(node, ["-e", say], { env, encoding: "utf8" });
out.execSync = execSync('"' + node + '" -e "' + say + '"', { env, encoding: "utf8" });
out.grandchild = spawnSync(node, ["-e", "process.stdout.write(require('child_process').spawnSync(process.execPath, ['-e', process.argv[1]], { env: { PATH: process.env.PATH, MINE: 1 } }).stdout)", say], { env, encoding: "utf8" }).stdout;
out.untouched = Object.keys(env).join();
console.log(JSON.stringify(out));
`;
function run(t, load) {
  const folder = mkdtempSync(join(tmpdir(), "app node ")); t.after(() => rmSync(folder, { recursive: true, force: true }));
  // The app is not here: a copy that takes this Node for it.
  mkdirSync(join(folder, "with space")); const copy = join(folder, "with space", "app-node.cjs"); copyFileSync(FILE, copy);
  const pretend = join(folder, "pretend.cjs"); writeFileSync(pretend, `require(${JSON.stringify(copy)}).install('--require ' + ${JSON.stringify(JSON.stringify(pretend))});`);
  const p = join(folder, "p.mjs"), f = join(folder, "f.cjs"); writeFileSync(p, PROGRAM);
  writeFileSync(f, "process.stdout.write([process.env.ELECTRON_RUN_AS_NODE, process.env.MINE, (process.env.NODE_OPTIONS || '').includes('app')].join())");
  const r = spawnSync(process.execPath, [p, f], { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: `--require ${JSON.stringify(load ? pretend : copy)}`, ...(load && { ELECTRON_RUN_AS_NODE: "1" }) } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test("in the app, a Node opened with a clean environment still knows it is Node, by every way of opening it", (t) => {
  const { untouched, ...ways } = run(t, true);
  assert.equal(Object.keys(ways).length, 8);
  for (const [way, got] of Object.entries(ways)) assert.match(got, /^1,1,/, way);
  assert.equal(untouched, "PATH,SystemRoot,MINE", "the caller's own object stays as it was");
});

test("in any other Node it changes nothing", { skip: process.versions.electron && "this is the app's Node" }, (t) => {
  const { untouched, ...ways } = run(t, false);
  for (const [way, got] of Object.entries(ways)) assert.match(got, /^,1,/, way);
});

test("only the app's environment loads it, and what the person had in NODE_OPTIONS stays", () => {
  const app = { PATH: "/x", ELECTRON_RUN_AS_NODE: "1" };
  for (const f of [ambienteDoFilho, ambienteLivre]) {
    assert.match(f(app).NODE_OPTIONS, /^--require ".*app-node\.cjs"$/); assert.equal(f({ PATH: "/x" }).NODE_OPTIONS, undefined);
  }
  assert.match(ambienteLivre({ ...app, NODE_OPTIONS: "--max-old-space-size=4096" }).NODE_OPTIONS, /^--max-old-space-size=4096 --require "/);
});
