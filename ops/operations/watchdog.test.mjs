import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lerCliente } from "../common/client.mjs";
import { registrarErro } from "../common/errors.mjs";
import { idiomaDeTeste } from "../tests/language-fixture.mjs";
import { bellForProblem, bellForReturn } from "./bell-texts.mjs";
import { recordChange } from "./backup-result.mjs";
import { lerAvisos } from "./notices.mjs";
import { montarResumo, rodadaDoVigia as runWatchdog, verificar as checkWatchdog } from "./watchdog.mjs";
import { reiniciar } from "./service.mjs";
import { migrar } from "../common/database.mjs";
import { bancoDeTeste, semBanco, URL_TESTE } from "../tests/database-fixture.mjs";
import { arquivoCronsLog, arquivoPessoas } from "../common/paths.mjs";

const AGORA = Date.parse("2026-10-10T15:00:00Z");
const MIN = 60 * 1000;

const FREE_SPACE = "Libere espaço no computador onde o Revy Agents roda.";
// The other checks must not depend on the machine running the tests.
const healthyDisk = () => ({ bavail: 2_000_000, bsize: 1000 });
const verificar = (options) => checkWatchdog({ readDiskStats: healthyDisk, ...options });
const rodadaDoVigia = (options) => runWatchdog({ readDiskStats: healthyDisk, ...options });

// A folder with git and timer beat `haMin` minutes ago (null: timer never ran).
function raiz(haMin = 1) {
  const r = mkdtempSync(join(tmpdir(), "vigia-"));
  execFileSync("git", ["init", "-q", r]);
  mkdirSync(dirname(arquivoPessoas(r)), { recursive: true }); mkdirSync(dirname(arquivoCronsLog(r)), { recursive: true });
  if (haMin !== null) writeFileSync(join(r, ".git/brain-crons-estado.json"), JSON.stringify({ ultimaRodada: AGORA - haMin * MIN }));
  return r;
}

const pronto = async () => ({ json: async () => ({ ready: true, failing: [] }) });
const falhando = (...nomes) => async () => ({ json: async () => ({ ready: false, failing: nomes }) });
const caido = async () => { throw new Error("ECONNREFUSED"); };

test("disk: checks available blocks at the workspace and warns below 2 GB", async () => {
  const r = raiz();
  const options = { raiz: r, agora: AGORA, buscar: pronto, ambiente: {}, saudeDoBanco: async () => true };
  const readDiskStats = (path) => {
    assert.equal(path, r);
    return { bavail: 1_200_000, bfree: 5_000_000, bsize: 1000 };
  };
  assert.deepEqual(await verificar(options), []);
  assert.deepEqual(await verificar({ ...options, readDiskStats }), [
    { chave: "disk", detalhe: "O disco está quase cheio: 1.2 GB livres.", fazer: FREE_SPACE },
  ]);
  assert.deepEqual(await verificar({ ...options, readDiskStats: () => ({ bavail: 0, bsize: 1000 }) }), [
    { chave: "disk", detalhe: "O disco está quase cheio: 0.0 GB livres.", fazer: FREE_SPACE },
  ]);
  assert.deepEqual(await verificar({ ...options, readDiskStats: () => ({ bavail: 1_960_000, bsize: 1000 }) }), [
    { chave: "disk", detalhe: "O disco está quase cheio: 1.9 GB livres.", fazer: FREE_SPACE },
  ]);
});

test("disk: unavailable or invalid readings do not create problems", async () => {
  const options = { raiz: raiz(), agora: AGORA, buscar: pronto, ambiente: {}, saudeDoBanco: async () => true };
  for (const readDiskStats of [
    () => { throw new Error("EACCES"); },
    () => ({ bavail: -1, bsize: 1000 }),
    () => ({ bavail: 1000, bsize: 0 }),
  ]) {
    assert.deepEqual(await verificar({ ...options, readDiskStats }), []);
  }
});

