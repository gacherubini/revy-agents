// The team's login wired to the gateway hooks: no login, a link and no card; the confirmation answered before the model; then the card with the
// system's name and, approved, the action in the account of who asked. The rules are in ops/connections/team-conversation.test.mjs.
// A subprocess registers the plugin with a fake api, as in the other tests of this folder, and calls the hooks in the gateway's order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { openInternalChannel } from "../../channel/telegram-dashboard.mjs";
import { raizDoMotor } from "../../common/roots.mjs";
import { decidir, registroNoBanco } from "../../approval/approval.mjs";
import { naTabela } from "../../approval/autonomy-database.mjs";
import { SYSTEM_MCP, SYSTEM_RELEASED, SYSTEM_TOOLS, createFakeSystem } from "../../connections/fixtures/fake-system.mjs";
import { createTeamAccess } from "../../connections/team-access.mjs";
import { confirmationText, createTeamLogin } from "../../connections/team-login.mjs";
import { URL_TESTE, bancoDeTeste, semBanco } from "../../tests/database-fixture.mjs";
import { teamServer } from "../openclaw-names.mjs";

const PLUGIN = pathToFileURL(join(raizDoMotor(), "ops", "agent", "plugin", "index.js")).href;
const ANA = "+5551900000001", ACTION = `${teamServer("ana", "hours")}__acao_add_hours`, READ = `${teamServer("ana", "hours")}__list_hours`;
const whats = { agentId: "ana", sessionKey: `agent:ana:whatsapp:direct:${ANA}`, sessionId: "s-ana", channel: "whatsapp", senderId: ANA, chatId: ANA, runId: "r1", trigger: "user" };
const boss = { agentId: "rui--dev", sessionKey: "agent:rui--dev:telegram:direct:9", sessionId: "s-rui", channel: "telegram", senderId: "9", chatId: "9", runId: "r2", trigger: "user" };

function setup(t, { people = {}, database = { BRAIN_DB_URL: "postgres://x:y@127.0.0.1:1/z", BRAIN_DB_ESQUEMA: "" } } = {}) {
  const ws = mkdtempSync(join(tmpdir(), "plugin-team-login-")), system = createFakeSystem(), out = join(ws, "estado", "whatsapp.jsonl");
  t.after(() => rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  for (const p of ["config", "estado", "estado-perfil"]) mkdirSync(join(ws, p));
  const write = (name, value) => writeFileSync(join(ws, "config", name), JSON.stringify(value));
  write("cliente.json", { modulos: { whatsapp: true, desenvolvedor: true } });
  write("pessoas.json", { rui: { dono: true, telegram: { id: 9 } }, ana: { numero: ANA, ...people.ana } });
  write("agentes.json", { agentes: { dev: { nome: "Dev", personagem: "ideias", contas: [], esteira: {} } } });
  write("integracoes.json", { hours: { login: "oauth", nome: "Hours", url: SYSTEM_MCP, tools: SYSTEM_RELEASED, equipe: true, definitions: SYSTEM_TOOLS } });
  const access = createTeamAccess({ root: ws, fetch: system.fetch }), login = createTeamLogin({ root: ws, access, fetch: system.fetch, domain: "painel.test" });
  // [hook, ctx, event] -> the first answer, as the gateway stops at a block or at a handled reply.
  const script = `
    import { createInterface } from "node:readline";
    const hooks = {}, said = [];
    const api = { on(n, f, o) { (hooks[n] ??= []).push({ f, priority: o?.priority ?? 0 }); }, logger: { error(m) { said.push(m); }, warn(m) { said.push(m); } } };
    (await import(${JSON.stringify(PLUGIN)})).default.register(api);
    for (const list of Object.values(hooks)) list.sort((a, b) => b.priority - a.priority);
    for await (const line of createInterface({ input: process.stdin })) {
      const [name, ctx, ev] = JSON.parse(line);
      let r = null;
      for (const { f } of hooks[name] ?? []) { const x = await f(ev, ctx); if (x?.block || x?.handled) { r = x; break; } }
      console.log("@" + JSON.stringify({ r, said }));
    }`;
  const env = { ...process.env, ...database, BRAIN_MOTOR: raizDoMotor(), BRAIN_WORKSPACE: ws, OPENCLAW_STATE_DIR: join(ws, "estado-perfil"), BRAIN_WHATSAPP_SAIDA: out, PAINEL_DOMINIO: "painel.test" };
  delete env.BRAIN_RAIZ;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env, stdio: ["pipe", "pipe", "inherit"] });
  t.after(async () => { const gone = new Promise((ok) => child.on("exit", ok)); child.kill(); await gone; });
  const answers = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let logs = [];
  const hook = async (...step) => {
    child.stdin.write(`${JSON.stringify(step)}\n`);
    for (;;) { const { value, done } = await answers.next(); assert.ok(!done, "the plugin process ended"); if (value.startsWith("@")) { const { r, said } = JSON.parse(value.slice(1)); logs = said; return r; } }
  };
  const call = (toolName, ctx = whats, params = { title: "Site" }) => hook("before_tool_call", ctx, { toolName, params, toolCallId: "t1" });
  const say = (text, ctx = whats) => hook("before_agent_reply", ctx, { cleanedBody: text });
  const sent = () => (existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const link = () => /team-login\/([\w-]{43})/.exec(sent().at(-1).texto)[1];
  const signIn = async (account) => {
    const back = new URL(system.approve((await login.start(link())).redirect, account)).searchParams;
    return confirmationText("Hours", (await login.finish({ state: back.get("state"), code: back.get("code") })).code);
  };
  return { ws, access, login, call, say, sent, link, signIn, logs: () => logs };
}

