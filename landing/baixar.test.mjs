// The site's download buttons go to /baixar/<platform>, which sends the visitor to the installer of the latest published release.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickDownload, handle, FALLBACK } from "./functions/baixar/[plataforma].js";

const DOWNLOAD = "https://github.com/gacherubini/revy-releases/releases/download/v9.9.9/";
const NAMES = ["Revy-9.9.9-instalador.exe", "Revy-9.9.9-instalador.exe.blockmap", "Revy-9.9.9-arm64-mac.dmg", "Revy-9.9.9-arm64-mac.dmg.blockmap",
  "Revy-9.9.9-arm64-mac.zip", "Revy-9.9.9-x64-mac.dmg", "Revy-9.9.9-x64-mac.zip", "latest-mac.yml", "latest.yml"];
const release = (extra = {}) => ({ draft: false, prerelease: false, assets: NAMES.map((name) => ({ name, browser_download_url: DOWNLOAD + name })), ...extra });

const fakeCache = () => {
  const stored = new Map();
  return { match: async (key) => stored.get(String(key?.url ?? key))?.clone(), put: async (key, res) => { stored.set(String(key?.url ?? key), res.clone()); } };
};
const fetchReturning = (make) => {
  const f = async (...args) => { f.calls.push(args); return make(); };
  f.calls = [];
  return f;
};
const json = (body, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const go = async (platform, fetch, cache = fakeCache()) => {
  const res = await handle(platform, { fetch, cache });
  return [res.status, res.headers.get("Location")];
};

test("each platform gets its own installer, not the blockmap, zip or yml next to it", async () => {
  for (const [platform, name] of [["windows", "Revy-9.9.9-instalador.exe"], ["mac-arm", "Revy-9.9.9-arm64-mac.dmg"], ["mac-intel", "Revy-9.9.9-x64-mac.dmg"]]) {
    assert.equal(pickDownload(release(), platform), DOWNLOAD + name, platform);
    assert.deepEqual(await go(platform, fetchReturning(json(release()))), [302, DOWNLOAD + name], platform);
  }
});

test("a draft, a prerelease, a missing installer, an unknown platform or no release go to the releases page", () => {
  assert.equal(pickDownload(release({ draft: true }), "windows"), FALLBACK);
  assert.equal(pickDownload(release({ prerelease: true }), "windows"), FALLBACK);
  assert.equal(pickDownload(release({ assets: release().assets.filter((a) => !a.name.endsWith("-x64-mac.dmg")) }), "mac-intel"), FALLBACK);
  assert.equal(pickDownload(release(), "linux"), FALLBACK);
  for (const bad of [undefined, null, "x", {}, { assets: "x" }]) assert.equal(pickDownload(bad, "windows"), FALLBACK);
  assert.equal(FALLBACK, "https://github.com/gacherubini/revy-releases/releases/latest");
});

test("when GitHub fails, the visitor still goes to the releases page", async () => {
  const failures = {
    "network error": () => { throw new TypeError("fetch failed"); },
    "403": json({ message: "rate limit" }, 403),
    "429": json({ message: "too many" }, 429),
    "invalid JSON": () => new Response("<html>", { status: 200 }),
  };
  for (const [why, make] of Object.entries(failures)) assert.deepEqual(await go("windows", fetchReturning(make)), [302, FALLBACK], why);
});

test("GitHub's answer is kept in the edge cache, so two visits make one call", async () => {
  const cache = fakeCache(), fetch = fetchReturning(json(release()));
  assert.deepEqual(await go("windows", fetch, cache), [302, DOWNLOAD + "Revy-9.9.9-instalador.exe"]);
  assert.deepEqual(await go("mac-arm", fetch, cache), [302, DOWNLOAD + "Revy-9.9.9-arm64-mac.dmg"]);
  assert.equal(fetch.calls.length, 1);
  const [url, init] = fetch.calls[0];
  assert.equal(String(url), "https://api.github.com/repos/gacherubini/revy-releases/releases/latest");
  assert.equal(new Headers(init.headers).get("User-Agent"), "revyapp-site");
});

test("a failure is not cached: the next visit asks GitHub again", async () => {
  const cache = fakeCache(), fetch = fetchReturning(json({}, 429));
  await go("windows", fetch, cache);
  await go("windows", fetch, cache);
  assert.equal(fetch.calls.length, 2);
});
