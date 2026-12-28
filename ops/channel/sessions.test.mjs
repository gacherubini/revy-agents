import { idiomaDeTeste } from "../tests/language-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide, readSessions, tendSessions, IDLE_NOTICE, EXPIRED_REQUEST_NOTICE } from "./sessions.mjs";
import { registroEmMemoria, conferir } from "../approval/approval.mjs";

const H = 3_600_000;
const chave = "agent:gustavo:telegram:direct:123456";
const hour = (h) => Date.UTC(2026, 9, 24, h + 3); // on São Paulo clock, default zone
const session = (o = {}) => ({ chave, sessionId: "s1", lastInteractionAt: 0, totalTokens: 1000, temMensagemDepoisDoReset: true, ...o });

test("decidir: idle 2h01 with message clears and notifies at 15h", () => {
  const agora = hour(15);
  const [d] = decide({ sessoes: [session({ lastInteractionAt: agora - 2 * H - 60_000 })], guarda: {}, agora });
  assert.deepEqual(d, { chave, pessoa: "gustavo", canal: "telegram", chat: "123456", sessionId: "s1", acao: "limpar", lastInteractionAt: agora - 2 * H - 60_000, avisar: true });
});

test("decidir: at 23h clears without notifying", () => {
  const agora = hour(23);
  const [d] = decide({ sessoes: [session({ lastInteractionAt: agora - 3 * H })], guarda: {}, agora });
  assert.equal(d.acao, "limpar");
  assert.equal(d.avisar, false);
});

test("decidir: nothing at 1h59, without message after reset or already cleared that instant", () => {
  const agora = hour(15);
  const idleSince = agora - 3 * H;
  assert.deepEqual(decide({ sessoes: [session({ lastInteractionAt: agora - 2 * H + 60_000 })], guarda: {}, agora }), []);
  assert.deepEqual(decide({ sessoes: [session({ lastInteractionAt: idleSince, temMensagemDepoisDoReset: false })], guarda: {}, agora }), []);
  assert.deepEqual(decide({ sessoes: [session({ lastInteractionAt: idleSince })], guarda: { [chave]: { limpaEm: idleSince } }, agora }), []);
});

test("decidir: compacts above 400k, once per lastInteractionAt; idle and big only clears", () => {
  const agora = hour(15), recent = agora - 60_000;
  assert.equal(decide({ sessoes: [session({ lastInteractionAt: recent, totalTokens: 400_000 })], guarda: {}, agora }).length, 0);
  const [d] = decide({ sessoes: [session({ lastInteractionAt: recent, totalTokens: 400_001 })], guarda: {}, agora });
  assert.equal(d.acao, "compactar");
  assert.deepEqual(decide({ sessoes: [session({ lastInteractionAt: recent, totalTokens: 400_001 })], guarda: { [chave]: { compactadaEm: recent } }, agora }), []);
  const r = decide({ sessoes: [session({ lastInteractionAt: agora - 3 * H, totalTokens: 500_000 })], guarda: {}, agora });
  assert.deepEqual(r.map((x) => x.acao), ["limpar"]);
});

async function sqliteWithSession(events, entry, k = chave) {
  const sqlite = await import("node:sqlite");
  const zlib = await import("node:zlib");
  const arquivo = join(mkdtempSync(join(tmpdir(), "sessoes-")), "o.sqlite");
  const db = new sqlite.DatabaseSync(arquivo);
  db.exec("create table session_nodes (session_key text primary key, current_session_id text, entry_json text, last_interaction_at integer)");
  db.exec("create table transcript_events (session_id text, seq integer, event_json text, event_zstd blob, created_at integer)");
  db.prepare("insert into session_nodes values (?,?,?,?)").run(k, "s1", JSON.stringify(entry), entry.lastInteractionAt);
  db.prepare("insert into session_nodes values (?,?,?,?)").run("agent:gustavo:main", "s9", "{}", 1);
  // Half in text, half in zstd, to cover both columns.
  events.forEach((e, i) => {
    const text = JSON.stringify(e);
    if (i % 2) db.prepare("insert into transcript_events values (?,?,?,?,?)").run("s1", i, null, zlib.zstdCompressSync(Buffer.from(text)), i);
    else db.prepare("insert into transcript_events values (?,?,?,?,?)").run("s1", i, text, null, i);
  });
  db.close();
  return { arquivo, opcoes: { abrir: (a) => new sqlite.DatabaseSync(a, { readOnly: true }), descomprimir: zlib.zstdDecompressSync } };
}
const msg = (role) => ({ type: "message", message: { role } });

