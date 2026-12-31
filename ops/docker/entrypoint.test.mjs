import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerCliente } from "../common/client.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { donoDe, lerPessoas } from "../people/person.mjs";
import { arquivoConexao } from "../common/paths.mjs";
import { ambienteLocal } from "../common/local-environment.mjs";
import { criarConta, criarContaComGoogle } from "../people/account.mjs";
import { inLanguage } from "./language.mjs";
import { definirSenha, lerSenhas, quemEntra } from "../people/password.mjs";
import { proofHash, normalizeCode } from "./signin.mjs";
import { backupDestination, pruneExtras } from "../operations/backup.mjs";
import { saveDestination } from "../operations/backup-control.mjs";
import { PEDIDOS_DO_APP } from "../operations/service.mjs";
import { installationLanguage, portugueseName, serviceEnvironment, serveRequests, createSecrets, appsDomain, publicAddress, CLAUDE_WAITS_MS, installClaude, readServiceLog, connectGitToGithub, setTerminal, prepareWorkspace, firstSignIn, restore, CONTAINER_SERVICES } from "./entrypoint.mjs";

function makeFolder(t) {
  const base = mkdtempSync(join(tmpdir(), "docker-"));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return base;
}

test("first start: workspace ready, owner without any password, database by network and backup key", async (t) => {
  const ws = join(makeFolder(t), "brain");
  assert.equal(await prepareWorkspace(ws, { env: { REVY_IDIOMA: "pt" }, senhaDoBanco: "abc123" }), "dono");
  assert.deepEqual(lerSenhas(ws), {});
  const env = lerVariaveis(ws), client = lerCliente(ws);
  assert.equal(env.BRAIN_DB_URL, "postgres://brain:abc123@banco:5432/brain");
  assert.equal(env.PAINEL_PORT, "8787");
  assert.equal(Buffer.from(env.BACKUP_CHAVE, "base64").length, 32);
  assert.equal(env.BACKUP_DESTINO, "/backups");
  assert.ok(env.OPENCLAW_GATEWAY_TOKEN);
  assert.equal(client.local, true);
  assert.equal(client.terminal, true);
  assert.deepEqual([...client.ocultar], ["whatsapp"]);
  assert.equal(client.modulos.rotinas, true, "a instalação nova tem Rotinas");
  assert.equal(client.modulos.telegramAgentes, true, "todo agente liga o próprio bot do Telegram");
  assert.equal(client.modulos.subagentes, true, "a new installation lets every agent open helpers");
  for (const m of ["voz", "rotinasEvento", "guardarSkill"]) assert.equal(client.modulos[m], true, `a new installation starts with ${m}`);
  assert.equal(env.BRAIN_NAVEGADOR, "servico");
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: ws, encoding: "utf8" }), "");
});

test("language: English unasked, REVY_IDIOMA's on first start, then the saved one", async (t) => {
  const en = join(makeFolder(t), "brain"), pt = join(makeFolder(t), "brain");
  await prepareWorkspace(en, { env: {}, senhaDoBanco: "abc123" });
  await prepareWorkspace(pt, { env: { REVY_IDIOMA: "pt" }, senhaDoBanco: "abc123" });
  assert.equal(donoDe(lerPessoas(en)), "owner", "a instalação em inglês não nasce com um usuário em português");
  assert.equal(donoDe(lerPessoas(pt)), "dono");
  assert.equal(lerCliente(en).idioma, "en");
  assert.equal(lerCliente(pt).idioma, "pt");
  assert.equal(installationLanguage(pt, { REVY_IDIOMA: "en" }), "pt");
});

