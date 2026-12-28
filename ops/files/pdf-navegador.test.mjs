import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";

// The PDF must use the Chrome installed (CHROME_PATH), else the browser the app downloads (PLAYWRIGHT_BROWSERS_PATH), else say what to do.
// playwright-core reads PLAYWRIGHT_BROWSERS_PATH when it loads, so the variable is set before the first import.
const browsersFolder = mkdtempSync(join(tmpdir(), "navegadores-"));
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersFolder;

after(() => rmSync(browsersFolder, { recursive: true, force: true }));

const { chromium } = await import("playwright-core");
const { generateFile } = await import("./files.mjs");

// findChrome() looks in the usual install folders for the host OS, which may hold a Chrome on this machine.
// Pretend to be an OS without those folders, so the test does not depend on what is installed here.
async function withoutSystemChrome(fn) {
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "freebsd", configurable: true });
  try {
    return await fn();
  } finally {
    Object.defineProperty(process, "platform", original);
  }
}

// Fake browser: writes a PDF with `mark` to the --print-to-pdf path, as Chrome would.
function fakeBrowser(path, mark) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) printf '%%PDF-1.4 ${mark}' > "\${a#--print-to-pdf=}";; esac; done\n`);
  chmodSync(path, 0o755);
  return path;
}

// The download is complete only with Playwright's INSTALLATION_COMPLETE marker in its chromium-<version> folder.
function fakeDownloadedBrowser(path, mark) {
  fakeBrowser(path, mark);
  for (let d = dirname(path); d !== dirname(d); d = dirname(d)) {
    if (/^chromium-\d+$/.test(basename(d))) {
      writeFileSync(join(d, "INSTALLATION_COMPLETE"), "");
      break;
    }
  }
  return path;
}

async function generatePdf(raiz) {
  return generateFile({ raiz, pessoa: "ana", formato: "pdf", conteudo: { titulo: "Teste", secoes: [{ titulo: "Um", paragrafos: ["Texto."] }] } });
}

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), "arquivos-"));
  cpSync(join(raizDoMotor(), "ops", "files", "fixtures", "design"), join(root, "Resources", "design"), { recursive: true });
  return root;
}

// The fake browsers are #!/bin/sh scripts, which Windows cannot run directly.
test("pdf: uses the downloaded browser when Chrome is not installed", { skip: process.platform === "win32" }, async () => {
  const fake = fakeDownloadedBrowser(chromium.executablePath(), "baixado");
  const root = makeRoot();
  delete process.env.CHROME_PATH;
  try {
    const f = await withoutSystemChrome(() => generatePdf(root));
    assert.equal(readFileSync(f.caminho, "utf8"), "%PDF-1.4 baixado");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(fake, { force: true });
  }
});

test("pdf: uses the Chrome installed (CHROME_PATH) before the downloaded browser", { skip: process.platform === "win32" }, async () => {
  const downloaded = fakeDownloadedBrowser(chromium.executablePath(), "baixado");
  const chromeDir = mkdtempSync(join(tmpdir(), "chrome-"));
  const chrome = fakeBrowser(join(chromeDir, "chrome"), "instalado");
  const root = makeRoot();
  process.env.CHROME_PATH = chrome;
  try {
    const f = await withoutSystemChrome(() => generatePdf(root));
    assert.equal(readFileSync(f.caminho, "utf8"), "%PDF-1.4 instalado");
  } finally {
    delete process.env.CHROME_PATH;
    rmSync(root, { recursive: true, force: true });
    rmSync(chromeDir, { recursive: true, force: true });
    rmSync(downloaded, { force: true });
  }
});

test("pdf: with no Chrome and no downloaded browser, the error says what to do", async () => {
  const root = makeRoot();
  delete process.env.CHROME_PATH;
  assert.equal(existsSync(chromium.executablePath()), false);
  try {
    await assert.rejects(
      () => withoutSystemChrome(() => generatePdf(root)),
      (e) => {
        assert.match(e.message, /^PDF indisponível: Chrome não encontrado \(CHROME_PATH\)\. Instale o Chrome ou baixe o navegador na configuração do Developer$/);
        return true;
      },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
