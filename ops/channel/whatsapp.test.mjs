import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noteNumber, DEFAULT_ACCOUNT, whatsappAccount, whatsappAccountOfEntry, agentAccounts, sendWhatsapp, numberForms, sendingNumber, isRevyWhatsappOn, isAgentWhatsappOn, isAnyWhatsappOn, isWhatsappOnSheet } from "./whatsapp.mjs";

const temporary = [];
after(() => { for (const r of temporary) rmSync(r, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });

function makeRoot({ modulos, pessoas, pessoasTexto } = {}) {
  const r = mkdtempSync(join(tmpdir(), "whatsapp-"));
  temporary.push(r);
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: modulos ?? {} }));
  if (pessoasTexto !== undefined) writeFileSync(join(r, "config", "pessoas.json"), pessoasTexto);
  else if (pessoas !== undefined) writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify(pessoas));
  return r;
}

const readLines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

const people = { ana: { numero: "+5551900000001" }, bia: { numero: "+5551900000002" } };
const folder = (t) => { const d = mkdtempSync(join(tmpdir(), "numero-")); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 })); return d; };

test("without note, send goes to registry number", (t) => {
  assert.equal(sendingNumber(folder(t), "+5551900000001"), "+5551900000001");
});

test("old account arrives without ninth digit: arrived form becomes send one", (t) => {
  const stateFolder = folder(t);
  assert.equal(noteNumber(stateFolder, people, "+555100000001"), true);
  assert.equal(sendingNumber(stateFolder, "+5551900000001"), "+555100000001");
  assert.equal(noteNumber(stateFolder, people, "+555100000001"), false);
});

test("registry form also counts and undoes old note", (t) => {
  const stateFolder = folder(t);
  noteNumber(stateFolder, people, "+555100000001");
  assert.equal(noteNumber(stateFolder, people, "+5551900000001"), true);
  assert.equal(sendingNumber(stateFolder, "+5551900000001"), "+5551900000001");
});

test("sender outside registry, empty or other format notes nothing", (t) => {
  const stateFolder = folder(t);
  for (const r of ["+555100000003", "", null, "555100000001@s.whatsapp.net"]) assert.equal(noteNumber(stateFolder, people, r), false);
  assert.equal(sendingNumber(stateFolder, "+5551900000001"), "+5551900000001");
});

test("numberForms: mobile with 9 gives two forms; landline and other country, one", () => {
  assert.deepEqual(numberForms("+5551900000001"), ["+5551900000001", "+555100000001"]);
  assert.deepEqual(numberForms("+555130000001"), ["+555130000001"]);
});

test("isRevyWhatsappOn: off with number, on without number, unreadable registry: false", () => {
  assert.equal(isRevyWhatsappOn(makeRoot({ modulos: {}, pessoas: { ana: { numero: "+5551900000002" } } })), false);
  assert.equal(isRevyWhatsappOn(makeRoot({ modulos: { whatsapp: true }, pessoas: { ana: { dono: true, telegram: { id: 1 } } } })), false);
  assert.equal(isRevyWhatsappOn(makeRoot({ modulos: { whatsapp: true }, pessoasTexto: "{nao" })), false);
});

test("isRevyWhatsappOn: on and a person with number; reads each call", () => {
  const r = makeRoot({ modulos: { whatsapp: true }, pessoas: { ana: { numero: "+5551900000002" } } });
  assert.equal(isRevyWhatsappOn(r), true);
  writeFileSync(join(r, "config", "cliente.json"), JSON.stringify({ modulos: {} }));
  assert.equal(isRevyWhatsappOn(r), false);
});

test("sendWhatsapp with fake output in estado/: writes line and does not call gateway", async () => {
  const r = makeRoot({}), calls = [];
  await sendWhatsapp({ chat: "+5551900000002" }, "oi", { raiz: r, env: { BRAIN_WHATSAPP_SAIDA: join(r, "estado", "zap.jsonl") }, executar: (...a) => calls.push(a) });
  assert.equal(calls.length, 0);
  assert.deepEqual(readLines(join(r, "estado", "zap.jsonl")).map(({ chat, texto }) => ({ chat, texto })), [{ chat: "+5551900000002", texto: "oi" }]);
});

test("sendWhatsapp with output outside estado/: throws and does not call gateway", async () => {
  const r = makeRoot({}), calls = [];
  await assert.rejects(sendWhatsapp({ chat: "+5551900000002" }, "oi", { raiz: r, env: { BRAIN_WHATSAPP_SAIDA: join(r, "zap.jsonl") }, executar: (...a) => calls.push(a) }), /fora de estado/);
  assert.equal(calls.length, 0);
});