test("starting again regenerates nothing; only database password follows volume's", async (t) => {
  const ws = join(makeFolder(t), "brain");
  assert.equal(await prepareWorkspace(ws, { env: { REVY_DONO: "Ana Lima", REVY_EMAIL: "ana@exemplo.com.br", REVY_SENHA: "uma-senha-boa" }, senhaDoBanco: "abc123" }), "ana-lima");
  const before = lerVariaveis(ws);
  assert.equal(await prepareWorkspace(ws, { env: { REVY_DONO: "Outro", REVY_SENHA: "outra-senha-boa" }, senhaDoBanco: "def456" }), "ana-lima");
  assert.equal(donoDe(lerPessoas(ws)), "ana-lima");
  assert.ok(quemEntra(ws, "ana-lima", "uma-senha-boa"));
  assert.ok(!quemEntra(ws, "ana-lima", "outra-senha-boa"));
  const after = lerVariaveis(ws);
  assert.equal(after.BRAIN_DB_URL, "postgres://brain:def456@banco:5432/brain");
  for (const name of ["BACKUP_CHAVE", "OPENCLAW_GATEWAY_TOKEN"]) assert.equal(after[name], before[name], name);
});

test("the cloud turned on from the screen stays on after the container restarts", async (t) => {
  const ws = join(makeFolder(t), "brain"), start = () => prepareWorkspace(ws, { env: {}, senhaDoBanco: "x" });
  await start();
  const { BACKUP_CHAVE } = lerVariaveis(ws);
  saveDestination({ raiz: ws, ambiente: { BRAIN_SUPERVISOR: "docker" }, change: { to: "cloud", endpoint: "https://s3.example", bucket: "copies", accessKey: "a", secretKey: "s&$ x" } });
  await start();
  const env = lerVariaveis(ws);
  assert.deepEqual([env.BACKUP_DESTINO, env.BACKUP_CHAVE, env.BACKUP_S3_ENDPOINT, env.BACKUP_S3_BUCKET, env.BACKUP_S3_CHAVE, env.BACKUP_S3_SEGREDO], ["/backups", BACKUP_CHAVE, "https://s3.example", "copies", "a", "s&$ x"]);
});

test("how to enter after start: ticket while nobody entered, code with internet address, and password of who has one", async (t) => {
  const ws = join(makeFolder(t), "brain"), agora = Date.parse("2026-12-24T12:00:00Z"), MIN = 60_000;
  const dono = await prepareWorkspace(ws, { env: {}, senhaDoBanco: "x" }), see = (o) => firstSignIn(ws, { dono, agora, porta: "9000", ...o });
  const a = see(), [, ticket] = /^para entrar, abra: http:\/\/localhost:9000\/entrar\/bilhete#([\w-]{43})   \(vale uma vez, por 15 minutos; depois: docker compose exec -u root revy revy entrar\)$/.exec(a.linhas[0]);
  assert.deepEqual(a.provas, { REVY_BILHETE_INICIAL: `${proofHash(ticket)}.${agora + 15 * MIN}` }); assert.equal(a.linhas.length, 1);
  assert.notDeepEqual(see().provas, a.provas, "cada subida tem o seu");
  const b = see({ dominio: "painel.exemplo.com" }), [, code] = /^crie a sua conta: https:\/\/painel\.exemplo\.com\/entrar\/criar#([0-9A-Z-]{14})   \(vale 24 horas; para outro: .* entrar --codigo\)$/.exec(b.linhas[0]);
  assert.deepEqual(b.provas, { REVY_CODIGO_INICIAL: `${proofHash(normalizeCode(code))}.${agora + 24 * 60 * MIN}` });
  // Someone already entered without password: no new address in log.
  mkdirSync(join(ws, "estado", "conexoes"), { recursive: true }); writeFileSync(arquivoConexao(ws, "sessoes-painel"), "{}");
  assert.deepEqual(see(), { linhas: ["para entrar: docker compose exec -u root revy revy entrar"], provas: {} });
  criarConta(ws, dono, { usuario: "Ana@Exemplo.com", senha: "uma-senha-boa" });
  for (const o of [{}, { dominio: "painel.exemplo.com" }]) { const c = see(o); assert.deepEqual(c.provas, {}); assert.equal(c.linhas[0], "usuário: ana@exemplo.com"); assert.match(c.linhas[1], /^senha: a que você já tem/); }
  writeFileSync(arquivoConexao(ws, "senhas"), "{quebrado"); assert.throws(() => see({ dominio: "painel.exemplo.com" }), "arquivo ilegível não vira instalação sem dono");
});

