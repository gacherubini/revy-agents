// Mode B heavy steps, in a separate process (the app running as Node), so window does not freeze.
// Uses the same functions of the terminal installer (ops/operations/install-*.mjs): no duplicated workspace logic.
//
//   <node> task.mjs workspace   creates or completes workspace (template, git, owner, .env, first commit), without password
//   <node> task.mjs baixar      OpenClaw at engine fixed version (from installer, or npm) and Claude Code at app fixed
//                                 version, in data folder
//   <node> task.mjs migrar      creates `brain` database if missing and runs migrations
//   <node> task.mjs parar       kills this workspace's services (for app to start anew)
//   <node> task.mjs open-backup decrypts a backup into a private folder and says what is in it (restore.mjs)
//   <node> task.mjs weigh-install  how much a copy of the installation that is here takes (restore.mjs)
//   <node> task.mjs keep-copy   a backup of the installation that is here, before a restore replaces it (restore.mjs)
//   <node> task.mjs build-restore  from an opened backup, builds folder, agent state, logins and database beside their places (restore.mjs)
//
// Request arrives as JSON on stdin. Each stdout line is a JSON:
// { passo, texto, fracao?, teto? } for progress, { ok: true, ... } at end, or { erro } (without secret). `fracao` (0 to 1)
// is how much of the step really walked; `teto`, how far screen may advance alone (progress.js). Text is for
// who does not know npm or OpenClaw: technical names stay in log.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { extrairComTar, pacoteDaVersao } from "./openclaw-prebuilt.mjs";
import { trocarPortaDaUrl } from "./local-logic.mjs";
import { fracaoDoArquivo, leitorDoNpm, npmQueConta } from "./progress-npm.mjs";

// Electron's `fs` takes a .asar file for a folder, and a backup may bring a project that has one.
process.noAsar = true;

const dizer = (objeto) => process.stdout.write(`${JSON.stringify(objeto)}\n`);
const progresso = (passo, texto, extra = {}) => dizer({ passo, texto, ...extra });

// Step fraction notices: at most one per 200 ms (end of each milestone always passes).
function avisosDe(passo, texto) {
  let ultimo = 0, pendente = null, relogio = null;
  const mandar = () => { relogio = null; if (pendente) { progresso(passo, texto, pendente); pendente = null; ultimo = Date.now(); } };
  let dado = null;
  const avisar = (f) => {
    if (dado && f.fracao === dado.fracao && f.teto === dado.teto) return; // nothing new
    dado = f;
    pendente = f;
    if (relogio) return;
    const falta = 200 - (Date.now() - ultimo);
    if (falta <= 0) mandar();
    else relogio = setTimeout(mandar, falta);
  };
  avisar.fim = () => { clearTimeout(relogio); mandar(); };
  return avisar;
}

async function lerPedido() {
  let texto = "";
  for await (const parte of process.stdin) texto += parte;
  return JSON.parse(texto || "{}");
}

const doMotor = (motor, rel) => import(pathToFileURL(join(motor, ...rel.split("/"))).href);

