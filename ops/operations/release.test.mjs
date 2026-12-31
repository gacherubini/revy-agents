// The Release button's decision: real git repos, with GitHub's answer about the tests faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";
import { release } from "./release.mjs";

const ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
const run = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env: ENV, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

// origin with main: c1 (desktop-v1.0.0) → c2 → c3; a clone of it, as the workflow's checkout.
function repo(t) {
  const base = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const origin = join(base, "origin"), work = join(base, "work");
  mkdirSync(origin);
  const commit = (files, msg) => {
    for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(origin, f)), { recursive: true }); writeFileSync(join(origin, f), text); }
    run(origin, "add", "-A"); run(origin, "commit", "-qm", msg);
    return run(origin, "rev-parse", "HEAD");
  };
  run(origin, "init", "-q", "-b", "main");
  const c1 = commit({ "desktop/package.json": '{ "version": "1.0.0" }\n', "package.json": "{}\n", "site/a.mjs": "1\n" }, "c1");
  run(origin, "tag", "desktop-v1.0.0");
  const c2 = commit({ "site/a.mjs": "2\n" }, "c2");
  const c3 = commit({ "site/a.mjs": "3\n" }, "c3");
  const clone = () => { rmSync(work, { recursive: true, force: true }); run(base, "clone", "-q", origin, work); };
  clone();
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: work, env: ENV, encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  return { origin, c1, c2, c3, commit, clone, git, tag: (name, sha) => { run(origin, "tag", "-f", name, sha); clone(); } };
}

// GitHub's answer for `gh run list` of the tests workflow: one run per sha.
const ghWith = (runs) => (args) => {
  const sha = args[args.indexOf("--commit") + 1];
  return (runs[sha] ? [runs[sha]] : []).map((r) => ({ headSha: sha, event: "push", ...r }));
};
const GREEN = { status: "completed", conclusion: "success" };
const allGreen = (r) => ghWith({ [r.c1]: GREEN, [r.c2]: GREEN, [r.c3]: GREEN });
const MAIN = "refs/heads/main";
// The current app version is published in the releases repository, unless the test says otherwise.
const rel = (o) => release({ published: () => true, ...o });

test("no estavel yet: the head of main with green tests creates it, without a new app", (t) => {
  const r = repo(t);
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "" });
  assert.deepEqual(d, { action: "move-tag", sha: r.c3, previous: null, appVersion: "1.0.0" });
});

test("a newer commit of main moves estavel; a typed short id works", (t) => {
  const r = repo(t);
  r.tag("estavel", r.c1);
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: r.c2.slice(0, 8) });
  assert.equal(d.action, "move-tag");
  assert.equal(d.sha, r.c2);
  assert.equal(d.previous, r.c1);
});

test("Release started from another branch is refused", (t) => {
  const r = repo(t);
  const d = rel({ git: r.git, gh: allGreen(r), ref: "refs/heads/feature", commit: "" });
  assert.equal(d.action, "refuse");
  assert.match(d.reason, /main/);
});

test("a commit that isn't on main is refused", (t) => {
  const r = repo(t);
  run(r.origin, "checkout", "-qb", "feature", r.c2);
  const other = r.commit({ "site/b.mjs": "x\n" }, "other");
  run(r.origin, "checkout", "-q", "main"); r.clone();
  const d = rel({ git: r.git, gh: ghWith({ [other]: GREEN }), ref: MAIN, commit: other });
  assert.equal(d.action, "refuse");
  assert.match(d.reason, /not on main/);
});

test("an unknown or malformed commit is refused", (t) => {
  const r = repo(t);
  assert.match(rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "abcdef12" }).reason, /not found/);
  assert.match(rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "--all" }).reason, /commit id/);
});

test("failed, running and missing tests are refused, each with its own reason", (t) => {
  const r = repo(t);
  const reason = (runs) => {
    const d = rel({ git: r.git, gh: ghWith(runs), ref: MAIN, commit: r.c3 });
    assert.equal(d.action, "refuse");
    return d.reason;
  };
  const failed = reason({ [r.c3]: { status: "completed", conclusion: "failure" } });
  const running = reason({ [r.c3]: { status: "in_progress", conclusion: "" } });
  const missing = reason({});
  assert.match(failed, /failed/);
  assert.match(running, /still running/);
  assert.match(missing, /no finished test run/);
});

test("a test run from a pull request doesn't count", (t) => {
  const r = repo(t);
  const gh = (args) => ghWith({ [r.c3]: GREEN })(args).map((x) => ({ ...x, event: "pull_request" }));
  assert.match(rel({ git: r.git, gh, ref: MAIN, commit: r.c3 }).reason, /no finished test run/);
});

test("a green rerun after a failed run counts", (t) => {
  const r = repo(t);
  const gh = () => [{ headSha: r.c3, event: "push", status: "completed", conclusion: "failure" }, { headSha: r.c3, event: "workflow_dispatch", ...GREEN }];
  assert.equal(rel({ git: r.git, gh, ref: MAIN, commit: r.c3 }).action, "move-tag");
});

test("the commit already public says so and changes nothing", (t) => {
  const r = repo(t);
  r.tag("estavel", r.c3);
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "" });
  assert.equal(d.action, "already-released");
  assert.equal(d.sha, r.c3);
});

test("a commit older than the public version is refused", (t) => {
  const r = repo(t);
  r.tag("estavel", r.c3);
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: r.c2 });
  assert.equal(d.action, "refuse");
  assert.match(d.reason, /older than or apart from the public version/);
});