test("readSessions: Telegram conversations only; message after last reset", async () => {
  const entry = { lastInteractionAt: 5000, totalTokens: 777, sessionId: "s1" };
  const a = await sqliteWithSession([msg("user"), { type: "reset", reason: "idle" }, msg("assistant")], entry);
  assert.deepEqual(readSessions(a.arquivo, a.opcoes), [{ chave, sessionId: "s1", lastInteractionAt: 5000, totalTokens: 777, temMensagemDepoisDoReset: false }]);
  const b = await sqliteWithSession([msg("user"), { type: "reset", reason: "new" }, msg("user")], entry);
  assert.equal(readSessions(b.arquivo, b.opcoes)[0].temMensagemDepoisDoReset, true);
  // Not a candidate (idle less than 2 h, or already cleaned at this lastInteractionAt): transcript not even read.
  assert.equal(readSessions(b.arquivo, { ...b.opcoes, agora: 5000 + 60_000 })[0].temMensagemDepoisDoReset, false);
  assert.equal(readSessions(b.arquivo, { ...b.opcoes, guarda: { [chave]: { limpaEm: 5000 } } })[0].temMensagemDepoisDoReset, false);
});

function scenario(extra = {}) {
  const raiz = mkdtempSync(join(tmpdir(), "sessoes-raiz-"));
  const estado = mkdtempSync(join(tmpdir(), "sessoes-estado-"));
  mkdirSync(join(estado, "agents", "gustavo", "agent"), { recursive: true });
  writeFileSync(join(estado, "agents", "gustavo", "agent", "openclaw-agent.sqlite"), "");
  const agora = hour(15), parada = agora - 3 * H;
  const chamadas = [], enviados = [];
  const base = {
    raiz, agora, pessoas: ["gustavo"], estado,
    lerSessoes: () => [session({ lastInteractionAt: parada })],
    chamar: async (m, p) => { chamadas.push([m, p]); },
    enviar: async (m) => { enviados.push(m); },
    registro: registroEmMemoria(),
    ...extra,
  };
  return { base, chamadas, enviados, raiz, agora, parada };
}

test("tendSessions: throwing reset neither notifies nor writes guard", async () => {
  const c = scenario({ chamar: async () => { throw new Error("gateway fora"); } });
  const r = await tendSessions(c.base);
  assert.deepEqual(r.limpas, []);
  assert.equal(r.falhas.length, 1);
  assert.deepEqual(c.enviados, []);
  assert.equal(existsSync(join(c.raiz, "estado", "sessoes-guarda.json")), false);
});

test("tendSessions: clears, expires pending approval, notifies and writes guard", async () => {
  const c = scenario();
  const reg = c.base.registro;
  await conferir(reg, { agente: "gustavo", chave, sessao: "x", toolName: "composio__GMAIL_SEND_EMAIL", params: { to: "a@x.com" } }, c.agora - 60_000);
  const r = await tendSessions(c.base);
  assert.deepEqual(r.limpas, [chave]);
  assert.deepEqual(c.chamadas, [["sessions.reset", { key: chave, agentId: "gustavo", reason: "reset", expectedSessionId: "s1" }]]);
  assert.deepEqual(c.enviados, [{ para: "dono", texto: `${IDLE_NOTICE}\n${EXPIRED_REQUEST_NOTICE}` }]);
  assert.equal([...reg.linhas.values()][0].estado, "expirado");
  const guard = JSON.parse(readFileSync(join(c.raiz, "estado", "sessoes-guarda.json"), "utf8"));
  assert.deepEqual(guard, { [chave]: { limpaEm: c.parada } });
});