async function workspace({ motor, workspace: ws, nome, email }) {
  const W = await doMotor(motor, "ops/operations/install-workspace.mjs");
  const { gravarAtomico } = await doMotor(motor, "ops/common/util.mjs");
  const ehWorkspace = existsSync(join(ws, "config", "cliente.json"));
  if (!ehWorkspace && W.temOutrasCoisas(ws)) {
    throw new Error("Essa pasta já tem outras coisas. Escolha uma pasta vazia (ou a de um Revy Agents que já existia).");
  }
  mkdirSync(ws, { recursive: true });
  const texto = ehWorkspace ? "Conferindo a pasta da Revy" : "Criando a pasta da Revy";
  progresso("workspace", texto, { fracao: 0, teto: 0.3 });
  W.copiarModelo(ws);
  progresso("workspace", texto, { fracao: 0.3, teto: 0.5 });
  W.garantirGit(ws);
  // Name and email come from screen: count more than the person's git config (identidadeDoGit reads this file first).
  if (nome && email) gravarAtomico(join(ws, "config", "identidade-git.json"), JSON.stringify({ padrao: { nome, email }, repos: {} }, null, 2) + "\n");
  const identidade = await W.identidadeDoGit(ws, { terminal: false });
  const { donoDe, lerPessoas } = await doMotor(motor, "ops/people/person.mjs");
  const donoDeAntes = donoDe(lerPessoas(ws)); // reopening in a folder already Revy Agents keeps its owner
  const dono = W.registrarDono(ws, donoDeAntes ?? W.donoDaInstalacao({ dono: nome, nomeGit: identidade.nome }));
  progresso("workspace", texto, { fracao: 0.5, teto: 0.7 });
  const { portas } = await W.prepararEnv(ws);
  progresso("workspace", texto, { fracao: 0.7, teto: 0.9 });
  W.primeiroCommit(ws, { identidade });
  progresso("workspace", texto, { fracao: 1, teto: 1 });
  dizer({ ok: true, dono, portas });
}

// Claude Code binary comes in a per-platform package, one file npm extracts while downloading: its size
// on disk, against registry `unpackedSize`, is this step's real progress.
const PACOTE_DO_BINARIO = `@anthropic-ai/claude-code-${process.platform}-${process.arch}`;
async function tamanhoNoRegistro(pacote, versao) {
  const registro = (process.env.npm_config_registry || "https://registry.npmjs.org/").replace(/\/?$/, "/");
  try {
    const r = await fetch(`${registro}${pacote.replace("/", "%2f")}/${versao}`, { signal: AbortSignal.timeout(5000) });
    return r.ok ? Number((await r.json())?.dist?.unpackedSize) || null : null;
  } catch { return null; }
}

// The OpenClaw that came in installer (resources/openclaw/), if fixed version: seconds instead of minutes. Returns null
// if ready, or why not (then npm, the backup).
async function doInstalador(R, motor, fixa, pasta) {
  const pacote = pacoteDaVersao(pasta, fixa);
  if (!pacote) return "o instalador não trouxe esta versão";
  const texto = "Só na primeira vez";
  const avisar = avisosDe("openclaw", texto);
  avisar({ fracao: 0, teto: 0.1 });
  const aoAndar = (f) => avisar({ fracao: Math.round(f * 1000) / 1000, teto: Math.min(0.99, Math.round((f + 0.1) * 1000) / 1000) });
  try {
    await R.instalarDoPacote({ motor, arquivo: pacote.arquivo, extrair: extrairComTar({ entradas: pacote.entradas, aoAndar }) });
  } catch (e) {
    avisar.fim();
    return String(e?.message ?? e);
  }
  avisar.fim();
  progresso("openclaw", texto, { fracao: 1, teto: 1 });
  return null;
}

