// Mode B heavy steps, in a separate process (the app running as Node), so window does not freeze.
// Uses the same functions of the terminal installer (ops/operations/install-*.mjs): no duplicated workspace logic.
//
//   <node> task.mjs workspace   creates or completes workspace (template, git, owner, .env, first commit), without password
//   <node> task.mjs baixar      OpenClaw at engine fixed version (from installer, or npm) and Claude Code at app fixed
//                                 version, in data folder
//   <node> task.mjs migrar      creates `brain` database if missing and runs migrations
//   <node> task.mjs parar       kills this workspace's services (for app to start anew)
//   <node> task.mjs open-backup decrypts a backup into a private folder and says what is in it (restore.mjs)
//
// Request arrives as JSON on stdin. Each stdout line is a JSON:
// { passo, texto, fracao?, teto? } for progress, { ok: true, ... } at end, or { erro } (without secret). `fracao` (0 to 1)
// is how much of the step really walked; `teto`, how far screen may advance alone (progress.js). Text is for
// who does not know npm or OpenClaw: technical names stay in log.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extrairComTar, pacoteDaVersao } from "./openclaw-prebuilt.mjs";
import { fracaoDoArquivo, leitorDoNpm, npmQueConta } from "./progress-npm.mjs";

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
  const banco = B.abrir(url);
  try {
    progresso("banco", "Arrumando seus dados", { fracao: 0.7, teto: 0.95 });
    await B.migrar(banco);
  } finally {
    await banco.fechar().catch(() => {});
  }
  dizer({ ok: true });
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
async function readBackup({ motor, file, key, folder, pgRestore }, aoAndar) {
  const { NOME_DUMP, restaurarBackup } = await doMotor(motor, "ops/operations/backup.mjs");
  const { donoDe, lerPessoas, nomeDoDono } = await doMotor(motor, "ops/people/person.mjs");
  const { MIGRACOES } = await doMotor(motor, "ops/common/database.mjs");
  const { arquivoPessoas } = await doMotor(motor, "ops/common/paths.mjs");
  const about = statSync(file);
  if (!about.isFile() || !startsLikeBackup(file)) return { code: "not-a-backup" };

  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const opened = join(folder, "files");
  try { await restaurarBackup({ arquivo: file, pasta: opened, chave: key }); } catch (e) {
    // The file starts like a backup, so these are the key or a damaged file (crypto.mjs); the rest is this computer's (disk, permission).
    if (/^(BACKUP_CHAVE|arquivo cifrado incompleto|não foi possível decifrar)/.test(e.message)) return { code: "wrong-key-or-damaged" };
    throw e;
  }
  aoAndar({ fracao: 0.9, teto: 1 });

  const has = (...path) => existsSync(join(opened, ...path));
  const name = readdirSync(opened).find((n) => has(n, "config", "cliente.json"));
  if (!name) return { code: has(".env") || has("estado") ? "server-without-docker" : "not-a-backup" };
  const ws = join(opened, name);
  if (!has(NOME_DUMP) || !has(name, ".env") || !existsSync(arquivoPessoas(ws))) return { code: "incomplete" };
  let owner, hadFullAccess;
  try {
    owner = nomeDoDono(ws) ?? donoDe(lerPessoas(ws)) ?? null;
    hadFullAccess = JSON.parse(readFileSync(join(ws, "config", "cliente.json"), "utf8")).terminal === true;
  } catch { return { code: "incomplete" }; }

  const applied = appliedMigrations({ pgRestore, opened, dump: NOME_DUMP });
  if (!applied.length) return { code: "incomplete" };
  const known = readdirSync(MIGRACOES);
  if (applied.some((m) => !known.includes(m))) return { code: "newer-version" };
  // tar keeps when the dump was written: an instant, which the date in `pg_restore --list` (no time zone) is not.
  return { summary: { madeAt: statSync(join(opened, NOME_DUMP)).mtimeMs, bytes: about.size, owner, hadFullAccess } };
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
  const texto = "Abrindo o backup", aoAndar = (f) => progresso("open", texto, f);
  aoAndar({ fracao: 0, teto: 0.9 });
  try { dizer({ ok: true, ...(await readBackup(pedido, aoAndar)) }); }
  // Only a fixed cause or a code: the message of a file error carries the path.
  catch (e) { throw new Error(e.causaFixa ? e.message : String(e.code ?? "erro inesperado")); }
}

const PASSOS = { workspace, baixar, migrar, parar, "open-backup": openBackup };
try {
  const passo = PASSOS[process.argv[2]];
  if (!passo) throw new Error(`passo desconhecido: ${process.argv[2]}`);
  await passo(await lerPedido());
  process.exitCode = 0;
} catch (e) {
  dizer({ erro: String(e?.message ?? e) });
  process.exitCode = 1;
}
