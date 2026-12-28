#!/usr/bin/env node
// What the Revy image runs (Dockerfile, compose.yml; guide: docs/docker.md). Prepares the workspace with the installer's
// functions and keeps the services up with the desktop app supervisor: in the container there is no systemd.
//
//   revy subir                                  the image CMD: prepares what is missing, migrates the database and starts the services. Without
//                                               a command it shows the usage: `exec revy revy` would start everything a second time
//   revy entrar [--codigo]                      opens the dashboard without password, or gives another code to create the account (signin.mjs)
//   revy senha                                  changes the dashboard password, in the terminal
//   revy backup                                 makes a backup now, in /backups (on its own, one a day)
//   revy chave                                  shows the key that opens the backups
//   revy registro <service>                     the end of a service's log (gateway, painel, timer...)
//   revy terminal <ligar | desligar | on | off> the agents' shell in this container; applies after restarting
//   revy restaurar <file.gbb> [--substituir]    puts a backup from /backups in place; with Revy stopped
//   revy segredos                               the compose `preparar` service: creates the database password, once
//
// Starting again completes what is missing and regenerates nothing. REVY_DONO and REVY_SENHA only count the first time.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { criarSupervisor, SERVICOS_DO_APP } from "../../desktop/local/supervisor.mjs";
import { abrir, migrar, saude } from "../common/database.mjs";
import { arquivoConexao } from "../common/paths.mjs";
import { lerCliente } from "../common/client.mjs";
import { diaDe } from "../common/errors.mjs";
import { definirVariavel, lerVariaveis } from "../common/env-file.mjs";
import { ambienteComRaizes, raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { lerEscondido } from "../common/terminal.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { acessoDaUrl, configDoBackup, faltaBackupDeHoje, listarBackups, NOME_DUMP, restaurarBackup, rodadaDoBackup } from "../operations/backup.mjs";
import { ateDarCerto, dormirDeVerdade } from "../operations/install-common.mjs";
import { rodarNpm } from "../operations/install-runtime.mjs";
import { copiarModelo, donoDaInstalacao, garantirGit, identidadeDoGit, MODELO_WORKSPACE, prepararEnv, primeiroCommit, registrarDono } from "../operations/install-workspace.mjs";
import { PEDIDO_DE_REINICIO, PEDIDOS_DO_APP } from "../operations/service.mjs";
import { donoDe, lerPessoas } from "../people/person.mjs";
import { semConta, usuarioDaPessoa } from "../people/account.mjs";
import { definirSenha, lerSenhas, MIN_SENHA, pedirSenhaNova } from "../people/password.mjs";
import { CODE_MS, SIGNIN_COMMAND, ticketAddress, codeAddress, proofHash, cleanDomain, normalizeCode, newTicket, newCode } from "./signin.mjs";
import { configDoGoogle } from "../../site/server/google-login.mjs";
import { inLanguage } from "./language.mjs";
import { openGroup, killGroup } from "./processes.mjs";

const SECRETS = "/segredos", BACKUPS = "/backups";
const DASHBOARD_PORT = 8787, APPS_PORT = 8788; // inside the container; the outside ones are compose's REVY_PORTA and REVY_PORTA_APPS
const HOUR_MS = 3_600_000;
const hasWorkspace = (ws) => existsSync(join(ws, "config", "cliente.json"));

// ---- preparar ----

// 0644: Postgres reads this file as another user. The volume is only mounted in Revy containers.
export function createSecrets(folder = SECRETS) {
  const file = join(folder, "banco");
  if (existsSync(file)) return;
  writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o644, flag: "wx" });
  chmodSync(file, 0o644);
}

const readDatabasePassword = () => readFileSync(join(SECRETS, "banco"), "utf8").trim();

// The installation language: the already stored one, otherwise REVY_IDIOMA, otherwise the workspace template's.
export function installationLanguage(ws, env = process.env) {
  if (hasWorkspace(ws)) return lerCliente(ws).idioma;
  const request = env.REVY_IDIOMA?.trim();
  return ["pt", "en"].includes(request) ? request : lerCliente(MODELO_WORKSPACE).idioma;
}