test("tendSessions: without approval notice is fixed sentence only; compacting calls sessions.compact", async () => {
  const c = scenario();
  await tendSessions(c.base);
  assert.deepEqual(c.enviados, [{ para: "dono", texto: IDLE_NOTICE }]);
  const recent = hour(15) - 60_000;
  const d = scenario({ lerSessoes: () => [session({ lastInteractionAt: recent, totalTokens: 410_000 })] });
  const r = await tendSessions(d.base);
  assert.deepEqual(r.compactadas, [chave]);
  assert.deepEqual(d.chamadas, [["sessions.compact", { key: chave, agentId: "gustavo" }]]);
  assert.deepEqual(d.enviados, []);
  const guard = JSON.parse(readFileSync(join(d.raiz, "estado", "sessoes-guarda.json"), "utf8"));
  assert.equal(guard[chave].compactadaEm, recent);
});

// ---- WhatsApp (second channel) ----
const NUM = "+5551900000002";
const whatsappKey = `agent:ana:whatsapp:direct:${NUM}`;
const whatsappSession = (o = {}) => session({ chave: whatsappKey, ...o });

test("decidir: WhatsApp conversation clears and notifies by number, with channel", () => {
  const agora = hour(15);
  const [d] = decide({ sessoes: [whatsappSession({ lastInteractionAt: agora - 2 * H - 60_000 })], guarda: {}, agora });
  assert.deepEqual(d, { chave: whatsappKey, pessoa: "ana", canal: "whatsapp", numero: NUM, sessionId: "s1", acao: "limpar", lastInteractionAt: agora - 2 * H - 60_000, avisar: true });
});

test("readSessions: with telegram and whatsapp channels reads both; without, Telegram only", async () => {
  const entry = { lastInteractionAt: 5000, totalTokens: 777, sessionId: "s1" };
  const z = await sqliteWithSession([msg("user"), { type: "reset", reason: "idle" }, msg("assistant")], entry, whatsappKey);
  assert.deepEqual(readSessions(z.arquivo, { ...z.opcoes, canais: ["telegram", "whatsapp"] }), [{ chave: whatsappKey, sessionId: "s1", lastInteractionAt: 5000, totalTokens: 777, temMensagemDepoisDoReset: false }]);
  assert.deepEqual(readSessions(z.arquivo, z.opcoes), []);
  const b = await sqliteWithSession([msg("user"), { type: "reset", reason: "new" }, msg("user")], entry, whatsappKey);
  assert.equal(readSessions(b.arquivo, { ...b.opcoes, canais: ["whatsapp"] })[0].temMensagemDepoisDoReset, true);
});

test("tendSessions: WhatsApp conversation clears, expires pending approval, notifies number and writes guard", async () => {
  const c = scenario({ canais: ["telegram", "whatsapp"], pessoas: ["ana"], lerSessoes: () => [whatsappSession({ lastInteractionAt: hour(15) - 3 * H })] });
  mkdirSync(join(c.base.estado, "agents", "ana", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "ana", "agent", "openclaw-agent.sqlite"), "");
  const reg = c.base.registro;
  await conferir(reg, { agente: "ana", chave: whatsappKey, sessao: "x", toolName: "composio__GMAIL_SEND_EMAIL", params: { to: "a@x.com" } }, c.agora - 60_000);
  const r = await tendSessions(c.base);
  assert.deepEqual(r.limpas, [whatsappKey]);
  assert.deepEqual(c.chamadas, [["sessions.reset", { key: whatsappKey, agentId: "ana", reason: "reset", expectedSessionId: "s1" }]]);
  assert.deepEqual(c.enviados, [{ canal: "whatsapp", numero: NUM, texto: `${IDLE_NOTICE}
${EXPIRED_REQUEST_NOTICE}` }]);
  assert.equal([...reg.linhas.values()][0].estado, "expirado");
  assert.deepEqual(JSON.parse(readFileSync(join(c.raiz, "estado", "sessoes-guarda.json"), "utf8")), { [whatsappKey]: { limpaEm: c.parada } });
});

