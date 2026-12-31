import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { posix } from "node:path";
import { PADRAO_CLIENTE } from "../common/client.mjs";
import { argumentosChromium, ensureChromium } from "./browser-vps.mjs";

test("argumentosChromium: CDP loopback only, own profile and full window on :99 screen", () => {
  assert.deepEqual(argumentosChromium({ home: "/home/g", porta: 9333, cliente: PADRAO_CLIENTE }), [
    "--no-sandbox", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=9333",
    `--user-data-dir=${posix.join("/home/g", ".local/share/brain/navegador-claude-code")}`,
    "--no-first-run", "--no-default-browser-check",
    "--window-position=0,0", "--window-size=1440,900", "--start-maximized", "about:blank",
  ]);
});

test("ensureChromium: there already, downloads nothing", async () => {
  assert.equal(await ensureChromium("/x/chrome", { installed: () => true, download: () => assert.fail("downloaded") }), true);
});

test("ensureChromium: missing, downloads it without deleting the browsers of others", async () => {
  let here = false, env;
  const ok = await ensureChromium("/x/chrome", { env: { HOME: "/h" }, installed: () => here, download: async (o) => { env = o.env; here = true; return { ok: true }; }, wait: () => assert.fail("waited"), say: () => {} });
  assert.deepEqual([ok, env], [true, { HOME: "/h", PLAYWRIGHT_SKIP_BROWSER_GC: "1" }]);
});

test("ensureChromium: a download that fails, or leaves nothing, says why and waits before giving up", async () => {
  for (const [answer, why] of [[{ erro: "no network" }, /no network/], [{ ok: true }, /still missing/]]) {
    const said = [], waited = [];
    assert.equal(await ensureChromium("/x/chrome", { installed: () => false, download: async () => answer, wait: async (ms) => waited.push(ms), say: (l) => said.push(l) }), false);
    assert.match(said.at(-1), why); assert.deepEqual(waited, [300_000]);
  }
});

test("ensureChromium: the process stays until the download ends, though the download does not hold it", () => {
  const code = `import { ensureChromium } from ${JSON.stringify(new URL("./browser-vps.mjs", import.meta.url).href)};
    let here = false; const download = () => new Promise((ok) => setTimeout(() => { here = true; ok({ ok: true }); }, 300).unref());
    console.log("ended", await ensureChromium("/x/chrome", { installed: () => here, download, say: () => {} }));`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", timeout: 30_000 }).stdout.trim(), "ended true");
});