test("a commit apart from the public version is refused", (t) => {
  const r = repo(t);
  run(r.origin, "checkout", "-qb", "side", r.c1);
  const side = r.commit({ "site/b.mjs": "x\n" }, "side");
  run(r.origin, "checkout", "-q", "main");
  r.tag("estavel", side);
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: r.c3 });
  assert.equal(d.action, "refuse");
  assert.match(d.reason, /apart from the public version/);
});

for (const [what, files] of [["desktop/", { "desktop/main.mjs": "x\n" }], ["package.json", { "package.json": '{ "a": 1 }\n' }], ["package-lock.json", { "package-lock.json": "{}\n" }]]) {
  test(`a change in ${what} since the last published app takes the app path`, (t) => {
    const r = repo(t);
    r.commit(files, "app"); r.clone();
    const d = rel({ git: r.git, gh: ghWith({ [r.git("rev-parse", "origin/main")]: GREEN }), ref: MAIN, commit: "" });
    assert.equal(d.action, "release-app-then-move-tag");
    assert.equal(d.appVersion, "1.0.0");
  });
}

test("no tag for the current app version takes the app path", (t) => {
  const r = repo(t);
  run(r.origin, "tag", "-d", "desktop-v1.0.0"); r.clone();
  assert.equal(rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "" }).action, "release-app-then-move-tag");
});

test("a published app that changed gets the next patch version through a bump", (t) => {
  const r = repo(t);
  r.commit({ "desktop/main.mjs": "x\n" }, "app"); r.clone();
  const d = rel({ git: r.git, gh: ghWith({ [r.git("rev-parse", "origin/main")]: GREEN }), ref: MAIN, commit: "" });
  assert.deepEqual([d.action, d.version, d.bump], ["release-app-then-move-tag", "1.0.1", true]);
});

test("an app version not published yet is reused, without a new bump", (t) => {
  const r = repo(t);
  const asked = [];
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "", published: (v) => { asked.push(v); return false; } });
  assert.deepEqual([d.action, d.version, d.bump], ["release-app-then-move-tag", "1.0.0", false]);
  assert.deepEqual(asked, ["1.0.0"]);
});

test("when GitHub can't say whether the app version is published, nothing moves", (t) => {
  const r = repo(t);
  const d = rel({ git: r.git, gh: allGreen(r), ref: MAIN, commit: "", published: () => null });
  assert.equal(d.action, "refuse");
  assert.match(d.reason, /whether the desktop app 1\.0\.0 is published/);
});

test("a cancelled test run and a failed lookup of the runs say so, not 'failed'", (t) => {
  const r = repo(t);
  const cancelled = rel({ git: r.git, gh: ghWith({ [r.c3]: { status: "completed", conclusion: "cancelled" } }), ref: MAIN, commit: r.c3 });
  assert.match(cancelled.reason, /cancelled/);
  const lookup = rel({ git: r.git, gh: () => null, ref: MAIN, commit: r.c3 });
  assert.match(lookup.reason, /Couldn't read the test runs/);
});

test("the Release workflow starts only by hand and presses queue", () => {
  const text = readFileSync(join(raizDoMotor(), ".github", "workflows", "release.yml"), "utf8");
  const triggers = text.split(/^on:\n/m)[1].split(/^\S/m)[0];
  assert.deepEqual(triggers.match(/^  \w+/gm), ["  workflow_dispatch"]);
  assert.match(text, /^concurrency:\n  group: release\n  cancel-in-progress: false$/m);
});

test("after estavel moves, Release publishes the public site from the released commit, with only its two secrets", () => {
  const dir = join(raizDoMotor(), ".github", "workflows");
  const text = readFileSync(join(dir, "release.yml"), "utf8");
  const job = (name) => text.split(new RegExp(`^  ${name}:\\n`, "m"))[1]?.split(/^  \S/m)[0] ?? "";
  const release = job("release");
  assert.match(release, /^      sha: \$\{\{ steps\.app\.outputs\.sha \|\| steps\.decide\.outputs\.sha \}\}$/m);
  assert.match(release, /^      action: \$\{\{ steps\.decide\.outputs\.action \}\}$/m);
  const site = job("site");
  assert.match(site, /^    needs: release$/m);
  assert.match(site, /^    uses: \.\/\.github\/workflows\/site-publico\.yml$/m);
  assert.match(site, /^      ref: \$\{\{ needs\.release\.outputs\.sha \}\}$/m);
  // Only after the tag moved or the commit is already public; never on a refusal or a failure (no always()).
  assert.match(site, /^    if: contains\(fromJSON\('\["move-tag", "release-app-then-move-tag", "already-released"\]'\), needs\.release\.outputs\.action\)$/m);
  assert.doesNotMatch(site, /always\(\)|inherit/);
  const secrets = site.split(/^    secrets:\n/m)[1].match(/^      (\w+):/gm).map((s) => s.trim());
  assert.deepEqual(secrets, ["CLOUDFLARE_API_TOKEN:", "CLOUDFLARE_ACCOUNT_ID:"]);
  assert.match(site, /^    permissions:\n      contents: read$/m);
  const summary = job("summary");
  assert.match(summary, /^    needs: \[release, site\]$/m);
  assert.match(summary, /^    if: always\(\) && needs\.release\.result == 'success'$/m);
  assert.match(summary, /Public site.*Run workflow/);
  // Different queues, so neither waits on the other.
  const called = readFileSync(join(dir, "site-publico.yml"), "utf8");
  assert.match(called, /^concurrency:\n  group: site-publico\n  cancel-in-progress: false$/m);
  assert.match(called, /^  workflow_call:$/m);
});