// `soClaude`: the Developer working for a server (computer.mjs) has no gateway here, so OpenClaw stays out.
async function baixar({ motor, runtime, claude, claudeCode, node, npm, openclawPronto, soClaude = false }) {
  const R = await doMotor(motor, "ops/operations/install-runtime.mjs");
  const fixa = R.versaoFixa(motor);
  let openclaw = "em-dia", semInstalador = null;
  if (soClaude) openclaw = "fora";
  else if (R.runtimeEmDia(motor)) progresso("openclaw", "Já está aqui", { fracao: 1, teto: 1 });
  else if (!(semInstalador = await doInstalador(R, motor, fixa, openclawPronto))) openclaw = "instalador";
  else {
    openclaw = "npm";
    const texto = "Na primeira vez leva uns minutos";
    progresso("openclaw", texto, { fracao: 0, teto: 0.12 });
    const avisar = avisosDe("openclaw", texto);
    const ler = leitorDoNpm({ raiz: "openclaw" });
    await R.instalarRuntime({ motor, node, npm, executar: npmQueConta((l) => { const f = ler(l); if (f) avisar(f); }) });
    avisar.fim();
    progresso("openclaw", texto, { fracao: 1, teto: 1 });
  }
  const exe = join(claude, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  const versao = (() => { try { return JSON.parse(readFileSync(join(claude, "node_modules", "@anthropic-ai", "claude-code", "package.json"), "utf8")).version; } catch { return null; } })();
  if (versao === claudeCode && existsSync(exe)) progresso("claude", "Já está aqui", { fracao: 1, teto: 1 });
  else {
    const texto = "Também só na primeira vez";
    progresso("claude", texto, { fracao: 0, teto: 0.05 });
    mkdirSync(claude, { recursive: true });
    const avisar = avisosDe("claude", texto);
    const esperado = tamanhoNoRegistro(PACOTE_DO_BINARIO, claudeCode);
    const binario = join(claude, "node_modules", ...PACOTE_DO_BINARIO.split("/"), process.platform === "win32" ? "claude.exe" : "claude");
    // By log, until npm starts extracting binary (before that file may be previous version's); then by bytes.
    let medindo = null, comecou = false, acabou = false, doLog = { fracao: 0, teto: 0.05 };
    const ler = leitorDoNpm({
      raiz: "@anthropic-ai/claude-code",
      pesoDaRaiz: 0.05,
      aoComecarA: async (nome) => {
        if (nome !== PACOTE_DO_BINARIO || comecou) return;
        comecou = true;
        const total = await esperado;
        if (!total || acabou) return;
        medindo = setInterval(() => {
          const f = fracaoDoArquivo(binario, total);
          if (f !== null) avisar({ fracao: Math.round(Math.max(doLog.fracao, 0.05 + 0.9 * f) * 1000) / 1000, teto: 0.95 });
        }, 300);
      },
    });
    const r = await R.rodarNpm(["install", "--prefix", claude, "--no-fund", "--no-audit", "--save-exact", `@anthropic-ai/claude-code@${claudeCode}`], {
      cwd: claude, node, npm,
      executar: npmQueConta((l) => { const f = ler(l); if (f) { doLog = f; if (!medindo) avisar(f); } }),
    });
    acabou = true;
    clearInterval(medindo);
    avisar.fim();
    if (r.status !== 0 || !existsSync(exe)) throw new Error(`o Claude Code não foi baixado: ${r.stderr.split(/\r?\n/).filter((l) => l.trim()).pop() ?? "sem detalhe"}`);
    progresso("claude", texto, { fracao: 1, teto: 1 });
  }
  dizer({ ok: true, runtime, claude: exe, openclaw, ...(semInstalador ? { semInstalador } : {}) });
}

async function migrar({ motor, url }) {
  const B = await doMotor(motor, "ops/common/database.mjs");
  progresso("banco", "Arrumando seus dados", { fracao: 0.6, teto: 0.75 });
  await createBase(B, url);
  const banco = B.abrir(url);
  try {
    progresso("banco", "Arrumando seus dados", { fracao: 0.7, teto: 0.95 });
    await B.migrar(banco);
  } finally {
    await banco.fechar().catch(() => {});
  }
  dizer({ ok: true });
}

// The URL's database, if missing.
async function createBase(B, url) {
  const u = new URL(url);
  const base = decodeURIComponent(u.pathname.slice(1));
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const adm = B.abrir(admin.toString());
  try {
    const { rows } = await adm.consultar("select 1 from pg_database where datname = $1", [base]);
    if (!rows.length) await adm.consultar(`create database "${base.replace(/"/g, "")}"`);
  } finally {
    await adm.fechar().catch(() => {});
  }
}

// Stops this workspace's services by `service.mjs parar` hunt (command line with --raiz, and the profile's orphan
// gateway taskkill /T misses: MinGit bash `exec` releases process from tree). App restarts them.
async function parar({ motor, workspace: ws, nomes }) {
  const S = await doMotor(motor, "ops/operations/service.mjs");
  const mortos = S.parar(nomes, { raiz: ws }).flatMap((r) => r.mortos);
  // The app opened by "Open the app" closes with dashboard, also when it is another one `exec` released from tree.
  if (nomes.includes("painel")) await (await doMotor(motor, "ops/pipeline/open-app.mjs")).fecharOQueFicou(ws);
  dizer({ ok: true, mortos });
}

// The mark ops/operations/crypto.mjs writes first. Asked here because it calls any short file incomplete, backup or not.
function startsLikeBackup(file) {
  const fd = openSync(file, "r"), start = Buffer.alloc(4);
  try { readSync(fd, start, 0, 4, 0); } finally { closeSync(fd); }
  return start.toString("latin1") === "GBB1";
}

// Opens a backup inside `folder` and looks at it. Answers { summary } or, for a refusal, { code } (the codes of restore.mjs).
async function readBackup({ motor, file, key, folder, pgRestore }, onProgress) {
  const { NOME_DUMP, restaurarBackup, runTar } = await doMotor(motor, "ops/operations/backup.mjs");
  const { donoDe, lerPessoas } = await doMotor(motor, "ops/people/person.mjs");
  const { nomeDe } = await doMotor(motor, "site/server/profile.mjs");
  const { MIGRACOES } = await doMotor(motor, "ops/common/database.mjs");
  const { arquivoPessoas } = await doMotor(motor, "ops/common/paths.mjs");
  const { lerCliente } = await doMotor(motor, "ops/common/client.mjs");
  const about = statSync(file);
  if (!about.isFile() || !startsLikeBackup(file)) return { code: "not-a-backup" };

  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const opened = join(folder, "files");
  let unpacked = about.size;
  // tar only says it failed: how much the files take and how much room there is tell a full disk.
  const executar = (args) => {
    if (args[0] !== "-xzf") return runTar(args);
    const room = freeIn(folder);
    unpacked = gunzippedSize(args[1]);
    const r = unpacked > room ? { status: 1 } : runTar(args);
    if (r.status === 0 || (unpacked <= room && freeIn(folder) > ALMOST_FULL)) return r;
    while (unpacked <= room) unpacked += 2 ** 32;
    throw Object.assign(new Error(), { code: "ENOSPC" });
  };
  try { await restaurarBackup({ arquivo: file, pasta: opened, chave: key, executar }); } catch (e) {
    if (e.code === "ENOSPC" || /ENOSPC/.test(e.message)) return { code: "no-space", need: about.size + unpacked };
    // The file starts like a backup, so these are the key or a damaged file (crypto.mjs); the rest is this computer's (disk, permission).
    if (/^(BACKUP_CHAVE|arquivo cifrado incompleto|não foi possível decifrar)/.test(e.message)) return { code: "wrong-key-or-damaged" };
    throw e;
  }
  onProgress({ fracao: 0.9, teto: 1 });

  const has = (...path) => existsSync(join(opened, ...path));
  const name = readdirSync(opened).find((n) => lstatSync(join(opened, n)).isDirectory() && has(n, "config", "cliente.json"));
  if (!name) return { code: has(".env") || has("estado") ? "server-without-docker" : "not-a-backup" };
  const ws = join(opened, name);
  if (!has(NOME_DUMP) || !has(name, ".env") || !existsSync(arquivoPessoas(ws))) return { code: "incomplete" };
  // A Revy folder with the same name (a Mac and Windows don't tell Agents from agents): the agents' chats were unpacked inside it.
  if (name.toLowerCase() === "agents") return { code: "incomplete" };
  let owner, slug, hadFullAccess, perfil;
  try {
    slug = donoDe(lerPessoas(ws)) ?? null;
    owner = slug && nomeDe(ws, slug); // the name the dashboard shows
    hadFullAccess = JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8")).terminal === true;
    // The app's own name when the folder has none: the engine doesn't run an installation of the app on OpenClaw's default profile.
    perfil = lerCliente(ws, { registrar() {} }).perfil ?? "revy";
  } catch { return { code: "incomplete" }; }

  const applied = appliedMigrations({ pgRestore, opened, dump: NOME_DUMP });
  if (!applied.length) return { code: "incomplete" };
  const known = readdirSync(MIGRACOES);
  if (applied.some((m) => !known.includes(m))) return { code: "newer-version" };
  // tar keeps when the dump was written: an instant, which the date in `pg_restore --list` (no time zone) is not.
  const summary = { madeAt: statSync(join(opened, NOME_DUMP)).mtimeMs, bytes: about.size, owner, hadFullAccess };
  const workspace = sizeOf(ws), dumpSize = statSync(join(opened, NOME_DUMP)).size;
  return { summary, found: { name, perfil, slug, sizes: { workspace, state: sizeOf(opened) - workspace, dump: dumpSize } } };
}

const ALMOST_FULL = 16 * 1024 * 1024;
const freeIn = (folder) => { const s = statfsSync(folder); return s.bavail * s.bsize; };
// gzip ends with the size of what it holds, modulo 4 GiB.
function gunzippedSize(file) {
  const fd = openSync(file, "r"), end = Buffer.alloc(4);
  try { readSync(fd, end, 0, 4, statSync(file).size - 4); } finally { closeSync(fd); }
  return end.readUInt32LE();
}
// What a file or folder takes on disk, in blocks of 4 KB.
function sizeOf(path) {
  const s = lstatSync(path);
  return s.isDirectory() ? readdirSync(path).reduce((sum, n) => sum + sizeOf(join(path, n)), 4096) : Math.ceil(s.size / 4096) * 4096;
}

// Names in table `migracoes`, read from the dump without a server; none when the dump can't be read or doesn't have it.
function appliedMigrations({ pgRestore, opened, dump }) {
  const r = spawnSync(pgRestore, ["--data-only", "--table=migracoes", "-f", "-", dump], { cwd: opened, encoding: "utf8", windowsHide: true, env: { ...process.env, LC_ALL: "C" } });
  // pg_restore itself leaves with 0 or 1. Anything else is a program that didn't run, not a bad backup.
  if (r.status !== 0 && r.status !== 1) throw Object.assign(new Error(), { code: `pg_restore: ${r.error?.code ?? r.signal ?? r.status}` });
  const [, columns, rows] = /^COPY \S+ \((.+)\) FROM stdin;\r?\n([\s\S]*?)^\\\./m.exec(r.stdout) ?? [];
  if (r.status === 1 || !rows) return [];
  const at = columns.split(", ").indexOf("nome");
  return rows.split(/\r?\n/).filter(Boolean).map((row) => row.split("\t")[at]);
}

async function openBackup(pedido) {
  const text = "Abrindo o backup", onProgress = (f) => progresso("open", text, f);
  onProgress({ fracao: 0, teto: 0.9 });
  try { dizer({ ok: true, ...(await readBackup(pedido, onProgress)) }); }
  catch (e) { throw new Error(fixedCause(e)); }
}

// What a backup has at its root besides the workspace, the dump and the agents' state: paths relative to home.
const FROM_HOME = [".claude", ".claude-contas", ".config", ".local"];
// A pipe or a socket some program left has nothing to copy, and `cp` stops at one.
const hasContent = (path) => { const s = lstatSync(path); return s.isFile() || s.isDirectory() || s.isSymbolicLink(); };
const copyTree = (from, to) => cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE, filter: hasContent });
const isFolder = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };

// `files` and `database`: what a copy of this installation takes before compression. `backups`: the folder where it goes.
async function weighInstall({ motor, workspace: ws, state, home, database }) {
  const { defaultFolder, sizeOfBackup } = await doMotor(motor, "ops/operations/backup.mjs");
  const tables = join(database, "base");
  try { dizer({ ok: true, backups: defaultFolder(home), files: sizeOfBackup({ raiz: ws, estado: state, casa: home }), database: isFolder(tables) ? sizeOf(tables) : 0 }); }
  catch (e) { throw new Error(fixedCause(e)); }
}

// The installation that is here in a file of its own, which the pasted `key` opens: the same as the daily backup, but outside its count, and
// it goes to no cloud. `folder` is where it stays. Answers { file }, or { code, reason }: folder, database or files.
async function keepCopy({ motor, workspace: ws, home, perfil, state, key, folder, database, stages, postgres }) {
  const { createDefaultFolder, despejarPorUrl, fazerBackup, runTar } = await doMotor(motor, "ops/operations/backup.mjs");
  const { lerVariaveis } = await doMotor(motor, "ops/common/env-file.mjs");
  const texto = "Guardando uma cópia do que está aqui", tmp = join(stages.home, "copy"), toolOf = (name) => join(postgres, process.platform === "win32" ? `${name}.exe` : name);
  let reason = "folder";
  try {
    progresso("keep", texto, { fracao: 0, teto: 0.3 });
    createDefaultFolder(home);
    mkdirSync(folder, { mode: 0o700 });
    mkdirSync(tmp, { mode: 0o700 });

    reason = "database";
    // An installation whose first opening stopped halfway has no database or agents yet: empty ones go, so that the copy is whole.
    const born = existsSync(join(database, "PG_VERSION")), pg = born ? database : join(stages.data, "no-pg");
    const env = born ? lerVariaveis(ws) : await fillDatabase({ motor, postgres, pg, dump: null });
    const { server, port } = await turnOn({ motor, postgres, pg, password: env.BRAIN_DB_SENHA });
    let dump;
    process.env.BRAIN_PG_DUMP = toolOf("pg_dump");
    try { dump = despejarPorUrl({ url: trocarPortaDaUrl(env.BRAIN_DB_URL, port), tmp }); }
    // Without the stage the app died, and another opening already took care of this database.
    finally { if (existsSync(stages.data)) await server.parar(); }
    progresso("keep", texto, { fracao: 0.3, teto: 0.95 });

    reason = "files";
    const agents = existsSync(state) && readdirSync(state).some((n) => !["cache", "tmp", "npm"].includes(n)), agentsState = agents ? state : join(stages.home, "no-state");
    if (!agents) mkdirSync(join(agentsState, "agents"), { recursive: true });
    const executar = (args) => {
      const r = runTar(args);
      if (r.status !== 0 && freeIn(tmp) < ALMOST_FULL) throw Object.assign(new Error(), { code: "ENOSPC" });
      return r;
    };
    const { arquivo } = await fazerBackup({ raiz: ws, estado: agentsState, destino: folder, perfil, chave: key.trim(), casa: home, tmp, executar, despejar: () => dump, workspaceInteiro: true, everyFile: true });
    // On the disk for good before anything is replaced, even if the power goes.
    const fd = openSync(arquivo, "r+");
    try { fsyncSync(fd); } finally { closeSync(fd); }
    progresso("keep", texto, { fracao: 1, teto: 1 });
    return { file: arquivo };
  } catch (e) {
    const full = ["ENOSPC", "disk-full"].includes(e.code) || freeIn(stages.home) < ALMOST_FULL;
    return { code: full ? "no-space" : "copy-failed", reason: e.code === "folder-not-writable" ? "folder" : reason, cause: fixedCause(e) };
  }
}