test("account created with Google: line does not speak of password, which does not exist", async (t) => {
  const ws = join(makeFolder(t), "brain"), dono = await prepareWorkspace(ws, { env: {}, senhaDoBanco: "x" });
  criarContaComGoogle(ws, dono, { sub: "1234567890", email: "ana@exemplo.com" });
  assert.deepEqual(firstSignIn(ws, { dono, porta: "9000" }), { linhas: ["para entrar, use o Continuar com Google em http://localhost:9000   (sem ele: docker compose exec -u root revy revy entrar)"], provas: {} });
  assert.deepEqual(firstSignIn(ws, { dono, google: false }).linhas, ["para entrar: docker compose exec -u root revy revy entrar"], "com o Google desligado depois");
  const [line] = firstSignIn(ws, { dono, dominio: "painel.exemplo.com" }).linhas; assert.match(line, / em https:\/\/painel\.exemplo\.com   \(/);
  assert.match(inLanguage("en", line), /^to sign in, use Continue with Google at https:\/\/painel\.exemplo\.com   \(without it: /);
});

test("earlier install, with generated password: updating does not change how one enters", async (t) => {
  const ws = join(makeFolder(t), "brain"), dono = await prepareWorkspace(ws, { env: {}, senhaDoBanco: "x" });
  definirSenha(ws, dono, "gerada-na-0.3.9");
  assert.equal(await prepareWorkspace(ws, { env: {}, senhaDoBanco: "x" }), dono);
  assert.ok(quemEntra(ws, dono, "gerada-na-0.3.9")); assert.deepEqual(firstSignIn(ws, { dono }).provas, {});
});

test("only dashboard receives proof, and workspace .env cannot put another", (t) => {
  const ws = makeFolder(t), proofs = { REVY_BILHETE_INICIAL: "certo.1" }, env = (nome, p = proofs) => serviceEnvironment({ PATH: "/usr/bin" }, { ws, casa: "/casa", nome, provas: p });
  writeFileSync(join(ws, ".env"), "REVY_BILHETE_INICIAL=do-agente.9\nREVY_CODIGO_INICIAL=do-agente.9\nBRAIN_SUPERVISOR=desktop\n");
  for (const n of ["gateway", "timer", "backup", "navegador"]) assert.ok(!Object.keys(env(n)).some((k) => k.endsWith("_INICIAL")), n);
  const dashboard = ambienteLocal(ws, { ambiente: env("painel") });
  assert.deepEqual([dashboard.REVY_BILHETE_INICIAL, dashboard.REVY_CODIGO_INICIAL, dashboard.BRAIN_SUPERVISOR], ["certo.1", "", "docker"]);
  assert.equal(ambienteLocal(ws, { ambiente: env("painel", {}) }).REVY_BILHETE_INICIAL, "");
});

test("short REVY_SENHA: says minimum and creates nothing", async (t) => {
  const ws = join(makeFolder(t), "brain");
  await assert.rejects(prepareWorkspace(ws, { env: { REVY_SENHA: "curta" }, senhaDoBanco: "x" }), /REVY_SENHA.*10/);
  assert.equal(existsSync(ws), false);
});

test("in demo owner is story's, whatever REVY_DONO says", async (t) => {
  assert.equal(await prepareWorkspace(join(makeFolder(t), "brain"), { env: { REVY_DEMO: "1", REVY_DONO: "Ana" }, senhaDoBanco: "x" }), "marina");
});

// Real 22 Dec 2026 error: big package dropped midway, npm let it pass for being optional.
const DROPPED = `npm error code 1
npm error path /home/revy/.local/share/claude-code/node_modules/@anthropic-ai/claude-code
npm error command failed
npm error command sh -c node -e "require('./install.cjs')"
npm error [postinstall] Native package not found in full, because the disk is full or the download was cut off. Install again.
npm error A complete log of this run can be found in: /home/revy/.npm/_logs/x-debug-0.log
`;
test("partly downloaded Claude is redownloaded alone, with reason in log", async (t) => {
  const casa = makeFolder(t), motor = makeFolder(t), lines = [], waits = [];
  writeFileSync(join(motor, "package.json"), JSON.stringify({ brain: { claudeCode: "1.2.3" } }));
  let attempt = 0;
  const npm = async (args) => {
    if (++attempt <= 5) return { status: 1, stderr: DROPPED };
    const packageFolder = join(args[args.indexOf("--prefix") + 1], "node_modules", "@anthropic-ai", "claude-code");
    mkdirSync(packageFolder, { recursive: true });
    writeFileSync(join(packageFolder, "claude"), "");
    writeFileSync(join(packageFolder, "package.json"), JSON.stringify({ version: "1.2.3", bin: { claude: "claude" } }));
    return { status: 0, stderr: "" };
  };
  const install = () => installClaude({ casa, motor, log: (l) => lines.push(l), npm, dormir: async (ms) => { waits.push(ms); } });
  await install();
  assert.deepEqual(waits, [...CLAUDE_WAITS_MS, CLAUDE_WAITS_MS.at(-1)], "espaça e não desiste");
  assert.match(lines[1], /tento de novo sozinho em 10 s\. .*\(\[postinstall\] Native package not found in full/);
  assert.equal(lines.at(-1), "Claude: pronto; entre na sua conta em Configuração");
  assert.ok(existsSync(join(casa, ".local", "bin", "claude")));
  await install();
  assert.equal(attempt, 6, "já instalado: não baixa outra vez");
});

test("secrets: creates once, readable by Postgres, and does not swap", (t) => {
  const p = makeFolder(t);
  createSecrets(p);
  const password = readFileSync(join(p, "banco"), "utf8");
  assert.match(password, /^[0-9a-f]{48}$/);
  assert.equal(statSync(join(p, "banco")).mode & 0o777, 0o644);
  createSecrets(p);
  assert.equal(readFileSync(join(p, "banco"), "utf8"), password);
});

test("services do not receive dashboard password, and find Claude in home", () => {
  const env = serviceEnvironment({ PATH: "/usr/bin", REVY_SENHA: "segredo", REVY_PORTA: "8787" }, { ws: "/casa/brain", casa: "/casa" });
  assert.ok(!Object.values(env).includes("segredo"));
  assert.equal(env.PATH, "/casa/.local/bin:/usr/bin");
  assert.equal(env.BRAIN_SUPERVISOR, "docker");
  assert.equal(env.BRAIN_WORKSPACE, "/casa/brain");
});

test("container runs app services plus backup, which checks whether today's exists", () => {
  const names = CONTAINER_SERVICES({ ws: "/x" }).map((s) => s.nome);
  for (const n of ["painel", "gateway", "timer", "timer-lento", "vigia", "whatsapp-pessoal", "backup"]) assert.ok(names.includes(n), n);
});

test("public address: domain, and who serves it", () => {
  assert.deepEqual(publicAddress({}), { dominio: null, servico: null });
  assert.deepEqual(publicAddress({ REVY_DOMINIO: " https://Painel.Exemplo.com.br/ ", TUNNEL_TOKEN: "t" }), { dominio: "painel.exemplo.com.br", servico: "tunel" });
  assert.deepEqual(publicAddress({ REVY_DOMINIO: "painel.exemplo.com.br", REVY_CADDY: "1" }), { dominio: "painel.exemplo.com.br", servico: "dominio" });
  // A person's own proxy: dashboard accepts address, nothing more comes up here.
  assert.deepEqual(publicAddress({ REVY_DOMINIO: "painel.exemplo.com.br", TUNNEL_TOKEN: " " }), { dominio: "painel.exemplo.com.br", servico: null });
});

test("public address: what would not work is refused with reason", () => {
  for (const REVY_DOMINIO of ["painel", "painel.exemplo.com:8443", "painel.exemplo.com/x", "10.0.0.1", "a b.com", "x.com {"]) assert.throws(() => publicAddress({ REVY_DOMINIO, REVY_CADDY: "1" }), /REVY_DOMINIO.*painel\.exemplo/, REVY_DOMINIO);
  assert.throws(() => publicAddress({ TUNNEL_TOKEN: "t" }), /falta o REVY_DOMINIO/);
  assert.throws(() => publicAddress({ REVY_CADDY: "1" }), /falta o REVY_DOMINIO/);
  // With both, Caddy would open a path around tunnel Access.
  assert.throws(() => publicAddress({ REVY_DOMINIO: "x.com", REVY_CADDY: "1", TUNNEL_TOKEN: "t" }), /um dos dois/);
});

test("domain goes to dashboard each start, and leaves when person removes it", async (t) => {
  const ws = join(makeFolder(t), "brain"), start = (env) => prepareWorkspace(ws, { env, senhaDoBanco: "x" });
  await assert.rejects(start({ REVY_DOMINIO: "x" }), /REVY_DOMINIO/);
  assert.ok(!existsSync(ws), "recusa antes de criar qualquer coisa");
  await start({ REVY_DOMINIO: "painel.exemplo.com.br", TUNNEL_TOKEN: "segredo-do-tunel" });
  assert.equal(lerVariaveis(ws).PAINEL_DOMINIO, "painel.exemplo.com.br");
  assert.ok(!readFileSync(join(ws, ".env"), "utf8").includes("segredo-do-tunel"));
  await start({});
  assert.ok(!lerVariaveis(ws).PAINEL_DOMINIO);
});

test("apps address: what person chose, or app.<domain> when it already arrives here", async (t) => {
  const dns = (table) => async (name) => { if (!table[name]) throw new Error("ENOTFOUND"); return table[name].map((address) => ({ address })); };
  const caddy = { REVY_DOMINIO: "painel.exemplo.com", REVY_CADDY: "1" }, see = (env, table = {}) => appsDomain(env, { resolver: dns(table), prazoMs: 200 });
  assert.equal(await see({}), null); assert.equal(await see({ REVY_DOMINIO: "painel.exemplo.com", TUNNEL_TOKEN: "t" }), null, "no túnel, quem aponta o nome é a pessoa");
  assert.equal(await see({ REVY_DOMINIO: "1-2-3-4.sslip.io", REVY_CADDY: "1" }), "app.1-2-3-4.sslip.io");
  assert.equal(await see(caddy), null, "sem o registro");
  assert.equal(await see(caddy, { "painel.exemplo.com": ["203.0.113.7"], "app.painel.exemplo.com": ["203.0.113.7"] }), "app.painel.exemplo.com");
  assert.equal(await see(caddy, { "painel.exemplo.com": ["203.0.113.7"], "app.painel.exemplo.com": ["198.51.100.1"] }), null, "aponta para outra máquina");
  assert.equal(await appsDomain(caddy, { resolver: () => new Promise(() => {}), prazoMs: 20 }), null, "um DNS mudo não segura a subida");
  assert.equal(await see({ REVY_DOMINIO: "painel.exemplo.com", TUNNEL_TOKEN: "t", REVY_DOMINIO_APPS: " https://Painel-App.exemplo.com/ " }), "painel-app.exemplo.com");
  await assert.rejects(see({ ...caddy, REVY_DOMINIO_APPS: "painel.exemplo.com" }), /outro endereço/); await assert.rejects(see({ ...caddy, REVY_DOMINIO_APPS: "app:80" }), /REVY_DOMINIO_APPS é só o nome/);

  const ws = join(makeFolder(t), "brain"), start = (env) => prepareWorkspace(ws, { env, senhaDoBanco: "x", resolver: dns({}) }), raw = () => readFileSync(join(ws, ".env"), "utf8");
  await start({ REVY_DOMINIO: "1-2-3-4.sslip.io", REVY_CADDY: "1" }); assert.equal(lerVariaveis(ws).PAINEL_APPS_DOMINIO, "app.1-2-3-4.sslip.io"); assert.equal(lerVariaveis(ws).PAINEL_APPS_PORT, "8788");
  // Absent, not empty: Caddyfile default only counts so.
  await start(caddy); assert.doesNotMatch(raw(), /PAINEL_APPS_DOMINIO/);
});

test("only public address service starts, and only tunnel receives its token", () => {
  const names = (servico) => CONTAINER_SERVICES({ ws: "/x", servico }).map((s) => s.nome);
  assert.ok(!names(null).some((n) => ["tunel", "dominio"].includes(n)));
  assert.ok(names("tunel").includes("tunel") && !names("tunel").includes("dominio"));
  assert.ok(names("dominio").includes("dominio") && !names("dominio").includes("tunel"));
  const env = (nome) => serviceEnvironment({ PATH: "/usr/bin", TUNNEL_TOKEN: "t" }, { ws: "/casa/brain", casa: "/casa", nome });
  assert.equal(env("tunel").TUNNEL_TOKEN, "t");
  for (const n of ["painel", "gateway", "dominio"]) assert.ok(!("TUNNEL_TOKEN" in env(n)), n);
});

test("home git uses gh login, once, and what person put in .gitconfig stays", (t) => {
  const home = makeFolder(t), file = join(home, ".gitconfig");
  writeFileSync(file, "[core]\n\teditor = nano\n");
  connectGitToGithub(home);
  connectGitToGithub(home);
  const text = readFileSync(file, "utf8");
  assert.equal(text.match(/gh auth git-credential/g).length, 1);
  assert.match(text, /credential "https:\/\/github\.com"/);
  assert.match(text, /editor = nano/);
});

test("REVY_NAVEGADOR=0 removes screen, Chromium and dashboard item; reverting returns them", async (t) => {
  const ws = join(makeFolder(t), "brain"), SCREEN_SERVICES = ["xvfb", "novnc", "navegador"];
  const names = (navegador) => CONTAINER_SERVICES({ ws: "/x", navegador }).map((s) => s.nome);
  assert.ok(SCREEN_SERVICES.every((n) => names(true).includes(n)));
  assert.ok(!SCREEN_SERVICES.some((n) => names(false).includes(n)));
  await prepareWorkspace(ws, { env: { REVY_NAVEGADOR: "0" }, senhaDoBanco: "x" });
  assert.ok(lerCliente(ws).ocultar.includes("tela"));
  assert.ok(!lerVariaveis(ws).BRAIN_NAVEGADOR);
  // What person hid on own stays as is.
  const file = join(ws, "config", "cliente.json"), c = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...c, ocultar: ["tela", "telegram"] }));
  await prepareWorkspace(ws, { env: {}, senhaDoBanco: "x" });
  assert.deepEqual([...lerCliente(ws).ocultar], ["telegram"]);
  assert.equal(lerVariaveis(ws).BRAIN_NAVEGADOR, "servico");
});

