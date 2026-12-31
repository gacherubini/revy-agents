// The script person puts in their machine's cron: real git, with fake `docker` noting what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { raizDoMotor } from "../common/roots.mjs";

const PUBLISHED = "ghcr.io/alguem/revy:latest";
const DOCKER = `#!/bin/sh
echo "$*" >> "$ANOTADO"
case "$*" in
  "compose build -q") echo "$REVY_COMMIT" > "$ANOTADO.commit" ;;
  "compose ps -q revy") [ -z "$PARADA" ] && echo c1 ;;
  "compose config --images preparar") echo "$IMAGEM" ;;
  "inspect -f {{.Image}} c1") echo sha256:velha ;;
  "inspect -f {{.State.Health.Status}} c1") echo "$SAUDE" ;;
  "image inspect -f {{.Id}} $IMAGEM") echo "sha256:$BAIXADA" ;;
  *) case "$*" in *"$FALHA"*) [ -n "$FALHA" ] && exit 1 ;; esac ;;
esac
exit 0
`;

// `estavel`: the commit the owner released ("um", "dois", or null for none yet). The install starts on "um".
function scenario(t, { imagem = PUBLISHED, baixada = "nova", parada = "", falha = "", saude = "healthy", idioma = "pt", estavel = "dois" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "atualizar-"));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const origin = join(base, "origem"), motor = join(base, "motor da pessoa"), bin = join(base, "bin"), notes = join(base, "anotado");
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: base, GIT_CONFIG_NOSYSTEM: "1", ANOTADO: notes, IMAGEM: imagem, BAIXADA: baixada, PARADA: parada, FALHA: falha, SAUDE: saude };
  const git = (cwd, ...args) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  mkdirSync(join(origin, "ops", "docker"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, "docker"), DOCKER);
  chmodSync(join(bin, "docker"), 0o755);
  copyFileSync(join(raizDoMotor(), "ops", "docker", "update.sh"), join(origin, "ops", "docker", "update.sh"));
  writeFileSync(join(origin, "compose.yml"), "versao 1\n");
  git(origin, "init", "-q", "-b", "main"); git(origin, "add", "."); git(origin, "commit", "-qm", "um");
  git(base, "clone", "-q", origin, motor);
  if (idioma) writeFileSync(join(motor, ".env"), `REVY_IDIOMA=${idioma}\n`);
  writeFileSync(join(origin, "compose.yml"), "versao 2\n");
  git(origin, "commit", "-qam", "dois");
  if (estavel) git(origin, "tag", "estavel", estavel === "um" ? "main~1" : "main");
  return {
    motor, origin, git,
    head: () => spawnSync("git", ["rev-parse", "HEAD"], { cwd: motor, env, encoding: "utf8" }).stdout.trim(),
    built: () => readFileSync(`${notes}.commit`, "utf8").trim(),
    published: () => spawnSync("git", ["log", "-1", "--format=%H %cI"], { cwd: origin, env, encoding: "utf8" }).stdout.trim(),
    compose: () => readFileSync(join(motor, "compose.yml"), "utf8").trim(),
    rodar() {
      const r = spawnSync("sh", [join(motor, "ops", "docker", "update.sh")], { cwd: base, env, encoding: "utf8" });
      const requests = existsSync(notes) ? readFileSync(notes, "utf8").trim().split("\n") : [];
      // Only what changes something, in order.
      return { status: r.status, saida: r.stdout + r.stderr, mudou: requests.filter((p) => !/^(inspect|image inspect|compose (ps|config))/.test(p)) };
    },
  };
}

test("without REVY_IDIOMA in .env script speaks English", (t) => {
  assert.match(scenario(t, { idioma: null }).rodar().saida, /Revy Agents updated/);
  assert.match(scenario(t, { idioma: null, parada: "1" }).rodar().saida, /Revy Agents is stopped; nothing was changed/);
});

const START = "compose up -d --wait --wait-timeout 600", BACKUP = "compose exec -T revy revy backup";

test("new version: brings code and image, keeps a backup, starts and only then deletes old image", (t) => {
  const c = scenario(t), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.equal(c.compose(), "versao 2");
  assert.deepEqual(r.mudou, ["compose pull -q", BACKUP, START, "image rm sha256:velha"]);
  assert.match(r.saida, /atualizado/);
});