const tg = (person, id) => session({ chave: `agent:${person}:telegram:direct:${id}`, lastInteractionAt: hour(15) - 3 * H });
const whatsapp = (person, number) => session({ chave: `agent:${person}:whatsapp:direct:${number}`, lastInteractionAt: hour(15) - 3 * H });

test("default tendSessions: Telegram only, notice in today's form", async () => {
  const c = scenario({ pessoas: ["gustavo"] });
  await tendSessions({ ...c.base, lerSessoes: () => [tg("gustavo", 1), whatsapp("gustavo", NUM)] });
  assert.deepEqual(c.enviados, [{ para: "dono", texto: IDLE_NOTICE }]);
  assert.deepEqual(c.chamadas.map(([, p]) => p.key), ["agent:gustavo:telegram:direct:1"]);
});

test("telegramPorPessoa: Telegram notice carries person and conversation chat", async () => {
  const c = scenario({ pessoas: ["gustavo"], telegramPorPessoa: true });
  await tendSessions({ ...c.base, lerSessoes: () => [tg("gustavo", 990000000001)] });
  assert.deepEqual(c.enviados, [{ canal: "telegram", pessoa: "gustavo", chat: "990000000001", texto: IDLE_NOTICE }]);
});

test("with WhatsApp: notice goes to conversation number", async () => {
  const c = scenario({ pessoas: ["gustavo"], canais: ["telegram", "whatsapp"] });
  await tendSessions({ ...c.base, lerSessoes: () => [whatsapp("gustavo", NUM)] });
  assert.deepEqual(c.enviados, [{ canal: "whatsapp", numero: NUM, texto: IDLE_NOTICE }]);
});

// ---- agent entries (pessoa--agente) ----
test("decidir: agent key brings whole entry in pessoa", () => {
  const agora = hour(15);
  const k = "agent:gustavo--financas:telegram:direct:123456";
  const [d] = decide({ sessoes: [session({ chave: k, lastInteractionAt: agora - 3 * H })], guarda: {}, agora });
  assert.equal(d.pessoa, "gustavo--financas");
});

test("tendSessions: finds agent entry sessions, resets by entry and treats person", async () => {
  const c = scenario({ telegramPorPessoa: true });
  mkdirSync(join(c.base.estado, "agents", "gustavo--financas", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "gustavo--financas", "agent", "openclaw-agent.sqlite"), "");
  // Entry of who is not in people list: stays out.
  mkdirSync(join(c.base.estado, "agents", "zoe--financas", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "zoe--financas", "agent", "openclaw-agent.sqlite"), "");
  const k = "agent:gustavo--financas:telegram:direct:990000000001";
  const readFiles = [];
  const lerSessoes = (sqlite) => { readFiles.push(sqlite); return sqlite.includes("gustavo--financas") ? [session({ chave: k, lastInteractionAt: c.parada })] : []; };
  const reg = c.base.registro;
  await conferir(reg, { agente: "gustavo--financas", chave: k, sessao: "x", toolName: "composio__GMAIL_SEND_EMAIL", params: { to: "a@x.com" } }, c.agora - 60_000);
  const r = await tendSessions({ ...c.base, lerSessoes });
  assert.equal(readFiles.length, 2);
  assert.deepEqual(r.limpas, [k]);
  assert.deepEqual(c.chamadas, [["sessions.reset", { key: k, agentId: "gustavo--financas", reason: "reset", expectedSessionId: "s1" }]]);
  // Approval request stays on entry (gustavo--financas), and notice goes to person, not entry.
  assert.equal([...reg.linhas.values()][0].estado, "expirado");
  // Conversation is with agent bot: notice carries entry to go by same bot.
  assert.deepEqual(c.enviados, [{ canal: "telegram", pessoa: "gustavo", entrada: "gustavo--financas", chat: "990000000001", texto: `${IDLE_NOTICE}\n${EXPIRED_REQUEST_NOTICE}` }]);
});