test("requests: restart one leaves folder only after served; start one, before", async (t) => {
  const ws = makeFolder(t), p = join(ws, PEDIDOS_DO_APP), done = [];
  mkdirSync(p, { recursive: true });
  for (const n of ["gateway.reiniciar", "whatsapp-pessoal"]) writeFileSync(join(p, n), "");
  await serveRequests(ws, {
    reiniciar: async (name) => { assert.ok(existsSync(join(p, "gateway.reiniciar"))); done.push(`reiniciar ${name}`); },
    subir: (name) => { done.push(`subir ${name}`); return true; },
  });
  assert.deepEqual(done.sort(), ["reiniciar gateway", "subir whatsapp-pessoal"]);
  assert.deepEqual(readdirSync(p), []);
});

test("restore refuses before asking key: Revy up, and existing install without --substituir", async (t) => {
  const casa = makeFolder(t), ws = join(casa, "brain"), arquivo = join(casa, "x.gbb");
  writeFileSync(arquivo, "x");
  const base = { ws, casa, arquivo, pedirChave: () => assert.fail("pediu a chave"), log: () => {} };
  await assert.rejects(restore({ ...base, dePe: async () => true }), /docker compose stop revy/);
  await assert.rejects(restore({ ...base, arquivo: join(casa, "outro.gbb"), dePe: async () => false }), /não achei .*outro\.gbb/);
  mkdirSync(join(ws, "config"), { recursive: true });
  writeFileSync(join(ws, "config", "cliente.json"), "{}");
  await assert.rejects(restore({ ...base, dePe: async () => false }), /--substituir/);
});