// The owner's shell is born on (what it reaches: docs/docker.md) and only here, at creation: `revy terminal desligar` stays.
function createClient(ws, env) {
  const idioma = installationLanguage(ws, env);
  const template = JSON.parse(readFileSync(join(MODELO_WORKSPACE, "config", "cliente.json"), "utf8"));
  mkdirSync(join(ws, "config"), { recursive: true });
  gravarAtomico(join(ws, "config", "cliente.json"), JSON.stringify({ ...template, idioma, terminal: true, ocultar: ["whatsapp"] }, null, 2) + "\n");
}

export function setTerminal(ws, request) {
  if (!["ligar", "desligar", "on", "off"].includes(request)) throw new Error("uso: revy terminal <ligar | desligar | on | off>");
  const file = join(ws, "config", "cliente.json"), client = JSON.parse(readFileSync(file, "utf8"));
  const turnedOn = ["ligar", "on"].includes(request);
  gravarAtomico(file, JSON.stringify({ ...client, terminal: turnedOn }, null, 2) + "\n");
  return `terminal ${turnedOn ? "ligado" : "desligado"}; vale depois de: docker compose restart revy`;
}

// REVY_NAVEGADOR=0 turns off the virtual screen and its Chromium, for a machine with little memory.
const withBrowser = (env) => env.REVY_NAVEGADOR !== "0";

// The dashboard's Screen item follows the browser; the rest of what the person hid stays.
function showScreen(ws, shown) {
  const file = join(ws, "config", "cliente.json"), client = JSON.parse(readFileSync(file, "utf8"));
  const current = client.ocultar ?? [];
  if (current.includes("tela") !== shown) return;
  gravarAtomico(file, JSON.stringify({ ...client, ocultar: shown ? current.filter((x) => x !== "tela") : ["tela", ...current] }, null, 2) + "\n");
}

// The demo owner is the story's (templates/demo). `nome` goes in the commits and becomes the dashboard user.
function whoIsOwner(env, language) {
  if (env.REVY_DEMO === "1") return { nome: "Marina Duarte", dono: "marina", email: "marina@exemplo.com.br" };
  const nome = env.REVY_DONO?.trim() || (language === "en" ? "owner" : "dono"), dono = donoDaInstalacao({ dono: nome });
  return { nome, dono, email: env.REVY_EMAIL?.trim() || `${dono}@revy.local` };
}

const DOMAIN_NAME = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

// { dominio, servico }: the internet address and who serves it in here, "tunel" (Cloudflare) or "dominio" (Caddy, with
// compose.dominio.yml). A domain without either belongs to someone with their own proxy on the machine.
export function publicAddress(env = process.env) {
  const domain = cleanDomain(env.REVY_DOMINIO);
  const tunnel = Boolean(env.TUNNEL_TOKEN?.trim()), caddy = env.REVY_CADDY === "1";
  if (domain && !DOMAIN_NAME.test(domain)) throw new Error("REVY_DOMINIO é só o nome, sem porta nem caminho, como painel.exemplo.com.br. Mude no .env e suba de novo.");
  if ((tunnel || caddy) && !domain) throw new Error("falta o REVY_DOMINIO, o endereço do painel na internet, como painel.exemplo.com.br. Ponha no .env e suba de novo.");
  if (tunnel && caddy) throw new Error("TUNNEL_TOKEN e compose.dominio.yml ao mesmo tempo: escolha um dos dois. Com os dois, daria para entrar por fora da proteção do túnel.");
  return { dominio: domain || null, servico: tunnel ? "tunel" : caddy ? "dominio" : null };
}

