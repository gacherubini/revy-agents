// The script person puts in their machine's cron: real git, with fake `docker` noting what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function scenario(t, { imagem = PUBLISHED, baixada = "nova", parada = "", falha = "", saude = "healthy", idioma = "pt" } = {}) {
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
  return {
    motor,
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

test("new version did not stay up: warns with error and keeps old image", (t) => {
  const r = scenario(t, { falha: "compose up" }).rodar();
  assert.notEqual(r.status, 0);
  assert.ok(!r.mudou.some((p) => p.startsWith("image rm")));
  assert.match(r.saida, /docker compose logs/);
});