test("disk: two consecutive readings, daily notice and confirmed recovery", async () => {
  const r = raiz();
  const sent = [], texts = [];
  const options = { raiz: r, buscar: pronto, ambiente: {}, saudeDoBanco: async () => true, enviar: async (m) => { sent.push(m.assunto); texts.push(m.texto); } };
  const lowDisk = () => ({ bavail: 1_200_000, bsize: 1000 });
  const unreadable = () => { throw new Error("EACCES"); };
  const round = async (mins, readDiskStats) => {
    const agora = AGORA + mins * MIN;
    writeFileSync(join(r, ".git/brain-crons-estado.json"), JSON.stringify({ ultimaRodada: agora }));
    return rodadaDoVigia({ ...options, agora, readDiskStats });
  };
  await round(0, lowDisk);
  await round(1, unreadable);
  await round(2, lowDisk);
  assert.deepEqual(sent, []);
  await round(3, lowDisk);
  await round(4, lowDisk);
  assert.deepEqual(sent, ["[brain] O disco está quase cheio: 1.2 GB livres."]);
  assert.ok(texts[0].includes(FREE_SPACE));
  await round(5, unreadable);
  assert.equal(sent.length, 1, "no recovery notice without a reading");
  await round(6, healthyDisk);
  assert.deepEqual(sent.slice(1), ["[brain] voltou: disco"]);
  await round(7, healthyDisk);
  assert.equal(sent.length, 2);
});

test("gateway ready and recent timer: no problem", async () => {
  assert.deepEqual(await verificar({ raiz: raiz(), agora: AGORA, buscar: pronto }), []);
});

test("queries /readyz of the local gateway", async () => {
  const urls = [];
  await verificar({ raiz: raiz(), agora: AGORA, buscar: async (url) => { urls.push(url); return pronto(); } });
  assert.deepEqual(urls, ["http://127.0.0.1:18789/readyz"]);
});

test("BRAIN_GATEWAY_PORTA changes the /readyz port", async () => {
  const urls = [];
  await verificar({ raiz: raiz(), agora: AGORA, buscar: async (url) => { urls.push(url); return pronto(); }, ambiente: { BRAIN_GATEWAY_PORTA: "18801" }, saudeDoBanco: async () => true });
  assert.deepEqual(urls, ["http://127.0.0.1:18801/readyz"]);
});

test("gateway down, failing channel and stopped timer become problems with own key", async () => {
  assert.deepEqual((await verificar({ raiz: raiz(), agora: AGORA, buscar: caido })).map((p) => p.chave), ["gateway"]);
  assert.deepEqual((await verificar({ raiz: raiz(), agora: AGORA, buscar: falhando("whatsapp") })).map((p) => p.chave), ["gateway:whatsapp"]);
  assert.deepEqual((await verificar({ raiz: raiz(), agora: AGORA, buscar: falhando() })).map((p) => p.chave), ["gateway:nao-pronto"]);
  assert.deepEqual((await verificar({ raiz: raiz(45), agora: AGORA, buscar: pronto })).map((p) => p.chave), ["timer"]);
  assert.deepEqual((await verificar({ raiz: raiz(null), agora: AGORA, buscar: pronto })).map((p) => p.chave), ["timer"]);
});

test("odd name in gateway list does not go to alert", async () => {
  const p = await verificar({ raiz: raiz(), agora: AGORA, buscar: falhando("whatsapp\r\nBcc: x", { a: 1 }) });
  assert.deepEqual(p.map((x) => x.chave), ["gateway:nao-pronto"]);
});

test("alerts only on second round in row, once a day, and warns on return", async () => {
  const r = raiz();
  const enviados = [];
  const enviar = async (m) => enviados.push(m.assunto);

  await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: caido, enviar });
  assert.deepEqual(enviados, []);
  await rodadaDoVigia({ raiz: r, agora: AGORA + 5 * MIN, buscar: caido, enviar });
  assert.deepEqual(enviados, ["[brain] gateway não respondeu em /readyz"]);
  await rodadaDoVigia({ raiz: r, agora: AGORA + 10 * MIN, buscar: caido, enviar });
  assert.equal(enviados.length, 1);

  writeFileSync(join(r, ".git/brain-crons-estado.json"), JSON.stringify({ ultimaRodada: AGORA + 14 * MIN }));
  const volta = await rodadaDoVigia({ raiz: r, agora: AGORA + 15 * MIN, buscar: pronto, enviar });
  assert.deepEqual(volta.problemas, []);
  assert.deepEqual(enviados.slice(1), ["[brain] voltou: gateway"]);
  await rodadaDoVigia({ raiz: r, agora: AGORA + 20 * MIN, buscar: pronto, enviar });
  assert.equal(enviados.length, 2);
});

test("one-round stumble (gateway starting) does not become email", async () => {
  const r = raiz();
  const enviados = [];
  const enviar = async (m) => enviados.push(m.assunto);
  await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: falhando("startup-sidecars"), enviar });
  await rodadaDoVigia({ raiz: r, agora: AGORA + MIN, buscar: pronto, enviar });
  await rodadaDoVigia({ raiz: r, agora: AGORA + 2 * MIN, buscar: falhando("startup-sidecars"), enviar });
  assert.deepEqual(enviados, []);
});