test("without new image: applies compose.yml, without backup", (t) => {
  const r = scenario(t, { baixada: "velha" }).rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, ["compose pull -q", START]);
});

test("locally built image: rebuilds instead of pulling", (t) => {
  const r = scenario(t, { imagem: "revy:local" }).rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, ["compose build -q", BACKUP, START, "image rm sha256:velha"]);
});

test("build receives the commit it just brought, with its date", (t) => {
  const c = scenario(t, { imagem: "revy:local" }); c.rodar();
  assert.match(c.built(), /^[0-9a-f]{40} \d{4}-/); assert.equal(c.built(), c.published());
});

test("build goes without attestation: with it image would have another identity each round, and Revy would restart needlessly", () => {
  const text = readFileSync(join(raizDoMotor(), "ops", "docker", "update.sh"), "utf8");
  const [before] = text.split("docker compose build");
  assert.match(before, /^export BUILDX_NO_DEFAULT_ATTESTATIONS=1$/m);
});

test("Revy stopped by its master stays stopped", (t) => {
  const c = scenario(t, { parada: "1" }), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, []);
  assert.equal(c.compose(), "versao 1");
  assert.match(r.saida, /parado/);
});

test("without backup does not update", (t) => {
  const r = scenario(t, { falha: "revy backup" }).rodar();
  assert.notEqual(r.status, 0);
  assert.ok(!r.mudou.includes(START), r.mudou.join("\n"));
  assert.match(r.saida, /backup/);
});

// Else broken version would block own fix, or cover good same-day backup with its state.
test("running Revy is broken: installs new version without backing up over last good", (t) => {
  const r = scenario(t, { saude: "unhealthy", falha: "revy backup" }).rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, ["compose pull -q", START, "image rm sha256:velha"]);
  assert.match(r.saida, /sem backup novo/);
});

test("failing download does not touch running Revy", (t) => {
  const r = scenario(t, { falha: "compose pull" }).rodar();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.mudou, ["compose pull -q"]);
});

test("hand-changed engine file: stops and says, without losing change", (t) => {
  const c = scenario(t);
  writeFileSync(join(c.motor, "compose.yml"), "a minha versão\n");
  const r = c.rodar();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.mudou, []);
  assert.equal(c.compose(), "a minha versão");
  assert.match(r.saida, /git status/);
});

test("behind the public version, with main further ahead: moves onto estavel, not past it", (t) => {
  const c = scenario(t, { imagem: "revy:local" });
  const tag = c.published();
  writeFileSync(join(c.origin, "compose.yml"), "versao 3\n"); c.git(c.origin, "commit", "-qam", "tres");
  const r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.equal(c.compose(), "versao 2"); assert.equal(c.built(), tag);
  assert.deepEqual(r.mudou, ["compose build -q", BACKUP, START, "image rm sha256:velha"]);
});

test("already on the public version: code stays, a changed image still comes", (t) => {
  const c = scenario(t, { estavel: "um" }), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.equal(c.compose(), "versao 1");
  assert.deepEqual(r.mudou, ["compose pull -q", BACKUP, START, "image rm sha256:velha"]);
});

test("install made from a newer main: stays, says it is ahead, and still applies a changed image", (t) => {
  const c = scenario(t, { estavel: "um" });
  c.git(c.motor, "pull", "-q", "--ff-only");
  const before = c.head(), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.equal(c.head(), before); assert.equal(c.compose(), "versao 2");
  assert.deepEqual(r.mudou, ["compose pull -q", BACKUP, START, "image rm sha256:velha"]);
  assert.match(r.saida, /à frente da versão pública/);
  const en = scenario(t, { estavel: "um", idioma: null });
  en.git(en.motor, "pull", "-q", "--ff-only");
  assert.match(en.rodar().saida, /ahead of the public version; it will follow it once the public version catches up/);
});

test("no public version yet: says so and changes nothing", (t) => {
  const c = scenario(t, { estavel: null }), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, []);
  assert.equal(c.compose(), "versao 1");
  assert.match(r.saida, /ainda não há uma versão pública/);
  assert.match(scenario(t, { estavel: null, idioma: null }).rodar().saida, /no public version released yet/);
});