test("no login: the link goes to the person and the model does not get it; the confirmation is answered before the model", { timeout: 60_000 }, async (t) => {
  const { ws, access, call, say, sent, link, signIn, login, logs } = setup(t);
  // A dashboard that takes every message the owner sends to the Developer's bot.
  const dashboard = createServer((req, res) => res.end(JSON.stringify({ tratada: true, resposta: "from the dashboard" })));
  await new Promise((ok) => dashboard.listen(0, "127.0.0.1", ok));
  t.after(() => { dashboard.closeAllConnections(); return new Promise((ok) => dashboard.close(ok)); });
  openInternalChannel(ws, dashboard.address().port);
  // A routine first: it makes no link.
  assert.match((await call(READ, { ...whats, jobId: "j1" })).blockReason, /precisa entrar em Hours/);
  assert.deepEqual(sent(), []);
  for (const tool of [ACTION, READ, ACTION]) {
    const r = await call(tool);
    assert.match(r.blockReason, /precisa entrar em Hours com a própria conta/, tool);
    assert.ok(!r.blockReason.includes(link()));
  }
  assert.deepEqual(sent().map((m) => m.chat), [ANA]);
  // Someone else's link: the owner signed in with it and confirms from their own chat, which the dashboard would otherwise take.
  assert.equal((await say("hello", boss)).reply.text, "from the dashboard");
  const stolen = await signIn("rui@co");
  assert.match((await say(stolen, boss)).reply.text, /nenhuma conta foi ligada/);
  assert.deepEqual([access.list(), login.pending()], [[], []]);
  assert.match((await call(READ)).blockReason, /link/);
  const text = await signIn("ana@co");
  assert.equal(await say(text, { ...whats, jobId: "j1" }), null);
  assert.deepEqual(await say(text), { handled: true, reply: { text: "Pronto, a sua conta do Hours está ligada. Pode pedir de novo." } });
  assert.equal(await call(READ), null);
  assert.equal(sent().length, 2);
  for (const secret of [link(), text.split(" ").at(-1)]) assert.ok(!logs().join("\n").includes(secret));
});

test("the card comes only after the login, with the system's name, and what is approved passes", { skip: semBanco, timeout: 120_000 }, async (t) => {
  const db = await bancoDeTeste(t, { migrado: true }), database = { BRAIN_DB_URL: URL_TESTE, BRAIN_DB_ESQUEMA: db.esquema };
  const requests = async () => (await db.consultar("select dados from aprovacoes")).rows.map((r) => r.dados);
  const { call, say, signIn } = setup(t, { database });
  await call(ACTION);
  assert.deepEqual(await requests(), []);
  await say(await signIn("ana@co"));
  assert.match((await call(ACTION)).blockReason, /Pedi ao rui para aprovar: adicionar "Site" no Hours/);
  const [card, ...others] = await requests();
  assert.deepEqual([card.onde, card.titulo, card.aprovador, card.agente, others.length], ["Hours", 'Você quer adicionar "Site" no Hours?', "rui", "ana", 0]);
  await decidir(registroNoBanco(async () => db), { id: card.id, pessoa: "rui", decisao: "aceitar" });
  assert.equal(await call(ACTION), null);
  assert.match((await call(ACTION)).blockReason, /Pedi ao rui/); // one approval, one action
});

test("whoever acts without approval, and the agent that acts alone, also need the login first", { skip: semBanco, timeout: 120_000 }, async (t) => {
  const db = await bancoDeTeste(t, { migrado: true }), database = { BRAIN_DB_URL: URL_TESTE, BRAIN_DB_ESQUEMA: db.esquema };
  const requests = async () => (await db.consultar("select dados from aprovacoes")).rows.map((r) => r.dados);
  const { call, say, signIn } = setup(t, { database, people: { ana: { agirSemAprovacao: true } } }), table = naTabela(async () => db);
  await table.ligar({ agente: "revy", nascido: "" }, "rui");
  assert.match((await call(ACTION, whats, {})).blockReason, /precisa entrar em Hours/);
  await say(await signIn("ana@co"));
  await table.desligar({ agente: "revy", nascido: "" }, "rui");
  // As today: the "yes" is the person's own, and an action that deletes (the system says so) still asks.
  assert.match((await call(ACTION, whats, {})).blockReason, /espera/);
  assert.deepEqual((await requests()).map((r) => [r.onde, r.aprovador]), [["Hours", undefined]]);
  // "Always allow" for this action and this person's server.
  await table.liberar({ agente: "revy", nascido: "" }, { acao: ACTION, conta: teamServer("ana", "hours") }, "rui");
  assert.equal(await call(ACTION, whats, { title: "Other" }), null);
});