test("without configured email problem shows in result anyway", async () => {
  const r = raiz();
  await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: caido, ambiente: {} });
  const segunda = await rodadaDoVigia({ raiz: r, agora: AGORA + MIN, buscar: caido, ambiente: {} });
  assert.deepEqual(segunda.problemas.map((p) => p.chave), ["gateway"]);
  assert.deepEqual(segunda.emails, [{ chave: "gateway", resultado: "sem-canal" }]);
});

// Rounds five minutes apart, with the timer alive: only what each test breaks is a problem.
async function rounds(r, list) {
  const { error } = console;
  console.error = () => {};
  try {
    for (const { at, ...options } of list) {
      writeFileSync(join(r, ".git/brain-crons-estado.json"), JSON.stringify({ ultimaRodada: AGORA + at * MIN }));
      await rodadaDoVigia({ raiz: r, agora: AGORA + at * MIN, buscar: pronto, ambiente: {}, saudeDoBanco: async () => true, ...options });
    }
  } finally { console.error = error; }
}
const titles = (r) => lerAvisos(r).avisos.map((a) => a.titulo).sort();

test("without a channel, late backup, full disk and database down reach the bell once a day", async () => {
  const r = raiz();
  const broken = { ambiente: { BACKUP_DESTINO: destinoComBackup(40) }, saudeDoBanco: async () => false, readDiskStats: () => ({ bavail: 1_200_000, bsize: 1000 }) };
  await rounds(r, [{ at: 0, ...broken }]);
  assert.deepEqual(titles(r), []);
  await rounds(r, [5, 10, 15].map((at) => ({ at, ...broken })));
  const all = titles(r);
  assert.equal(all.length, 3, all.join("\n"));
  assert.match(all.join("\n"), /O banco de dados está fora do ar\.\nO disco está quase cheio: 1\.2 GB livres\.\nbackup atrasado: último em 08\/10,? 20:00/);
  await rounds(r, [{ at: 24 * 60, ...broken }]);
  assert.equal(titles(r).length, 6);
});

test("a channel that never works does not repeat the return notice in the bell, not even on the next days", async () => {
  const r = raiz();
  const enviar = async () => { throw new Error("canal fora"); };
  const down = { saudeDoBanco: async () => false, enviar };
  await rounds(r, [{ at: 0, ...down }, { at: 5, ...down }, { at: 10, enviar }, { at: 15, enviar }, { at: 24 * 60, enviar }, { at: 48 * 60, enviar }]);
  assert.deepEqual(titles(r), ["O banco de dados está fora do ar.", "O banco de dados voltou."]);
});

test("a problem that comes and goes says it is back once a day in the bell, and every time in the channel", async () => {
  const r = raiz(), sent = [];
  const enviar = async (m) => { sent.push(m.assunto); }, down = { saudeDoBanco: async () => false, enviar };
  const day = (start) => [0, 5].map((at) => ({ at: start + at, ...down })).concat([{ at: start + 10, enviar }], [15, 20].map((at) => ({ at: start + at, ...down })), [{ at: start + 25, enviar }]);
  await rounds(r, day(0));
  assert.deepEqual(titles(r), ["O banco de dados está fora do ar.", "O banco de dados voltou."]);
  assert.equal(sent.filter((s) => s === "[brain] voltou: banco").length, 2);
  await rounds(r, day(24 * 60));
  assert.equal(titles(r).length, 4);
});

test("every watchdog problem has plain words in the bell for when it breaks and when it is back, in both languages", (t) => {
  const keys = ["banco", "banco:migracao", "gateway", "gateway:telegram", "gateway:nao-pronto", "gateway:agente-travado", "timer", "timer-lento", "backup", "disk", "provedor:openai", "provedor:openai:piso", "cliente:repos"];
  // The backup and disk problems keep the watchdog's own sentence, already plain and translated by the alert.
  const texts = () => keys.flatMap((chave) => [...(["backup", "disk"].includes(chave) ? [] : bellForProblem({ chave }).lines), ...bellForReturn(chave).lines]);
  const pt = texts();
  for (const text of pt) assert.doesNotMatch(text, /gateway|timer|readyz|config\/|cliente\.json|provedor:|travado:|openai/i);
  assert.equal(new Set(keys.map((chave) => bellForReturn(chave).title)).size, keys.length);
  idiomaDeTeste(t, { instalacao: "en" });
  assert.deepEqual(texts().filter((text, i) => text === pt[i]), []);
});

