// What compose promises who starts Revy without reading: nothing on internet, nothing of Docker inside container, data
// in volumes. File checked as text: engine has no YAML reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";

const read = (name) => readFileSync(join(raizDoMotor(), name), "utf8");
const compose = read("compose.yml");
// { service: block text }
const services = Object.fromEntries(compose.split(/^services:$/m)[1].split(/^volumes:$/m)[0]
  .split(/^  (?=[a-z]+:$)/m).slice(1).map((b) => [b.slice(0, b.indexOf(":")), b]));

test("open only dashboard port and apps port, and only to own computer", () => {
  assert.deepEqual(Object.keys(services), ["preparar", "banco", "revy"]);
  assert.equal(compose.match(/^\s+ports:/gm).length, 1);
  const ports = services.revy.split("ports:\n")[1].split("volumes:")[0].match(/- "[^"]+"/g);
  assert.deepEqual(ports, ['- "127.0.0.1:${REVY_PORTA:-8787}:8787"', '- "127.0.0.1:${REVY_PORTA_APPS:-8788}:8788"']);
});

// Dashboard and apps have each own port: with one, Docker refuses start. README stayed like that in 0.4.0.
test("in guides, demo starts with two ports of its own, different from person's Revy", () => {
  const guides = ["README.md", "README.pt.md", "docs/docker.md", "docs/en/docker.md"];
  for (const guide of guides) {
    const lines = read(guide).split(/\r?\n/).filter((l) => /REVY_DEMO="?1/.test(l) && l.includes("docker compose"));
    assert.equal(lines.length, 2, `${guide}: o comando do bash e o do PowerShell`);
    for (const l of lines) {
      const port = (name) => new RegExp(`${name}="?(\\d+)`).exec(l)?.[1];
      const ports = [port("REVY_PORTA"), port("REVY_PORTA_APPS")];
      assert.equal(new Set([...ports, "8787", "8788", undefined]).size, 5, `${guide}: ${l}`);
    }
  }
});

test("with domain: only HTTPS ports extra, and Caddy tells dashboard visitor IP", () => {
  const domain = read("compose.dominio.yml");
  assert.deepEqual(domain.match(/^\s+- .*$/gm).map((l) => l.trim()), ['- "80:80"', '- "443:443"']);
  assert.match(domain, /REVY_CADDY: "1"/);
  const caddy = read("ops/docker/Caddyfile");
  // Without this line who accesses would send own header and escape wrong password block.
  assert.match(caddy, /header_up CF-Connecting-IP \{remote_host\}/);
  assert.match(caddy, /reverse_proxy 127\.0\.0\.1:8787/);
  assert.match(caddy, /admin off/);
  // Apps address is another site, and without it file still counts.
  assert.match(caddy, /^\{\$PAINEL_APPS_DOMINIO:http:\/\/apps\.invalid\} \{\n\treverse_proxy 127\.0\.0\.1:8788\n\}$/m);
});

test("container neither reaches Docker nor gains privilege", () => {
  for (const forbidden of ["docker.sock", "privileged", "cap_add", "network_mode: host", "pid: host"]) assert.ok(!compose.includes(forbidden), forbidden);
  assert.match(services.revy, /cap_drop: \[ALL\]/);
  assert.match(services.revy, /no-new-privileges:true/);
});

test("data stays in named volumes: a `down` does not take them", () => {
  const names = compose.split(/^volumes:$/m)[1].match(/^  [a-z]+(?=:$)/gm).map((n) => n.trim());
  assert.deepEqual(names.sort(), ["backups", "banco", "casa", "segredos"]);
  assert.match(services.banco, /- banco:\/var\/lib\/postgresql\/data/);
  for (const v of ["casa:/home/revy", "segredos:/segredos:ro", "backups:/backups"]) assert.ok(services.revy.includes(`- ${v}`), v);
});

test("container has fixed name, not the service's: restore checks whether http://revy is up", () => {
  assert.match(services.revy, /^    hostname: (?!revy$)[a-z-]+$/m);
});

test("no password written in compose or image", () => {
  assert.doesNotMatch(compose, /POSTGRES_PASSWORD:/);
  assert.match(compose, /REVY_SENHA: \$\{REVY_SENHA:-\}/);
  assert.doesNotMatch(read("Dockerfile"), /SENHA|TOKEN|CHAVE/);
});

test("image commands execute even if commit lost permission (made on Windows)", () => {
  for (const line of read("Dockerfile").match(/^COPY .* \/usr\/local\/bin\/$/gm)) assert.match(line, /--chmod=755/);
});

test("container root runs nothing an agent can change", () => {
  const workflow = read("Dockerfile"), command = read("ops/docker/revy");
  assert.match(workflow, /^COPY ops\/docker\/signin\.mjs \/var\/lib\/revy\/$/m); assert.doesNotMatch(workflow, /chown[^\n]*\/var\/lib\/revy/);
  assert.match(command, /if \[ "\$1" = entrar \]; then shift; exec node \/var\/lib\/revy\/signin\.mjs "\$@"; fi/);
  // Node modules only: an import of /app would bring code the agents' user writes.
  for (const [, source] of read("ops/docker/signin.mjs").matchAll(/^import .* from "([^"]+)";$/gm)) assert.match(source, /^node:/);
});

test("secrets and tests stay out of image", () => {
  const ignored = read(".dockerignore").split("\n");
  for (const p of [".git", "**/.env", "**/.env.*", "estado", "**/*.pem", "**/*.key", "**/*.test.mjs"]) assert.ok(ignored.includes(p), p);
});

test("image keeps the commit it was built from, whoever builds it", () => {
  const image = read("Dockerfile");
  assert.match(image, /^ARG REVY_COMMIT=$/m); assert.match(image, /^ENV REVY_COMMIT=\$\{REVY_COMMIT\} /m);
  assert.ok(image.indexOf("ARG REVY_COMMIT") > image.lastIndexOf("\nRUN "), "before a RUN, each commit would rebuild it");
  assert.match(services.revy, /^      REVY_IMAGEM: \$\{REVY_IMAGEM:-\}/m);
  for (const guide of ["docs/docker.md", "docs/en/docker.md"]) assert.match(read(guide), /REVY_COMMIT="\$\(git log -1 --format='%H %cI'\)" docker compose build/, guide);
  assert.match(services.preparar, /^        REVY_COMMIT: \$\{REVY_COMMIT:-\}/m);
  const stamp = "git log -1 --format='%H %cI'";
  assert.ok(read(".github/workflows/image.yml").includes(`--build-arg "REVY_COMMIT=$(${stamp})"`));
  for (const script of ["ops/docker/update.sh", "ops/install-vps.sh"]) {
    const text = read(script), at = text.indexOf(`REVY_COMMIT=$(${stamp}); export REVY_COMMIT`);
    assert.ok(at > text.indexOf("git pull") && at < text.search(/docker compose build|--wait-timeout 900/), script);
  }
});

test("choosing nothing image is built here; with REVY_IMAGEM both services use published one", () => {
  for (const s of ["preparar", "revy"]) assert.match(services[s], /^    image: \$\{REVY_IMAGEM:-revy:local\}$/m, s);
});

// Workflow publishing image. Also checked as text.
const workflow = read(".github/workflows/image.yml");
// { job: block text }
const jobs = Object.fromEntries(workflow.split(/^jobs:$/m)[1].split(/^  (?=[a-z]+:$)/m).slice(1).map((b) => [b.slice(0, b.indexOf(":")), b]));
const ONLY_WHEN_OPEN = "github.ref == 'refs/heads/main' && !github.event.repository.private && vars.PUBLICAR_IMAGEM == 'sim'";

test("image only published from main, with repo open and variable on", () => {
  assert.ok(workflow.includes(`PUBLICAR: \${{ ${ONLY_WHEN_OPEN} }}`));
  assert.ok(jobs.juntar.includes(`if: ${ONLY_WHEN_OPEN}`));
  const steps = jobs.montar.split(/^      - /m);
  for (const p of steps.filter((x) => /docker (login|push)/.test(x))) assert.match(p, /if: env\.PUBLICAR == 'true'/);
  assert.equal(steps.filter((x) => x.includes("docker push")).length, 1);
});

test("nothing goes to registry without having started before, on both architectures", () => {
  assert.ok(jobs.montar.indexOf("ops/docker/verify.sh") > 0);
  assert.ok(jobs.montar.indexOf("ops/docker/verify.sh") < jobs.montar.indexOf("docker push"));
  const matrix = jobs.montar.match(/include: \$\{\{ fromJSON\(github\.event_name == 'pull_request' && '([^']+)' \|\| '([^']+)'\) \}\}/);
  assert.ok(matrix, "pull requests use a separate architecture matrix");
  const amd64 = { arquitetura: "amd64", maquina: "ubuntu-24.04" };
  const arm64 = { arquitetura: "arm64", maquina: "ubuntu-24.04-arm" };
  assert.deepEqual(JSON.parse(matrix[1]), [amd64]);
  assert.deepEqual(JSON.parse(matrix[2]), [amd64, arm64]);
  assert.match(jobs.montar, /runs-on: \$\{\{ matrix\.maquina \}\}/);
  assert.match(jobs.montar, /if: env\.PUBLICAR == 'true' && github\.event_name != 'pull_request'/);
  assert.match(jobs.juntar, /needs: montar/);
});

test("workflow keeps no checkout credential nor uses secret beyond run token", () => {
  assert.match(jobs.montar, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /secrets\./);
});

test("check uses own project: deleting volumes at end does not reach person's Revy", () => {
  const verifyScript = read("ops/docker/verify.sh");
  assert.match(verifyScript, /export COMPOSE_PROJECT_NAME=revy-conferencia$/m);
  assert.doesNotMatch(verifyScript, /docker compose (-p|--project-name)/);
});
