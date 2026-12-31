#!/usr/bin/env node
// The Release button (.github/workflows/release.yml): may this commit of main become the public version, the `estavel` tag?
// Nothing reaches the public by itself: only this, run by hand by someone with write access.
//
// `release({ git, gh, published, ref, commit, slug })` → { action: "refuse" | "already-released" | "move-tag" | "release-app-then-move-tag", ... }.
// `git(...args)` returns stdout trimmed, or null if git failed; `gh(args)` returns the parsed JSON, or null;
// `published(version)`: whether the app release v<version> is out (not a draft) in the installers' repository,
// or null when GitHub couldn't answer (then nothing moves).
// On the app path, `version` is the app version to publish and `bump` says whether desktop/package.json must go up to it.
// Run with no arguments in the workflow: it reads RELEASE_COMMIT, GITHUB_REF, GITHUB_REPOSITORY, RELEASES_TOKEN and
// INSTALLERS_REPO, writes `action`, `sha`, `previous`, `version` and `bump` to GITHUB_OUTPUT and the reason to the run
// summary, and exits 1 on a refusal.
import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WORKFLOW_DOS_TESTES } from "./github-tests.mjs";

// What the desktop app bundles besides the engine code: its own folder, and the engine's dependencies and pinned OpenClaw.
export const APP_INPUTS = ["desktop", "package.json", "package-lock.json"];
// Runs of the tests on the commit itself. A pull request run tests a merge with main, not this commit.
const OWN_RUNS = new Set(["push", "workflow_dispatch"]);

function testsState(gh, sha, slug) {
  const list = gh(["run", "list", ...(slug ? ["--repo", slug] : []), "--workflow", WORKFLOW_DOS_TESTES, "--commit", sha, "--limit", "20", "--json", "headSha,event,status,conclusion"]);
  if (!Array.isArray(list)) return "unknown";
  const runs = list.filter((r) => r?.headSha === sha && OWN_RUNS.has(r.event));
  if (runs.some((r) => r.status === "completed" && r.conclusion === "success")) return "green";
  if (runs.some((r) => r.status !== "completed")) return "running";
  if (runs.length && runs.every((r) => r.conclusion === "cancelled")) return "cancelled";
  return runs.length ? "failed" : "missing";
}

const TESTS = {
  running: "The tests for this commit are still running. Wait until they finish and press Release again.",
  failed: "The tests for this commit failed. Fix main and release a commit whose tests passed.",
  cancelled: "The test run for this commit was cancelled, usually by a newer push. Rerun the tests on it, or release a newer commit of main.",
  unknown: "Couldn't read the test runs from GitHub. Wait a minute and press Release again.",
  missing: "This commit has no finished test run on main. Release a commit whose tests ran, such as the latest one of main.",
};

export function release({ git, gh, published, ref, commit, slug }) {
  const refuse = (reason) => ({ action: "refuse", reason });
  if (ref !== "refs/heads/main") return refuse(`Run Release from the main branch, not from ${ref}.`);
  commit = String(commit ?? "").trim();
  if (commit && !/^[0-9a-f]{7,40}$/i.test(commit)) return refuse(`"${commit}" isn't a commit id. Type 7 to 40 letters and digits of the commit, or leave it empty for the latest one of main.`);
  const sha = git("rev-parse", "--verify", "-q", `${commit || "origin/main"}^{commit}`);
  if (!sha) return refuse(`Commit ${commit} was not found in this repository.`);
  const ancestor = (a, b) => git("merge-base", "--is-ancestor", a, b) !== null;
  if (!ancestor(sha, "origin/main")) return refuse(`Commit ${sha} is not on main. Only a commit of main can be released.`);
  const tests = testsState(gh, sha, slug);
  if (tests !== "green") return refuse(TESTS[tests]);
  const previous = git("rev-parse", "--verify", "-q", "refs/tags/estavel^{commit}");
  if (previous === sha) return { action: "already-released", sha, previous };
  if (previous && !ancestor(previous, sha)) return refuse(`Commit ${sha} is older than or apart from the public version ${previous}. Public installs never go back, so release a newer commit of main.`);
  const appVersion = JSON.parse(git("show", `${sha}:desktop/package.json`)).version;
  // Not published yet (never, or a press whose app build failed): publish this same version, with no new bump.
  const out = published(appVersion);
  if (out === null) return refuse(`Couldn't ask GitHub whether the desktop app ${appVersion} is published. Wait a minute and press Release again.`);
  if (!out) return { action: "release-app-then-move-tag", sha, previous, appVersion, version: appVersion, bump: false };
  const base = git("rev-parse", "--verify", "-q", `refs/tags/desktop-v${appVersion}^{commit}`);
  const appChanged = !base || git("diff", "--quiet", base, sha, "--", ...APP_INPUTS) === null;
  if (!appChanged) return { action: "move-tag", sha, previous, appVersion };
  const [major, minor, patch] = appVersion.split(".").map(Number);
  return { action: "release-app-then-move-tag", sha, previous, appVersion, version: `${major}.${minor}.${patch + 1}`, bump: true };
}

const SUMMARY = {
  "already-released": (d) => `Commit ${d.sha} is already the public version. The app and the engine stay as they are; only the public site is published again.`,
  "move-tag": (d) => `Releasing commit ${d.sha} to the public${d.previous ? `, after ${d.previous}` : " for the first time"}. No new app: the desktop app ${d.appVersion} didn't change.`,
  "release-app-then-move-tag": (d) => d.bump
    ? `Commit ${d.sha} changes the desktop app since version ${d.appVersion}: publishing app ${d.version}, then releasing.`
    : `App ${d.version} isn't published yet: publishing it from commit ${d.sha}, then releasing.`,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const git = (...args) => { const r = spawnSync("git", args, { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : null; };
  const gh = (args) => { const r = spawnSync("gh", args, { encoding: "utf8" }); try { return r.status === 0 ? JSON.parse(r.stdout) : null; } catch { return null; } };
  const { RELEASE_COMMIT, GITHUB_REF, GITHUB_REPOSITORY, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, RELEASES_TOKEN, INSTALLERS_REPO } = process.env;
  // Same question desktop-release asks: the tag endpoint answers only for a release that is out.
  const published = (v) => {
    const r = spawnSync("gh", ["api", `repos/${INSTALLERS_REPO}/releases/tags/v${v}`, "-q", ".draft"], { encoding: "utf8", env: { ...process.env, GH_TOKEN: RELEASES_TOKEN ?? "" } });
    if (r.status === 0) return r.stdout.trim() === "false";
    return /HTTP 404/.test(r.stderr) ? false : null; // 404 = no such release out; anything else = GitHub didn't answer
  };
  const d = release({ git, gh, published, ref: GITHUB_REF, commit: RELEASE_COMMIT, slug: GITHUB_REPOSITORY });
  const text = d.action === "refuse" ? `Not released: ${d.reason}` : SUMMARY[d.action](d);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${text}\n`);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `action=${d.action}\nsha=${d.sha ?? ""}\nprevious=${d.previous ?? ""}\nversion=${d.version ?? ""}\nbump=${d.bump ?? ""}\n`);
  console.log(d.action === "refuse" ? `::error::${text}` : text);
  process.exitCode = d.action === "refuse" ? 1 : 0;
}