test("digest brings only last 24 hours counts", () => {
  const r = raiz(3);
  const linha = (haHoras, resto) => JSON.stringify({ quando: new Date(AGORA - haHoras * 60 * MIN).toISOString(), ...resto });
  writeFileSync(arquivoCronsLog(r), [
    linha(2, { id: "c1", pessoa: "ana", destino: "ana", entregue: true }),
    linha(3, { id: "c2", pessoa: "ana", entregue: false, motivo: "nada a enviar" }),
    linha(4, { id: "c3", pessoa: "bia", erro: "consulta ao gateway falhou" }),
    linha(30, { id: "c1", pessoa: "ana", destino: "ana", entregue: true }),
    linha(1, { adiados: ["c9"] }),
  ].join("\n") + "\n");
  registrarErro(r, { pessoa: "ana", origem: "tool", tipo: "brain__ler", frase: "arquivo fora da lista", agora: AGORA - 60 * MIN });
  registrarErro(r, { origem: "timer", tipo: "sync", frase: "passo timer falhou", agora: AGORA - 26 * 60 * MIN });

  const texto = montarResumo({ raiz: r, agora: AGORA, problemas: [] }).join("\n");
  assert.match(texto, /^Tudo de pé\./);
  assert.match(texto, /Crons em 24 h: 1 entregues, 1 sem entrega, 1 com erro\./);
  assert.match(texto, /Erros registrados em 24 h: 1 \(tool 1\)\./);
  assert.doesNotMatch(texto, /ana|bia|arquivo fora da lista/);

  const comProblema = montarResumo({ raiz: r, agora: AGORA, problemas: [{ chave: "gateway", detalhe: "gateway não respondeu em /readyz" }] });
  assert.equal(comProblema[0], "PROBLEMAS AGORA: 1");
});

// A destination folder with backup written `haHoras` ago (null: empty folder).
function destinoComBackup(haHoras) {
  const d = mkdtempSync(join(tmpdir(), "vigia-backup-"));
  if (haHoras !== null) {
    const arquivo = join(d, "openclaw-2026-10-09.tgz");
    writeFileSync(arquivo, "x");
    const quando = new Date(AGORA - haHoras * 60 * MIN);
    utimesSync(arquivo, quando, quando);
  }
  return d;
}

test("backup: recent is no problem; late, missing or folder offline is", async () => {
  const chaves = async (ambiente) => (await verificar({ raiz: raiz(), agora: AGORA, buscar: pronto, ambiente })).map((p) => p.chave);
  assert.deepEqual(await chaves({ BACKUP_DESTINO: destinoComBackup(13) }), []);
  assert.deepEqual(await chaves({ BACKUP_DESTINO: destinoComBackup(35) }), []);
  assert.deepEqual(await chaves({ BACKUP_DESTINO: destinoComBackup(37) }), ["backup"]);
  assert.deepEqual(await chaves({ BACKUP_DESTINO: destinoComBackup(null) }), ["backup"]);
  assert.deepEqual(await chaves({ BACKUP_DESTINO: join(tmpdir(), "vigia-backup-nao-existe") }), ["backup"]);
});

test("backup: without BACKUP_DESTINO watchdog does not check, and another profile backup does not count", async () => {
  assert.deepEqual(await verificar({ raiz: raiz(), agora: AGORA, buscar: pronto, ambiente: {} }), []);
  const p = await verificar({ raiz: raiz(), agora: AGORA, buscar: pronto, ambiente: { BACKUP_DESTINO: destinoComBackup(1), BRAIN_PERFIL: "outro" } });
  assert.deepEqual(p, [{ chave: "backup", detalhe: "backup: nenhum arquivo na pasta de destino" }]);
});

test("backup: after a destination change the new folder has 36 hours to get its first copy", async () => {
  const r = raiz(), HOUR = 60 * MIN;
  recordChange(r, AGORA);
  const keys = async (hours, folder) => (await verificar({ raiz: r, agora: AGORA + hours * HOUR, buscar: pronto, ambiente: { BACKUP_DESTINO: folder } })).map((p) => p.chave).filter((k) => k !== "timer");
  const empty = destinoComBackup(null), old = destinoComBackup(100);
  assert.deepEqual([await keys(1, empty), await keys(35, empty), await keys(1, old)], [[], [], []]);
  assert.deepEqual([await keys(37, empty), await keys(37, old)], [["backup"], ["backup"]]);
  assert.deepEqual(await keys(1, join(tmpdir(), "vigia-backup-nao-existe")), ["backup"], "a folder that doesn't open is a problem right away");
});