test("install diverged from the public version: stops at git status, nothing changed", (t) => {
  const c = scenario(t);
  c.git(c.motor, "commit", "-q", "--allow-empty", "-m", "minha");
  const before = c.head(), r = c.rodar();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.mudou, []);
  assert.equal(c.head(), before);
  assert.match(r.saida, /git status/);
});

test("new version did not stay up: warns with error and keeps old image", (t) => {
  const r = scenario(t, { falha: "compose up" }).rodar();
  assert.notEqual(r.status, 0);
  assert.ok(!r.mudou.some((p) => p.startsWith("image rm")));
  assert.match(r.saida, /docker compose logs/);
});

const UPDATE = fileURLToPath(new URL("./update.ps1", import.meta.url));
const POWERSHELL = "powershell.exe";
const PS51 = process.platform === "win32"
  && spawnSync(POWERSHELL, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], { encoding: "utf8", windowsHide: true }).stdout?.trim() === "5";
const PS_WINDOWS_ONLY = PS51 ? false : "Requires Windows PowerShell 5.1";
const PS_PUBLIC_IMAGE = "ghcr.io/example/revy:latest";
const PS_BACKUP = "compose exec -T revy revy backup";
const PS_UP = "compose up -d --wait --wait-timeout 600";

const MOCK_DOCKER = "@echo off\nnode \"%~dp0mock-docker.cjs\" %*\nexit /b %errorlevel%\n";
const MOCK = [
  'const { appendFileSync } = require("node:fs");',
  'const args = process.argv.slice(2);',
  'const command = args.join(" ");',
  'appendFileSync(process.env.ANOTADO, command + "\\r\\n");',
  'if (process.env.FALHA && command === process.env.FALHA) process.exit(1);',
  'if (command === "compose ps -q revy") console.log("c1");',
  'else if (command === "inspect -f {{.Image}} c1") console.log("sha256:velha");',
  'else if (command === "compose config --images preparar") console.log(process.env.IMAGEM);',
  'else if (command === "image inspect -f {{.Id}} " + process.env.IMAGEM) console.log("sha256:" + process.env.BAIXADA);',
  'else if (command === "inspect -f {{.State.Health.Status}} c1") console.log("healthy");',
].join("\n");

function windowsScenario(t, { image = PS_PUBLIC_IMAGE, downloaded = "nova", failure = "", stable = "two" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "revy-update-"));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const source = join(base, "source"), engine = join(base, "engine with spaces"), bin = join(base, "bin");
  const callsFile = join(base, "docker-calls.log");
  const env = {
    ...process.env,
    PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter),
    HOME: base,
    GIT_CONFIG_NOSYSTEM: "1",
    ANOTADO: callsFile,
    IMAGEM: image,
    BAIXADA: downloaded,
    FALHA: failure,
  };
  const git = (cwd, ...args) => {
    const result = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { cwd, env, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  };
  mkdirSync(join(source, "ops", "docker"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, "docker.cmd"), MOCK_DOCKER);
  writeFileSync(join(bin, "mock-docker.cjs"), MOCK);
  copyFileSync(UPDATE, join(source, "ops", "docker", "update.ps1"));
  writeFileSync(join(source, "compose.yml"), "version one\n");
  git(source, "init", "-q", "-b", "main");
  git(source, "add", ".");
  git(source, "commit", "-qm", "one");
  git(base, "clone", "-q", source, engine);
  writeFileSync(join(engine, ".env"), "REVY_IDIOMA=en\n");
  writeFileSync(join(source, "compose.yml"), "version two\n");
  git(source, "commit", "-qam", "two");
  if (stable) git(source, "tag", "estavel", stable === "one" ? "main~1" : "main");
  const read = (...args) => spawnSync("git", args, { cwd: engine, env, encoding: "utf8", windowsHide: true }).stdout.trim();
  return {
    engine, source, git,
    head: () => read("rev-parse", "HEAD"),
    compose: () => readFileSync(join(engine, "compose.yml"), "utf8").trim(),
    run() {
      const result = spawnSync(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(engine, "ops", "docker", "update.ps1")], {
        cwd: base, env, encoding: "utf8", windowsHide: true,
      });
      const calls = existsSync(callsFile) ? readFileSync(callsFile, "utf8").trim().split(/\r?\n/).filter(Boolean) : [];
      const changing = calls.filter((call) => !/^(?:inspect|image inspect|compose (?:ps|config))/.test(call));
      return { status: result.status, output: result.stdout + result.stderr, calls: changing };
    },
  };
}