// Builds everything in the three `stages` (private folders beside the final places) and touches nothing else. Answers { moves, backupFolder }:
// which piece goes where (`to` is missing here, or is what restore.mjs already checked), or { code } for a refusal.
async function buildRestore({ motor, opened, name, perfil, key, folder, home, fullAccess, ghConfig, database, stages, postgres }) {
  const { NOME_DUMP, defaultFolder } = await doMotor(motor, "ops/operations/backup.mjs");
  const { lerVariaveis, setVariables } = await doMotor(motor, "ops/common/env-file.mjs");
  const ws = join(stages.folder, "workspace"), state = join(stages.home, "state"), pg = join(stages.data, "pg");
  let step = "files";
  try {
    let texto = "Preparando os arquivos";
    progresso(step, texto, { fracao: 0, teto: 0.6 });
    await copyTree(join(opened, name), ws);
    progresso(step, texto, { fracao: 0.6, teto: 0.95 });
    mkdirSync(state, { mode: 0o700 });
    for (const n of readdirSync(opened)) if (![name, NOME_DUMP, ...FROM_HOME].includes(n)) await copyTree(join(opened, n), join(state, n));
    const moves = [{ from: ws, to: folder }, { from: state, to: join(home, `.openclaw${perfil && `-${perfil}`}`) }, { from: pg, to: database }];

    const env = lerVariaveis(ws), docker = /@banco[:/]/.test(env.BRAIN_DB_URL ?? "");
    for (const { file, to } of missingLogins({ opened, home, ghConfig: docker ? ghConfig : join(home, ".config", "gh") })) {
      const from = join(stages.home, `login-${moves.length}`);
      await copyTree(file, from);
      moves.push({ from, to, login: true });
    }
    const before = env.BACKUP_DESTINO?.trim(), lost = Boolean(before) && (docker || !isAbsolute(before) || !isFolder(before));
    setVariables(ws, {
      BACKUP_CHAVE: key.trim(), PAINEL_DOMINIO: null, PAINEL_APPS_DOMINIO: null, ...(env.BRAIN_NAVEGADOR === "servico" && { BRAIN_NAVEGADOR: null }), ...(lost && { BACKUP_DESTINO: null }),
    });
    await ownClient(motor, ws, { perfil, fullAccess });
    pointWorktrees(ws, folder);
    progresso(step, texto, { fracao: 1, teto: 1 });

    step = "chats";
    texto = "Preparando as conversas";
    progresso(step, texto, { fracao: 0, teto: 0.3 });
    setVariables(ws, await fillDatabase({ motor, postgres, pg, dump: join(opened, NOME_DUMP), onProgress: (f) => progresso(step, texto, f) }));
    progresso(step, texto, { fracao: 1, teto: 1 });
    return { moves, backupFolder: lost ? { before, now: defaultFolder(home) } : null };
  } catch (e) {
    const where = step === "files" ? [stages.folder, stages.home] : [stages.data];
    const full = e.code === "ENOSPC" || where.some((f) => freeIn(f) < ALMOST_FULL) || (step === "chats" && ["initdb.saida", "postgres.log"].some((f) => NO_ROOM.test(readOr(join(stages.data, f)))));
    return { code: full ? "no-space" : step === "files" ? "place-failed" : "database-failed", cause: fixedCause(e) };
  }
}
const NO_ROOM = /No space left on device|not enough space on the disk/i;
const readOr = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };

// The logins the backup has and this computer doesn't: { file, to }. Docker's GitHub login was Revy's own, so it goes to the app's folder.
function missingLogins({ opened, home, ghConfig }) {
  const inside = (...path) => { try { return readdirSync(join(opened, ...path)); } catch { return []; } };
  const claude = [[".claude", ".credentials.json"], ...inside(".claude-contas").map((n) => [".claude-contas", n, ".credentials.json"])].map((path) => ({ file: join(opened, ...path), to: join(home, ...path) }));
  const github = existsSync(join(ghConfig, "hosts.yml")) ? [] : inside(".config", "gh").map((n) => ({ file: join(opened, ".config", "gh", n), to: join(ghConfig, n) }));
  return [...claude, ...github].filter(({ file, to }) => existsSync(file) && !existsSync(to));
}

// cliente.json for this app: local, with a profile, without Docker's Screen item, and with the access the person chose on the screen.
async function ownClient(motor, ws, { perfil, fullAccess }) {
  const { gravarAtomico } = await doMotor(motor, "ops/common/util.mjs");
  const { gravarAcesso } = await import("./local-mode.mjs");
  const file = join(ws, "config", "cliente.json"), client = JSON.parse(readFileSync(file, "utf8")), hidden = Array.isArray(client.ocultar) ? client.ocultar : [];
  if (client.local !== true || client.perfil !== perfil || !hidden.includes("tela")) gravarAtomico(file, JSON.stringify({ ...client, local: true, perfil, ocultar: [...new Set(["tela", ...hidden])] }, null, 2) + "\n");
  gravarAcesso(ws, fullAccess);
}