test("collaborator conversation with agent bot, without telegramPorPessoa: notice carries entry and her chat, never { para: 'dono' }", async () => {
  const c = scenario({ pessoas: ["dono", "ana"], telegramPorPessoa: false });
  mkdirSync(join(c.base.estado, "agents", "ana--financas", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "ana--financas", "agent", "openclaw-agent.sqlite"), "");
  const k = "agent:ana--financas:telegram:direct:123";
  const lerSessoes = (sqlite) => (sqlite.includes("ana--financas") ? [session({ chave: k, lastInteractionAt: c.parada })] : []);
  const r = await tendSessions({ ...c.base, lerSessoes });
  assert.deepEqual(r.limpas, [k]);
  assert.deepEqual(c.enviados, [{ canal: "telegram", pessoa: "ana", entrada: "ana--financas", chat: "123", texto: IDLE_NOTICE }]);
});

test("notice failing on agent bot conversation becomes failure, without another send", async () => {
  const c = scenario({ pessoas: ["dono", "ana"], enviar: async (m) => { if (m.entrada) throw new Error("bot do agente desligado"); c.enviados.push(m); } });
  mkdirSync(join(c.base.estado, "agents", "ana--financas", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "ana--financas", "agent", "openclaw-agent.sqlite"), "");
  const k = "agent:ana--financas:telegram:direct:123";
  const r = await tendSessions({ ...c.base, lerSessoes: (sqlite) => (sqlite.includes("ana--financas") ? [session({ chave: k, lastInteractionAt: c.parada })] : []) });
  assert.deepEqual(r.falhas, [{ chave: k, causa: "aviso: bot do agente desligado" }]);
  assert.deepEqual(c.enviados, []);
});

test("conversation with agent number: WhatsApp notice carries entry, to go by its account; Revy goes without entry", async () => {
  const c = scenario({ pessoas: ["gustavo"], canais: ["telegram", "whatsapp"] });
  mkdirSync(join(c.base.estado, "agents", "gustavo--zq-teste", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "gustavo--zq-teste", "agent", "openclaw-agent.sqlite"), "");
  const agentKey = "agent:gustavo--zq-teste:whatsapp:direct:+5551900000001", revyKey = "agent:gustavo:whatsapp:direct:+5551900000001";
  const lerSessoes = (sqlite) => [session({ chave: sqlite.includes("zq-teste") ? agentKey : revyKey, lastInteractionAt: c.parada })];
  const r = await tendSessions({ ...c.base, lerSessoes });
  assert.deepEqual(r.limpas.sort(), [revyKey, agentKey].sort());
  assert.deepEqual(c.enviados.sort((a, b) => (a.entrada ? 1 : 0) - (b.entrada ? 1 : 0)), [
    { canal: "whatsapp", numero: "+5551900000001", texto: IDLE_NOTICE },
    { canal: "whatsapp", numero: "+5551900000001", pessoa: "gustavo", entrada: "gustavo--zq-teste", texto: IDLE_NOTICE },
  ]);
});

test("new conversation notice goes in talker language, with any agent", async (t) => {
  idiomaDeTeste(t, { perfis: { ana: "en" } });
  const c = scenario({ pessoas: ["dono", "ana"], telegramPorPessoa: false });
  mkdirSync(join(c.base.estado, "agents", "ana--horta", "agent"), { recursive: true });
  writeFileSync(join(c.base.estado, "agents", "ana--horta", "agent", "openclaw-agent.sqlite"), "");
  const k = "agent:ana--horta:telegram:direct:123";
  await tendSessions({ ...c.base, lerSessoes: (sqlite) => (sqlite.includes("ana--horta") ? [session({ chave: k, lastInteractionAt: c.parada })] : []) });
  assert.match(c.enviados[0].texto, /^Our chat was idle for 2 hours/);
});