test("second backup of day does not cover first, and last 5 extras stay", (t) => {
  const base = makeFolder(t), agora = Date.parse("2026-12-22T15:30:00Z");
  assert.equal(backupDestination("revy", { pasta: base, agora }), base);
  writeFileSync(join(base, "openclaw-revy-2026-12-22.tgz.gbb"), "x");
  assert.equal(backupDestination("revy", { pasta: base, agora }), join(base, "extra-2026-12-22T153000"));
  assert.equal(backupDestination("revy", { pasta: base, agora: agora + 86_400_000 }), base);
  for (let h = 10; h < 17; h++) mkdirSync(join(base, `extra-2026-12-21T${h}0000`));
  mkdirSync(join(base, "antes-de-restaurar-2026-12-01T000000"));
  pruneExtras({ pasta: base });
  assert.deepEqual(readdirSync(base).sort(), ["antes-de-restaurar-2026-12-01T000000", ...[12, 13, 14, 15, 16].map((h) => `extra-2026-12-21T${h}0000`), "openclaw-revy-2026-12-22.tgz.gbb"]);
});

test("log: end of what service wrote; wrong name says which exist and reads no other file", (t) => {
  const ws = makeFolder(t);
  mkdirSync(join(ws, ".git"));
  writeFileSync(join(ws, ".git", "brain-servico-gateway.log"), Array.from({ length: 80 }, (_, i) => `linha ${i + 1}`).join("\n") + "\n");
  writeFileSync(join(ws, ".git", "config"), "segredo");
  const lines = readServiceLog(ws, "gateway").split("\n");
  assert.equal(lines.length, 50);
  assert.equal(lines.at(-1), "linha 80");
  for (const name of [undefined, "../config", "nada"]) assert.throws(() => readServiceLog(ws, name), /Com registro aqui: gateway/);
});