// The conversations' working copies inside the workspace: git keeps the whole path on both sides, and the folder has another one now.
function pointWorktrees(ws, folder) {
  const copies = join(ws, ".claude", "worktrees"), slashes = (p) => p.replaceAll("\\", "/");
  if (!isFolder(copies)) return;
  for (const id of readdirSync(copies)) {
    const own = join(ws, ".git", "worktrees", id), pointer = join(copies, id, ".git");
    if (!isFolder(own)) continue;
    writeFileSync(join(own, "gitdir"), `${slashes(join(folder, ".claude", "worktrees", id, ".git"))}\n`);
    if (existsSync(pointer) && lstatSync(pointer).isFile()) writeFileSync(pointer, `gitdir: ${slashes(join(folder, ".git", "worktrees", id))}\n`);
  }
}

// Turns on the database in `pg`, in the first free port.
async function turnOn({ motor, postgres, pg, password }) {
  const { bancoEmbutido } = await import("./database.mjs");
  const { primeiraLivre } = await doMotor(motor, "ops/common/ports.mjs");
  let port = await primeiraLivre(5434);
  // Another program may take the port between the look and the start: then the next one.
  for (let left = 3; ; left--) {
    const server = bancoEmbutido({ bin: postgres, dados: pg, porta: port, senha: password });
    try { await server.subir(); return { server, port }; } catch (e) {
      const next = await primeiraLivre(port);
      if (!left || next === port) throw e;
      port = next;
    }
  }
}

