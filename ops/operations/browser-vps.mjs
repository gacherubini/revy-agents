// Claude Code's Chromium on the VPS :99 screen, with CDP on loopback. systemd keeps it up;
// each conversation's Playwright MCP only connects (--cdp-endpoint), so the page survives between messages.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { lerCliente, pastaNavegadorClaudeCode } from "../common/client.mjs";
import { baixarChromium, chromiumInstalado } from "../connections/local-browser.mjs";

export function argumentosChromium({ home = homedir(), porta = 9222, cliente = lerCliente() } = {}) {
  return [
    "--no-sandbox", // the VPS AppArmor blocks unprivileged userns (Playwright also passes this)
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${porta}`,
    `--user-data-dir=${pastaNavegadorClaudeCode(cliente, home)}`,
    "--no-first-run", "--no-default-browser-check",
    "--window-position=0,0", "--window-size=1440,900", "--start-maximized",
    "about:blank",
  ];
}

// The Chromium of the engine's Playwright, downloaded when it is not there. Another Playwright on the same server deletes, when it installs its own, the
// versions it does not know; the open browser goes on without its files and only fails at the next restart. This download deletes nobody's.
// A failed one waits before giving up: systemd tries again in seconds, and would ask for it without a pause.
export async function ensureChromium(executable, { env = process.env, installed = chromiumInstalado, download = baixarChromium, wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), say = console.error } = {}) {
  if (installed(executable)) return true;
  say("navegador-vps: Chromium is missing, downloading it");
  // baixarChromium does not hold the process open (the MCP may leave midway); here nothing else does, and it would end before the download.
  const alive = setInterval(() => {}, 60_000);
  const { erro } = await download({ env: { ...env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" } }).finally(() => clearInterval(alive));
  if (!erro && installed(executable)) return true;
  say(`navegador-vps: the download failed: ${erro ?? "the browser is still missing"}`);
  await wait(5 * 60_000);
  return false;
}

async function principal() {
  const { chromium } = await import("playwright-core");
  const { portaCdpVps } = await import("../claude-code/browsers.mjs");
  const executable = chromium.executablePath();
  if (!(await ensureChromium(executable))) process.exit(1);
  const filho = spawn(executable, argumentosChromium({ porta: portaCdpVps(process.env) }), {
    stdio: "inherit", env: { ...process.env, DISPLAY: process.env.DISPLAY || ":99" },
  });
  for (const sinal of ["SIGTERM", "SIGINT"]) process.on(sinal, () => filho.kill(sinal));
  filho.on("error", (e) => { console.error(`navegador-vps: ${e.message}`); process.exit(1); });
  filho.on("exit", (codigo, sinal) => process.exit(codigo ?? (sinal ? 1 : 0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) principal();