// The own name of the apps the Developer makes: their code never runs on the dashboard address. REVY_DOMINIO_APPS counts; with this
// Caddy and without it, app.<domain>, only when that name already reaches this machine (sslip.io always does; on the person's domain,
// when it answers the same IP as the dashboard): a name without DNS would make Caddy request a certificate for nothing. null: the button says what is missing.
export async function appsDomain(env = process.env, { resolver = (name) => lookup(name, { all: true }), prazoMs = 5_000 } = {}) {
  const { dominio, servico } = publicAddress(env), request = cleanDomain(env.REVY_DOMINIO_APPS);
  if (request) {
    if (!DOMAIN_NAME.test(request)) throw new Error("REVY_DOMINIO_APPS é só o nome, sem porta nem caminho, como app.painel.exemplo.com.br. Mude no .env e suba de novo.");
    if (request === dominio) throw new Error("REVY_DOMINIO_APPS precisa ser outro endereço, diferente do REVY_DOMINIO. Mude no .env e suba de novo.");
    return request;
  }
  if (servico !== "dominio") return null;
  const name = `app.${dominio}`;
  if (dominio.endsWith(".sslip.io")) return name;
  const ips = async (n) => (await resolver(n)).map((x) => x.address);
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("sem resposta do DNS")), prazoMs); });
  try {
    const [dashboard, apps] = await Promise.race([Promise.all([ips(dominio), ips(name)]), deadline]);
    return apps.length && apps.every((ip) => dashboard.includes(ip)) ? name : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

// Without REVY_SENHA the installation is born with no password at all (firstSignIn). Returns the owner.
export async function prepareWorkspace(ws, { env = process.env, senhaDoBanco, resolver }) {
  const { dominio } = publicAddress(env), appsAddress = await appsDomain(env, { resolver });
  const existing = hasWorkspace(ws) ? donoDe(lerPessoas(ws)) : null;
  const passwordMissing = !existing || !Object.hasOwn(lerSenhas(ws), existing);
  const chosen = env.REVY_SENHA || "";
  // Before creating anything: otherwise the second attempt would find a half installation.
  if (passwordMissing && chosen && chosen.length < MIN_SENHA) throw new Error(`REVY_SENHA precisa de pelo menos ${MIN_SENHA} caracteres. Mude no .env e suba de novo.`);

  const who = whoIsOwner(env, installationLanguage(ws, env));
  if (!hasWorkspace(ws)) createClient(ws, env);
  showScreen(ws, withBrowser(env));
  copiarModelo(ws);
  garantirGit(ws);
  const identity = join(ws, "config", "identidade-git.json");
  if (!existsSync(identity)) gravarAtomico(identity, JSON.stringify({ padrao: { nome: who.nome, email: who.email }, repos: {} }, null, 2) + "\n");
  const owner = registrarDono(ws, existing ?? who.dono);

  // The database password comes from the secrets volume, not .env: a restored backup brings the other machine's.
  definirVariavel(ws, "BRAIN_DB_SENHA", senhaDoBanco);
  definirVariavel(ws, "BRAIN_DB_URL", `postgres://brain:${senhaDoBanco}@banco:5432/brain`);
  definirVariavel(ws, "BRAIN_DB_PORTA", "5432");
  definirVariavel(ws, "PAINEL_PORT", String(DASHBOARD_PORT));
  definirVariavel(ws, "PAINEL_DOMINIO", dominio);
  definirVariavel(ws, "PAINEL_APPS_PORT", String(APPS_PORT));
  definirVariavel(ws, "PAINEL_APPS_DOMINIO", appsAddress);
  definirVariavel(ws, "BRAIN_NAVEGADOR", withBrowser(env) ? "servico" : null);
  definirVariavel(ws, "BACKUP_DESTINO", BACKUPS);
  if (!lerVariaveis(ws).BACKUP_CHAVE) definirVariavel(ws, "BACKUP_CHAVE", randomBytes(32).toString("base64"));
  await prepararEnv(ws, { livre: async () => true });
  primeiroCommit(ws, { identidade: await identidadeDoGit(ws, { terminal: false }) });

  if (passwordMissing && chosen) definirSenha(ws, owner, chosen);
  return owner;
}

// How the person signs in after this start: the log line and, only for the dashboard, the hash of what it carries. On this computer, an
// address that opens the dashboard while nobody has signed in; with an internet address, the code to create the account.
const FIRST_TICKET_MS = 15 * 60_000;
export function firstSignIn(ws, { dono, dominio = null, porta = DASHBOARD_PORT, agora = Date.now(), google = Boolean(configDoGoogle()) }) {
  // Account created with Google: there is no password to remember. With Google turned off after that, sign in through the terminal.
  if (!semConta(ws) && !Object.hasOwn(lerSenhas(ws), dono)) return { linhas: [!google ? `para entrar: ${SIGNIN_COMMAND}` : `para entrar, use o Continuar com Google em ${dominio ? `https://${dominio}` : `http://localhost:${porta}`}   (sem ele: ${SIGNIN_COMMAND})`], provas: {} };
  if (!semConta(ws)) return { linhas: [`usuário: ${usuarioDaPessoa(ws, dono)}`, "senha: a que você já tem (para trocar: docker compose exec revy revy senha)"], provas: {} };
  if (dominio) {
    const code = newCode();
    return { linhas: [`crie a sua conta: ${codeAddress(`https://${dominio}`, code)}   (vale 24 horas; para outro: ${SIGNIN_COMMAND} --codigo)`], provas: { REVY_CODIGO_INICIAL: `${proofHash(normalizeCode(code))}.${agora + CODE_MS}` } };
  }
  if (existsSync(arquivoConexao(ws, "sessoes-painel"))) return { linhas: [`para entrar: ${SIGNIN_COMMAND}`], provas: {} };
  const ticket = newTicket();
  return { linhas: [`para entrar, abra: ${ticketAddress(`http://localhost:${porta}`, ticket)}   (vale uma vez, por 15 minutos; depois: ${SIGNIN_COMMAND})`], provas: { REVY_BILHETE_INICIAL: `${proofHash(ticket)}.${agora + FIRST_TICKET_MS}` } };
}

// The gh login is git's (the Developer's, through the dashboard). In home, and not in the image: the server git ignores the
// system configuration (ops/claude-code/safe-git.mjs), and the backup does not bring .gitconfig.
export function connectGitToGithub(home) {
  const r = spawnSync("git", ["config", "--file", join(home, ".gitconfig"), "--replace-all", "credential.https://github.com.helper", "!gh auth git-credential", "gh auth git-credential"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`não gravei o .gitconfig: ${r.stderr?.trim() || r.error?.code}`);
}

// compose's depends_on waits for the database on `up`, but not when Docker restarts the containers on its own.
async function openDatabase(ws) {
  const database = abrir(lerVariaveis(ws).BRAIN_DB_URL);
  if (await ateDarCerto(() => saude(database), { limiteMs: 90_000, passoMs: 1_000, dormir: dormirDeVerdade })) return database;
  await database.fechar().catch(() => {});
  throw new Error("o banco não respondeu em 90 s: veja docker compose logs banco");
}

async function seed(ws, banco, log) {
  if (existsSync(join(ws, "config", "demo.json"))) return;
  const { semearDemo } = await import("../operations/demo.mjs");
  // A real installation someone started with REVY_DEMO=1 is refused by the seeder: it starts as it was.
  try { await semearDemo(ws, { banco }); log("demo: a Duarte Contabilidade está pronta"); } catch (e) { log(`demo: ${e.message}`); }
}

// Claude Code does not go in the image: it is not ours to redistribute. Downloads in the background, at a fixed version, to home. It is some
// 170 MB, and a network drop midway is common (22 Dec 2026, on Windows): retries by itself, ever more spaced, until it works.
export const CLAUDE_WAITS_MS = [10_000, 60_000, 5 * 60_000, 15 * 60_000];
export async function installClaude({ casa, motor, log, npm = rodarNpm, dormir = dormirDeVerdade }) {
  const version = JSON.parse(readFileSync(join(motor, "package.json"), "utf8")).brain.claudeCode;
  const folder = join(casa, ".local", "share", "claude-code"), packageFolder = join(folder, "node_modules", "@anthropic-ai", "claude-code");
  const readPackage = () => { try { return JSON.parse(readFileSync(join(packageFolder, "package.json"), "utf8")); } catch { return null; } };
  const shortcut = join(casa, ".local", "bin", "claude");
  if (readPackage()?.version === version && existsSync(shortcut)) return;
  log("Claude: baixando (só na primeira vez); o resto já funciona");
  mkdirSync(folder, { recursive: true });
  const executar = (cmd, args, options) => new Promise((finish) => {
    const p = spawn(cmd, args, { ...options, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    p.stderr.on("data", (d) => { stderr = (stderr + d).slice(-4000); });
    p.on("error", (e) => finish({ status: 1, stdout: "", stderr: e.message }));
    p.on("close", (status) => finish({ status, stdout: "", stderr }));
  });
  let bin;
  for (let n = 1; ; n++) {
    const r = await npm(["install", "--prefix", folder, "--no-fund", "--no-audit", "--save-exact", `@anthropic-ai/claude-code@${version}`], { cwd: folder, executar });
    bin = readPackage()?.bin?.claude;
    if (r.status === 0 && bin) break;
    // The reason is the first line of the error that says something: around it npm puts code, folder, command and where it saved the log.
    const reason = String(r.stderr ?? "").split("\n").map((l) => l.replace(/^npm (error|ERR!)\s*/, "").trim()).find((l) => l && !/^(code|path|command|errno|syscall|signal)\b|complete log of this run/.test(l)) ?? "sem detalhe";
    const wait = CLAUDE_WAITS_MS[Math.min(n, CLAUDE_WAITS_MS.length) - 1];
    log(`Claude: o download não terminou; tento de novo sozinho em ${wait < 60_000 ? `${wait / 1000} s` : `${wait / 60_000} min`}. Se continuar, confira a internet e se há 1 GB livre no disco (${reason})`);
    await dormir(wait);
  }
  mkdirSync(dirname(shortcut), { recursive: true });
  rmSync(shortcut, { force: true });
  symlinkSync(join(packageFolder, bin), shortcut);
  log("Claude: pronto; entre na sua conta em Configuração");
}

// ---- services ----

export const CONTAINER_SERVICES = ({ ws, servico = null, navegador = false }) => [
  ...SERVICOS_DO_APP,
  ...(navegador ? ["xvfb", "novnc", "navegador"].map((nome) => ({ nome, sempre: true })) : []),
  ...(servico ? [{ nome: servico, sempre: true }] : []),
  {
    nome: "backup", aCadaMs: HOUR_MS, atrasoMs: HOUR_MS / 6, limiteMs: HOUR_MS,
    se: () => faltaBackupDeHoje(configDoBackup({ ...lerVariaveis(ws), BRAIN_PERFIL: lerCliente(ws).perfil ?? "" })),
  },
];

// Whoever has the tunnel token serves at the dashboard address: only its service receives it, not the agents' shell. The dashboard always
// carries both proofs, even if empty: so the workspace .env cannot put others.
export function serviceEnvironment(base, { ws, casa, motor = raizDoMotor(), nome, provas = {} }) {
  const { REVY_SENHA: _, TUNNEL_TOKEN, ...env } = base;
  return { ...ambienteComRaizes(ws, { env, motor }), ...(nome === "tunel" && { TUNNEL_TOKEN }), ...(nome === "painel" && { REVY_BILHETE_INICIAL: "", REVY_CODIGO_INICIAL: "", ...provas }), PATH: `${join(casa, ".local", "bin")}:${base.PATH}`, BRAIN_SUPERVISOR: "docker" };
}

// What the engine left in estado/servicos-pedidos (service.mjs): <name>.reiniciar and <name>, to start.
// The restart one only leaves the folder after served, because that is how the requester knows it is done.
export async function serveRequests(ws, supervisor) {
  const folder = join(ws, PEDIDOS_DO_APP);
  let names;
  try { names = readdirSync(folder); } catch { return; }
  await Promise.all(names.map(async (request) => {
    const file = join(folder, request);
    if (request.endsWith(PEDIDO_DE_REINICIO)) {
      await supervisor.reiniciar(request.slice(0, -PEDIDO_DE_REINICIO.length));
      return rmSync(file, { force: true });
    }
    rmSync(file, { force: true });
    supervisor.subir(request);
  }));
}

function startServices({ ws, casa, motor, servico, provas, log }) {
  rmSync(join(ws, PEDIDOS_DO_APP), { recursive: true, force: true }); // a request from before the stop no longer counts
  // After a crash Xvfb would find the old lock with a pid that today belongs to another process, and would not start.
  for (const leftover of ["/tmp/.X99-lock", "/tmp/.X11-unix/X99"]) rmSync(leftover, { force: true });
  const supervisor = criarSupervisor({
    servicos: CONTAINER_SERVICES({ ws, servico, navegador: withBrowser(process.env) }),
    iniciar: (nome) => openGroup(process.execPath, [join(motor, "ops", "operations", "service.mjs"), "rodar", nome, "--raiz", ws], { cwd: ws, env: serviceEnvironment(process.env, { ws, casa, motor, nome, provas }) }),
    matar: killGroup,
    // The timer runs start every minute: only crashes and what passed the limit stay in the log.
    log: (line) => { if (!/: subiu \(pid/.test(line)) log(line); },
  });
  supervisor.ligar();
  let serving = false;
  const timer = setInterval(async () => {
    if (serving) return;
    serving = true;
    try { await serveRequests(ws, supervisor); } catch (e) { log(`pedidos: ${e.message}`); } finally { serving = false; }
  }, 200);
  return { desligar: async () => { clearInterval(timer); await supervisor.desligar({ prazoMs: 25_000 }); } };
}

async function start({ ws, casa, motor, log }) {
  const { dominio, servico } = publicAddress();
  const dono = await prepareWorkspace(ws, { senhaDoBanco: readDatabasePassword() });
  connectGitToGithub(casa);
  const database = await openDatabase(ws);
  try {
    await migrar(database);
    if (process.env.REVY_DEMO === "1") await seed(ws, database, log);
  } finally { await database.fechar().catch(() => {}); }

  const porta = process.env.REVY_PORTA || DASHBOARD_PORT, { linhas, provas } = firstSignIn(ws, { dono, dominio, porta });
  const services = startServices({ ws, casa, motor, servico, provas, log });
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, async () => { log("parando"); await services.desligar(); process.exit(0); });
  installClaude({ casa, motor, log }).catch((e) => log(`Claude: ${e.message}`));

  const responds = async (url, serve) => { try { return await serve(await fetch(url, { signal: AbortSignal.timeout(3_000) })); } catch { return false; } };
  const waitFor = (check, limiteMs) => ateDarCerto(check, { limiteMs, passoMs: 1_000, dormir: dormirDeVerdade });
  const logCommand = (name) => `docker compose exec revy revy registro ${name}`;
  if (!(await waitFor(() => responds(`http://127.0.0.1:${DASHBOARD_PORT}/saude`, (r) => r.status === 200), 120_000))) return log(`o painel não respondeu; veja: ${logCommand("painel")}`);
  log(`painel: http://localhost:${porta}`);
  if (dominio) log(`na internet: https://${dominio}   (${servico ? `se não abrir em 2 minutos: ${logCommand(servico)}` : "sem TUNNEL_TOKEN nem compose.dominio.yml, quem o atende é um proxy seu"})`);
  linhas.forEach((line) => log(line));
  const gateway = lerVariaveis(ws).BRAIN_GATEWAY_PORTA;
  if (await waitFor(() => responds(`http://127.0.0.1:${gateway}/readyz`, async (r) => (await r.json()).ready === true), 240_000)) log("agentes: prontos");
  else log(`os agentes não ficaram prontos; veja: ${logCommand("gateway")}`);
}

// ---- registro ----

// No path in the command: Windows Git Bash swaps `/home/...` for a computer folder before Docker sees it.
export function readServiceLog(ws, name, { linhas = 50 } = {}) {
  const folder = join(ws, ".git"), pattern = /^brain-servico-([a-z-]+)\.log$/;
  const names = existsSync(folder) ? readdirSync(folder).map((f) => pattern.exec(f)?.[1]).filter(Boolean).sort() : [];
  if (!names.includes(name)) throw new Error(`uso: revy registro <serviço>. Com registro aqui: ${names.join(", ") || "nenhum"}`);
  return readFileSync(join(folder, `brain-servico-${name}.log`), "utf8").trimEnd().split("\n").slice(-linhas).join("\n");
}

// ---- backup and restore ----

const timeStamp = (now) => new Date(now).toISOString().slice(0, 19).replaceAll(":", "");

// The day's backup is never overwritten: the second of the same day (another update, or a manual request) goes to a folder with the time.
export function backupDestination(profile, { pasta = BACKUPS, agora = Date.now() } = {}) {
  return listarBackups(pasta, profile).some((name) => name.includes(diaDe(agora))) ? join(pasta, `extra-${timeStamp(agora)}`) : pasta;
}

// Of the extras the last 5 stay; the day ones follow BACKUP_MANTER. Only after a good backup.
export function pruneExtras({ pasta = BACKUPS, manter = 5 } = {}) {
  const extras = readdirSync(pasta).filter((n) => /^extra-\d{4}-\d{2}-\d{2}T\d{6}$/.test(n)).sort().reverse();
  for (const old of extras.slice(manter)) rmSync(join(pasta, old), { recursive: true, force: true });
}

async function keepBackup(ws, destination) {
  mkdirSync(destination, { recursive: true });
  const r = await rodadaDoBackup({ raiz: ws, ambiente: { ...process.env, ...lerVariaveis(ws), BACKUP_DESTINO: destination, BRAIN_PERFIL: lerCliente(ws).perfil ?? "" } });
  if (r.status !== "ok") throw new Error(`o backup falhou: ${r.causa}`);
  return r.arquivo;
}

const revyIsUp = async () => { try { return (await fetch(`http://revy:${DASHBOARD_PORT}/saude`, { signal: AbortSignal.timeout(2_000) })).ok; } catch { return false; } };

// Swaps `target` for `source`. What there was goes after: a full disk midway does not leave the person without either.
function swapFolder(source, target) {
  const previous = `${target}.antes`;
  rmSync(previous, { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  if (existsSync(target)) renameSync(target, previous);
  renameSync(source, target);
  rmSync(previous, { recursive: true, force: true });
}

function restoreDatabase(url, dump) {
  const { args, env } = acessoDaUrl(url);
  // From scratch: a table only the current version has would be left behind and its migration would fail later.
  for (const [cmd, extraArgs] of [
    ["psql", ["-v", "ON_ERROR_STOP=1", "-q", "-c", "set client_min_messages = warning; drop schema public cascade; create schema public"]],
    ["pg_restore", ["--no-owner", "--single-transaction", "--exit-on-error", dump]],
  ]) {
    const r = spawnSync(cmd, [...args, ...extraArgs], { env: { ...process.env, ...env }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`${cmd} falhou: ${String(r.stderr ?? "").trim().split("\n").pop() || r.error?.code || "sem detalhe"}`);
  }
}

export async function restore({ ws, casa, arquivo, pedirChave, substituir = false, dePe = revyIsUp, log = console.log }) {
  if (await dePe()) throw new Error("o Revy Agents está no ar: rode antes docker compose stop revy");
  if (!existsSync(arquivo)) throw new Error(`não achei ${arquivo}`);
  const replacing = hasWorkspace(ws);
  if (replacing && !substituir) throw new Error("já existe um Revy Agents nestes volumes. Para pôr o backup no lugar dele, rode de novo com --substituir (antes eu guardo um backup do que está aqui)");
  const chave = await pedirChave();
  if (replacing) {
    // In a folder of its own: today's file in /backups may be exactly the one being restored.
    log(`guardei o que estava aqui em ${await keepBackup(ws, join(BACKUPS, `antes-de-restaurar-${timeStamp(Date.now())}`))}`);
  }
  const temporary = mkdtempSync(join(casa, ".restaurar-"));
  try {
    const opened = join(temporary, "backup");
    await restaurarBackup({ arquivo, pasta: opened, chave });
    const dump = join(opened, NOME_DUMP), workspace = join(opened, basename(ws));
    if (!existsSync(dump) || !hasWorkspace(workspace)) throw new Error("este arquivo não é um backup do Revy Agents no Docker; nada mudou");
    const database = `postgres://brain:${readDatabasePassword()}@banco:5432/brain`;
    restoreDatabase(database, dump);
    rmSync(dump);
    const profile = lerCliente(workspace).perfil;
    swapFolder(workspace, ws);
    // Claude, gh and browser logins, with the path relative to home; what is left at the root is the OpenClaw state.
    for (const name of [".claude", ".claude-contas", ".config", ".local"]) {
      if (!existsSync(join(opened, name))) continue;
      cpSync(join(opened, name), join(casa, name), { recursive: true, force: true, verbatimSymlinks: true });
      rmSync(join(opened, name), { recursive: true, force: true });
    }
    swapFolder(opened, join(casa, `.openclaw${profile ? `-${profile}` : ""}`));
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  log("backup no lugar. Agora: docker compose up -d");
}

// ---- command line ----

const USAGE = "uso: revy [subir | entrar [--codigo] | senha | backup | chave | registro <serviço> | terminal <ligar | desligar | on | off> | restaurar <arquivo.gbb> [--substituir]]";

const ENGLISH_NAMES = { password: "senha", key: "chave", logs: "registro", restore: "restaurar" };

// English names for the revy commands, translated to the Portuguese ones before dispatch.
export function portugueseName([command, ...rest] = []) {
  return [ENGLISH_NAMES[command] ?? command, ...rest.map((arg) => (arg === "--replace" ? "--substituir" : arg))];
}

async function main(argv) {
  const [command, ...rest] = portugueseName(argv);
  const casa = homedir(), ws = raizDoWorkspace(), motor = raizDoMotor(), log = (line) => console.log(inLanguage(installationLanguage(ws), line));
  const requireInstalled = () => { if (!hasWorkspace(ws)) throw new Error("o Revy Agents ainda não foi instalado aqui: docker compose up -d"); };
  if (command === "subir") return start({ ws, casa, motor, log });
  if (command === "segredos") return createSecrets();
  if (command === "senha") { requireInstalled(); await pedirSenhaNova(ws, donoDe(lerPessoas(ws))); return log("senha trocada; vale no próximo login"); }
  if (command === "backup") {
    requireInstalled();
    const file = await keepBackup(ws, backupDestination(lerCliente(ws).perfil ?? ""));
    pruneExtras();
    return log(`backup feito: ${file}`);
  }
  if (command === "registro") { requireInstalled(); return console.log(readServiceLog(ws, rest[0])); }
  if (command === "terminal") { requireInstalled(); return log(setTerminal(ws, rest[0])); }
  if (command === "chave") { requireInstalled(); return log(lerVariaveis(ws).BACKUP_CHAVE); }
  const file = rest.find((a) => !a.startsWith("--"));
  if (command === "restaurar" && file) {
    const pedirChave = async () => process.env.BACKUP_CHAVE?.trim() || (await lerEscondido(inLanguage(installationLanguage(ws), "Chave do backup: "))).trim();
    return restore({ ws, casa, arquivo: resolve(BACKUPS, file), pedirChave, substituir: rest.includes("--substituir"), log });
  }
  throw new Error(USAGE);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(inLanguage(installationLanguage(raizDoWorkspace()), e.message)); process.exit(1); });
}