// A new database with a password of its own, filled from the dump (empty without one), brought up to this engine's version and turned
// off. Returns its .env variables.
async function fillDatabase({ motor, postgres, pg, dump, onProgress = () => {} }) {
  const { bancoEmbutido } = await import("./database.mjs");
  const { acessoDaUrl } = await doMotor(motor, "ops/operations/backup.mjs");
  const B = await doMotor(motor, "ops/common/database.mjs");
  const password = randomBytes(24).toString("hex");
  await bancoEmbutido({ bin: postgres, dados: pg, senha: password }).criarSeFalta();
  const { server, port } = await turnOn({ motor, postgres, pg, password });
  const url = `postgres://brain:${password}@127.0.0.1:${port}/brain`, access = acessoDaUrl(url);
  try {
    await createBase(B, url);
    onProgress({ fracao: 0.3, teto: 0.85 });
    const r = dump && spawnSync(join(postgres, process.platform === "win32" ? "pg_restore.exe" : "pg_restore"), [...access.args, "--no-owner", "--single-transaction", "--exit-on-error", basename(dump)], {
      cwd: dirname(dump), stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...access.env, LC_ALL: "C" },
    });
    // What it prints may quote a row of the conversations: only the code goes on.
    if (r && r.status !== 0) throw Object.assign(new Error(), { code: NO_ROOM.test(r.stderr) ? "ENOSPC" : `pg_restore: ${r.error?.code ?? r.signal ?? r.status}` });
    onProgress({ fracao: 0.85, teto: 0.95 });
    const banco = B.abrir(url);
    try { await B.migrar(banco); } finally { await banco.fechar().catch(() => {}); }
  } finally { await server.parar(); }
  return { BRAIN_DB_SENHA: password, BRAIN_DB_URL: url, BRAIN_DB_PORTA: String(port) };
}

// Only a fixed cause or a code goes to the log: the message of a file error carries the path; a database one, what is in it.
const fixedCause = (e) => (e.causaFixa ? e.message : String(e.migracao ?? e.code ?? "erro inesperado"));

const PASSOS = { workspace, baixar, migrar, parar, "open-backup": openBackup, "weigh-install": weighInstall, "keep-copy": async (pedido) => dizer({ ok: true, ...(await keepCopy(pedido)) }), "build-restore": async (pedido) => dizer({ ok: true, ...(await buildRestore(pedido)) }) };
try {
  const passo = PASSOS[process.argv[2]];
  if (!passo) throw new Error(`passo desconhecido: ${process.argv[2]}`);
  await passo(await lerPedido());
  process.exitCode = 0;
} catch (e) {
  dizer({ erro: String(e?.message ?? e) });
  process.exitCode = 1;
}