test("late backup becomes email on second round, with last time and without path", async () => {
  const r = raiz();
  const destino = destinoComBackup(40);
  const enviados = [];
  const enviar = async (m) => enviados.push(m);
  const ambiente = { BACKUP_DESTINO: destino };
  await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: pronto, enviar, ambiente });
  await rodadaDoVigia({ raiz: r, agora: AGORA + 5 * MIN, buscar: pronto, enviar, ambiente });
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].assunto, /^\[brain\] backup atrasado: último em 08\/10,? 20:00$/);
  assert.ok(!enviados[0].texto.includes(destino));
});

test("configured database not answering becomes \"banco fora do ar\" problem; without configured, nothing", async () => {
  const raiz = mkdtempSync(join(tmpdir(), "vigia-banco-"));
  const buscar = async () => ({ json: async () => ({ ready: true }) });
  const fora = await verificar({ raiz, buscar, ambiente: {}, saudeDoBanco: async () => false });
  assert.ok(fora.some((p) => p.chave === "banco" && p.detalhe === "banco fora do ar"));
  const semUrl = await verificar({ raiz, buscar, ambiente: {} });
  assert.ok(!semUrl.some((p) => p.chave === "banco"));
  const caido = await verificar({ raiz, buscar, ambiente: { BRAIN_DB_URL: "postgres://brain:x@127.0.0.1:1/brain" } });
  assert.ok(caido.some((p) => p.chave === "banco"));
});

test("alert text cites neither email nor WhatsApp", async () => {
  const r = raiz();
  const textos = [];
  const enviar = async (m) => textos.push(m.texto);
  await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: caido, enviar });
  await rodadaDoVigia({ raiz: r, agora: AGORA + 5 * MIN, buscar: caido, enviar });
  assert.match(textos[0], /Um aviso por dia enquanto durar\./);
  assert.doesNotMatch(textos[0], /email|whatsapp/i);
});

// Gateway log as service.mjs writes: mark "--- <iso> gateway" each start, lines with ANSI color.
const cor = (t) => `\x1b[90m2026-11-11T16:07:55.818-03:00\x1b[39m \x1b[33m${t}\x1b[39m`;
const TRAVADO = cor('[state/agent-admission] agent database remains degraded agentId=gustavo paths=["/x/agents/gustavo/agent/openclaw-agent.sqlite"] reason="prepared model runtime publication was superseded"');
const TRAVADO_DE_NOVO = cor("[plugins] memory-core: standing intent maintenance failed: AgentDatabaseAdmissionError: Agent rita (/x/agents/rita/agent/openclaw-agent.sqlite): prepared model runtime publication was superseded");
function comLogDoGateway(r, ...subidas) {
  writeFileSync(join(r, ".git/brain-servico-gateway.log"), subidas.map((linhas, i) => [`--- 2026-11-11T1${i}:00:00.000Z gateway`, ...linhas].join("\n")).join("\n") + "\n");
  return r;
}

test("agent with database stuck in current startup becomes problem; older startups' no", async () => {
  const chaves = async (r) => (await verificar({ raiz: r, agora: AGORA, buscar: pronto })).filter((p) => p.chave.startsWith("gateway"));
  assert.deepEqual(await chaves(comLogDoGateway(raiz(), ["ok"])), []);
  assert.deepEqual(await chaves(comLogDoGateway(raiz(), [TRAVADO], ["ok"])), []);
  assert.deepEqual(await chaves(comLogDoGateway(raiz(), ["ok"], [TRAVADO, TRAVADO_DE_NOVO])), [
    { chave: "gateway:agente-travado", detalhe: "gateway de pé, mas o banco de gustavo, rita está travado (as conversas deles são recusadas)", agentes: ["gustavo", "rita"] },
  ]);
  assert.deepEqual(await chaves(raiz()), []);
});