test("sendWhatsapp without fake output: message send by gateway.sh, without regenerating config", async () => {
  let args, options;
  await sendWhatsapp({ chat: "+5551900000002", conta: "default" }, "oi", { raiz: makeRoot({}), env: {}, executar: (_c, a, o, cb) => { args = a; options = o; cb(null); } });
  assert.deepEqual(args.slice(1), ["message", "send", "--channel", "whatsapp", "--target", "+5551900000002", "--message", "oi", "--account", "default"]);
  assert.equal(options.env.BRAIN_CONFIG_GERAR, "0");
});

// ---- One number per agent: account agente-<id>, with agent of invented id ----
const AG = "zq-teste";
const sheet = (extra = {}) => ({ nome: "Zq Teste", personagem: "ideias", faz: "", instrucoes: "", contas: [], whatsapp: true, ...extra });
function rootWithAgents({ modulos = {}, pessoas, agentes }) {
  const r = makeRoot({ modulos, pessoas });
  writeFileSync(join(r, "config", "agentes.json"), JSON.stringify({ agentes }));
  return r;
}

test("whatsappAccount: Revy stays on usual default account; another agent gets agente-<id>", () => {
  assert.equal(whatsappAccount("revy"), DEFAULT_ACCOUNT);
  assert.equal(DEFAULT_ACCOUNT, "default");
  assert.equal(whatsappAccount(AG), `agente-${AG}`);
});

test("isWhatsappOnSheet: only whatsapp === true, and never on pipeline or prospecting agent", () => {
  assert.equal(isWhatsappOnSheet(sheet()), true);
  for (const f of [sheet({ whatsapp: false }), sheet({ whatsapp: "sim" }), sheet({ whatsapp: undefined }), sheet({ esteira: {} }), sheet({ prospeccao: {} }), null]) assert.equal(isWhatsappOnSheet(f), false, JSON.stringify(f));
});

test("agentAccounts: owner first and who uses agent with number; without owner or number, nothing", () => {
  const people = { ana: { numero: "+5511900000002", agentes: [AG] }, beto: { numero: "+5521900000003" }, dono: { dono: true, numero: "+5551900000001" } };
  assert.deepEqual(agentAccounts(people, { revy: {}, [AG]: sheet(), outro: sheet({ whatsapp: false }), __donas: {} }), [{ agente: AG, conta: `agente-${AG}`, usam: ["dono", "ana"] }]);
  assert.deepEqual(agentAccounts({ ana: { numero: "+5511900000002", agentes: "todos" } }, { [AG]: sheet() }), []);
  assert.deepEqual(agentAccounts({ dono: { dono: true } }, { [AG]: sheet() }), []);
  // Revy sheet with hand-written whatsapp does not become agent account
  assert.deepEqual(agentAccounts(people, { revy: sheet() }), []);
});

test("isAgentWhatsappOn and isAnyWhatsappOn: Revy by module, agent by record; one does not turn on other", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" } };
  const onlyAgent = rootWithAgents({ pessoas, agentes: { [AG]: sheet() } });
  assert.equal(isAgentWhatsappOn(onlyAgent, AG), true);
  assert.equal(isAgentWhatsappOn(onlyAgent, "revy"), false);
  assert.equal(isRevyWhatsappOn(onlyAgent), false);
  assert.equal(isAnyWhatsappOn(onlyAgent), true);
  const onlyRevy = rootWithAgents({ modulos: { whatsapp: true }, pessoas, agentes: { [AG]: sheet({ whatsapp: undefined }) } });
  assert.equal(isAgentWhatsappOn(onlyRevy, "revy"), true);
  assert.equal(isAgentWhatsappOn(onlyRevy, AG), false);
  assert.equal(isAnyWhatsappOn(onlyRevy), true);
  const nothing = rootWithAgents({ pessoas, agentes: { [AG]: sheet({ esteira: {} }) } });
  assert.equal(isAnyWhatsappOn(nothing), false);
  assert.equal(isAgentWhatsappOn(nothing, AG), false);
});

test("whatsappAccountOfEntry: only person--agent with account in gateway that person uses; Revy and rest, null", () => {
  const pessoas = { dono: { dono: true, numero: "+5551900000001" }, ana: { numero: "+5511900000002" } };
  const r = rootWithAgents({ modulos: { whatsapp: true }, pessoas, agentes: { [AG]: sheet() } });
  assert.equal(whatsappAccountOfEntry(r, `dono--${AG}`), `agente-${AG}`);
  for (const e of ["dono", `ana--${AG}`, "dono--sumido", "", undefined, `dono--revy`]) assert.equal(whatsappAccountOfEntry(r, e), null, String(e));
  writeFileSync(join(r, "config", "agentes.json"), "{quebrado");
  assert.equal(whatsappAccountOfEntry(r, `dono--${AG}`), null);
});

test("sendWhatsapp with agent account: --account goes along", async () => {
  let args;
  await sendWhatsapp({ chat: "+5551900000002", conta: `agente-${AG}` }, "oi", { raiz: makeRoot({}), env: {}, executar: (_c, a, _o, cb) => { args = a; cb(null); } });
  assert.deepEqual(args.slice(-2), ["--account", `agente-${AG}`]);
});