test("terminal: turning off removes shell and next start does not return it", async (t) => {
  const ws = join(makeFolder(t), "brain");
  await prepareWorkspace(ws, { env: {}, senhaDoBanco: "abc123" });
  const before = lerCliente(ws);
  assert.match(setTerminal(ws, "desligar"), /desligado/);
  await prepareWorkspace(ws, { env: {}, senhaDoBanco: "abc123" });
  assert.deepEqual({ ...lerCliente(ws) }, { ...before, terminal: false });
  setTerminal(ws, "ligar");
  assert.equal(lerCliente(ws).terminal, true);
  assert.match(setTerminal(ws, "off"), /^terminal desligado/);
  assert.equal(lerCliente(ws).terminal, false);
  assert.match(setTerminal(ws, "on"), /^terminal ligado/);
  assert.equal(lerCliente(ws).terminal, true);
  assert.throws(() => setTerminal(ws, "talvez"), /uso: revy terminal/);
});

test("revy without command shows usage and does not start services again", (t) => {
  const run = () => execFileSync(process.execPath, [join(import.meta.dirname, "entrypoint.mjs")], { env: { ...process.env, BRAIN_WORKSPACE: join(makeFolder(t), "brain") }, encoding: "utf8", stdio: "pipe", timeout: 20_000 });
  assert.throws(run, (e) => e.status === 1 && /revy <?.*terminal/s.test(e.stderr));
});

test("existing install: starting new version turns on no module", async (t) => {
  const ws = join(makeFolder(t), "brain");
  await prepareWorkspace(ws, { env: {}, senhaDoBanco: "abc123" });
  const file = join(ws, "config", "cliente.json"), oldClient = { ...JSON.parse(readFileSync(file, "utf8")), modulos: { pessoas: true } };
  writeFileSync(file, JSON.stringify(oldClient));
  await prepareWorkspace(ws, { env: {}, senhaDoBanco: "abc123" });
  assert.deepEqual(lerCliente(ws).modulos, { pessoas: true });
});

test("English command names translate to the Portuguese ones", () => {
  assert.deepEqual(portugueseName(["password"]), ["senha"]);
  assert.deepEqual(portugueseName(["key"]), ["chave"]);
  assert.deepEqual(portugueseName(["logs", "painel"]), ["registro", "painel"]);
  assert.deepEqual(portugueseName(["restore", "copia.gbb", "--replace"]), ["restaurar", "copia.gbb", "--substituir"]);
  assert.deepEqual(portugueseName(["senha"]), ["senha"]);
  assert.deepEqual(portugueseName(["frobnicate"]), ["frobnicate"]);
  assert.deepEqual(portugueseName([]), [undefined]);
});