test("Windows PowerShell updater: unchanged image skips backup and cleanup", { skip: PS_WINDOWS_ONLY }, (t) => {
  const result = windowsScenario(t, { downloaded: "velha" }).run();
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, ["compose pull -q", PS_UP]);
  assert.match(result.output, /already on the latest version/);
});

test("Windows PowerShell updater: backup failure prevents the update", { skip: PS_WINDOWS_ONLY }, (t) => {
  const result = windowsScenario(t, { failure: PS_BACKUP }).run();
  assert.equal(result.status, 1, result.output);
  assert.deepEqual(result.calls, ["compose pull -q", PS_BACKUP]);
  assert.match(result.output, /backup failed/);
});

test("Windows PowerShell updater: build failure keeps the running version", { skip: PS_WINDOWS_ONLY }, (t) => {
  const result = windowsScenario(t, { image: "revy:local", failure: "compose build -q" }).run();
  assert.equal(result.status, 1, result.output);
  assert.deepEqual(result.calls, ["compose build -q"]);
  assert.match(result.output, /new image did not build/);
});

test("Windows PowerShell updater: startup failure reports logs and keeps the old image", { skip: PS_WINDOWS_ONLY }, (t) => {
  const result = windowsScenario(t, { failure: PS_UP }).run();
  assert.equal(result.status, 1, result.output);
  assert.deepEqual(result.calls, ["compose pull -q", PS_BACKUP, PS_UP]);
  assert.match(result.output, /docker compose logs revy/);
});

test("Windows PowerShell updater: image cleanup failure does not invalidate a successful update", { skip: PS_WINDOWS_ONLY }, (t) => {
  const result = windowsScenario(t, { failure: "image rm sha256:velha" }).run();
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, ["compose pull -q", PS_BACKUP, PS_UP, "image rm sha256:velha"]);
  assert.match(result.output, /Revy Agents updated/);
});

test("Windows PowerShell updater: behind estavel moves onto it, not past it", { skip: PS_WINDOWS_ONLY }, (t) => {
  const c = windowsScenario(t);
  writeFileSync(join(c.source, "compose.yml"), "version three\n"); c.git(c.source, "commit", "-qam", "three");
  const result = c.run();
  assert.equal(result.status, 0, result.output);
  assert.equal(c.compose(), "version two");
  assert.deepEqual(result.calls, ["compose pull -q", PS_BACKUP, PS_UP, "image rm sha256:velha"]);
});

test("Windows PowerShell updater: ahead of estavel stays, says so and still applies a changed image", { skip: PS_WINDOWS_ONLY }, (t) => {
  const c = windowsScenario(t, { stable: "one" });
  c.git(c.engine, "pull", "-q", "--ff-only");
  const before = c.head(), result = c.run();
  assert.equal(result.status, 0, result.output);
  assert.equal(c.head(), before);
  assert.deepEqual(result.calls, ["compose pull -q", PS_BACKUP, PS_UP, "image rm sha256:velha"]);
  assert.match(result.output, /ahead of the public version; it will follow it once the public version catches up/);
});

test("Windows PowerShell updater: no public version yet changes nothing", { skip: PS_WINDOWS_ONLY }, (t) => {
  const c = windowsScenario(t, { stable: null }), result = c.run();
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, []);
  assert.equal(c.compose(), "version one");
  assert.match(result.output, /no public version released yet/);
});

test("Windows PowerShell updater: diverged or hand-edited install stops at git status", { skip: PS_WINDOWS_ONLY }, (t) => {
  const diverged = windowsScenario(t);
  diverged.git(diverged.engine, "commit", "-q", "--allow-empty", "-m", "mine");
  const before = diverged.head(), a = diverged.run();
  assert.equal(a.status, 1, a.output); assert.deepEqual(a.calls, []); assert.equal(diverged.head(), before);
  assert.match(a.output, /git status/);
  const edited = windowsScenario(t);
  writeFileSync(join(edited.engine, "compose.yml"), "my version\n");
  const b = edited.run();
  assert.equal(b.status, 1, b.output); assert.deepEqual(b.calls, []); assert.equal(edited.compose(), "my version");
  assert.match(b.output, /git status/);
});