test("stuck agent: restarts gateway at once, at most once every 30 minutes, and warns if it persists", async () => {
  const r = comLogDoGateway(raiz(), [TRAVADO]);
  const reinicios = [];
  const reiniciarGateway = async () => { reinicios.push(1); return [{ nome: "gateway", mortos: [], subiu: true }]; };
  const enviados = [];
  const enviar = async (m) => enviados.push(m.assunto);
  const primeira = await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: pronto, enviar, reiniciarGateway });
  assert.equal(reinicios.length, 1);
  assert.deepEqual(primeira.reinicio, { agentes: ["gustavo"], subiu: true });
  assert.deepEqual(enviados, []);
  // Back stuck after start: does not restart again before 30 min, but warns (by alertar, not direct email).
  await rodadaDoVigia({ raiz: r, agora: AGORA + 5 * MIN, buscar: pronto, enviar, reiniciarGateway });
  assert.equal(reinicios.length, 1);
  assert.equal(enviados.length, 1);
  await rodadaDoVigia({ raiz: r, agora: AGORA + 31 * MIN, buscar: pronto, enviar, reiniciarGateway });
  assert.equal(reinicios.length, 2);
});

test("watchdog restarts gateway with stuck agent database by systemctl, via reiniciar", async () => {
  const r = comLogDoGateway(raiz(), [TRAVADO]);
  const chamadas = [];
  const executar = (comando, args) => (chamadas.push([comando, args]), { status: 0 });
  const res = await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: pronto, ambiente: {}, reiniciarGateway: async () => reiniciar(["gateway"], { plataforma: "linux", executar }) });
  assert.deepEqual(chamadas, [["systemctl", ["--user", "restart", `${lerCliente().prefixoUnits}gateway.service`]]]);
  assert.deepEqual(res.reinicio, { agentes: ["gustavo"], subiu: true });
});

test("failing restart does not take down round", async () => {
  const r = comLogDoGateway(raiz(), [TRAVADO]);
  const res = await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: pronto, ambiente: {}, reiniciarGateway: async () => { throw new Error("sem o serviço"); } });
  assert.deepEqual(res.reinicio, { agentes: ["gustavo"], subiu: false });
});

// broken config/cliente.json: read-only repos lock turns off silently; watcher reports it and alert says file and field.
function comCliente(conteudo) {
  const r = raiz();
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(join(r, "config", "cliente.json"), typeof conteudo === "string" ? conteudo : JSON.stringify(conteudo));
  return r;
}

test("client config: unreadable and invalid repos become problem; right config, none", async () => {
  const ilegivel = await verificar({ raiz: comCliente("{ quebrado"), agora: AGORA, buscar: pronto, ambiente: {} });
  assert.deepEqual(ilegivel.map((p) => p.chave), ["cliente:arquivo"]);
  assert.match(ilegivel[0].detalhe, /config\/cliente\.json/);
  const repos = await verificar({ raiz: comCliente({ nome: 1, repos: { soLeitura: "empresa/app" } }), agora: AGORA, buscar: pronto, ambiente: {} });
  assert.deepEqual(repos.map((p) => p.chave), ["cliente:repos", "cliente:nome"]);
  assert.equal(repos[0].detalhe, "A config do cliente (config/cliente.json) tem um erro no campo repos: a trava dos repos só leitura está desligada.");
  assert.deepEqual(await verificar({ raiz: comCliente({ repos: { soLeitura: ["empresa/app"] } }), agora: AGORA, buscar: pronto, ambiente: {} }), []);
});

test("client config with invalid repos becomes alert on second round, with file and field", async () => {
  const r = comCliente({ repos: { soLeitura: ["sem-barra"] } });
  const linhas = [];
  const enviar = async (m) => linhas.push(m.assunto, ...(m.linhas ?? []));
  await rodadaDoVigia({ raiz: r, agora: AGORA, buscar: pronto, enviar });
  assert.deepEqual(linhas, []);
  await rodadaDoVigia({ raiz: r, agora: AGORA + 5 * MIN, buscar: pronto, enviar });
  assert.ok(linhas.some((l) => l.includes("config/cliente.json") && l.includes("campo repos") && l.includes("trava dos repos só leitura está desligada")), linhas.join("\n"));
});

test("database up without new migrations becomes own problem; up to date, none", { skip: semBanco }, async (t) => {
  const olhar = (url) => verificar({ raiz: raiz(), agora: AGORA, buscar: pronto, ambiente: { BRAIN_DB_URL: url } });
  const banco = await bancoDeTeste(t);
  const url = `${URL_TESTE}?options=${encodeURIComponent(`-c search_path=${banco.esquema}`)}`;
  assert.deepEqual((await olhar(url)).map((p) => p.chave), ["banco:migracao"]);
  await migrar(banco);
  assert.deepEqual(await olhar(url), []);
});
