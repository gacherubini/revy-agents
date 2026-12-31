// Who gets each connection the team uses, from the generated config to the lock: names, servers and permission.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { montarConfig } from "./config.mjs";
import { nomesDeServidorNoOpenclaw, teamServer } from "./openclaw-names.mjs";
import { guiaDoPerfil } from "./tools-guide.mjs";
import { criarPorteiro } from "../approval/permissions.mjs";
import { mcpDaEntrada } from "../claude-code/connections-mcp.mjs";

const hours = { login: "oauth", nome: "Hours", url: "https://system.test/mcp", tools: ["acao_add_hours", "list_hours"] };
const team = { ...hours, equipe: true, definitions: [{ name: "list_hours" }] };
const agente = (contas) => ({ nome: "A", personagem: "financas", faz: "", instrucoes: "", contas });
const agentes = { com: agente(["hours"]), sem: agente([]) };
const pessoas = { gustavo: { dono: true }, ana: { agentes: ["com", "sem"], liberado: [{ tool: "hours__list_hours", modo: "leitura" }] }, bia: {} };
const config = (integracoes) => montarConfig(pessoas, integracoes, undefined, {}, 1, false, {}, [], { pessoas: true }, false, true, { ...agentes, __donas: {}, __migrado: true });

test("the server name fits OpenClaw's limit and never mixes people or connections", () => {
  const long = "a".repeat(29);
  const pairs = [["ana", "hours"], ["ana-b", "hours"], [`${long}b`, "hours"], [`${long}c`, "hours"], ["ana", `${long}_x`], ["ana", `${long}_y`], ["ana", "my__app"], ["ana", "my_app"]];
  const names = pairs.map((p) => teamServer(...p));
  assert.equal(new Set(names).size, pairs.length);
  assert.deepEqual([...nomesDeServidorNoOpenclaw(names).values()], names); // OpenClaw changes none of them
  for (const n of names) assert.match(n, /^team-[a-z0-9]+(-[a-z0-9]+)+$/); // no underscore: no saved integration has this name
});

test("config: one server per person, with the person fixed in it, and each entry reaches only its own", () => {
  const c = config({ hours: team }), ana = teamServer("ana", "hours"), bia = teamServer("bia", "hours");
  assert.deepEqual(Object.keys(c.mcp.servers).filter((n) => n.startsWith("team-")).sort(), [ana, bia].sort());
  assert.match(c.mcp.servers[ana].args[0], /ops\/connections\/team-mcp\.mjs$/);
  assert.deepEqual(c.mcp.servers[ana].env, { BRAIN_RAIZ: "${BRAIN_WORKSPACE}", BRAIN_PESSOA: "ana", CONEXAO: "hours" });
  const tools = (e) => c.agents.entries[e].tools, reaches = (e, s) => tools(e).allow.includes(`${s}__*`) && !tools(e).deny.includes(`${s}__*`);
  const entries = Object.keys(c.agents.entries);
  assert.deepEqual(entries.filter((e) => reaches(e, ana)).sort(), ["ana", "ana--com", "ana--revy"]);
  assert.deepEqual(entries.filter((e) => reaches(e, bia)), ["bia"]);
  assert.deepEqual(entries.filter((e) => reaches(e, "hours")).sort(), ["gustavo", "gustavo--com", "gustavo--revy"]);
  for (const e of entries) for (const s of [ana, bia, "hours"]) assert.equal(tools(e).deny.includes(`${s}__*`), !reaches(e, s), `${e} ${s}`);
  // The old grant on ana's record would run with the owner's access.
  assert.ok(!tools("ana").allow.some((t) => t.startsWith("hours__")));
});

test("config: with no connection marked, nothing about the team is in it", () => {
  const c = config({ hours });
  assert.ok(!JSON.stringify(c).includes("team-"));
  assert.ok(c.agents.entries.ana.tools.allow.includes("hours__list_hours"));
});

test("the permission lock takes a team server only from its own person", async () => {
  const usos = [];
  const lock = (marked) => criarPorteiro({ pessoas: () => pessoas, equipe: typeof marked === "function" ? marked : () => marked, uso: { registrar: async (u) => { usos.push(u); } } });
  const blocked = async (agente, toolName, marked = ["hours"]) => (await lock(marked).antes({ agente, toolName }))?.block === true;
  assert.equal(await blocked("ana", `${teamServer("ana", "hours")}__list_hours`), false);
  assert.equal(await blocked("bia", `${teamServer("ana", "hours")}__list_hours`), true);
  assert.equal(await blocked("ana", `${teamServer("ana", "hours")}__list_hours`, []), true);
  // The old grant is worth nothing while the team uses the connection, or while nobody can tell.
  assert.equal(await blocked("ana", "hours__list_hours"), true);
  assert.equal(await blocked("ana", "hours__list_hours", () => { throw new Error("unreadable"); }), true);
  assert.equal(await blocked("ana", "hours__list_hours", []), false);
  assert.equal(await blocked("gustavo", "hours__acao_add_hours", () => { throw new Error("unreadable"); }), false);
});

function workspace(t, integracoes) {
  const raiz = mkdtempSync(join(tmpdir(), "team-connections-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  mkdirSync(join(raiz, "config"));
  for (const [n, v] of Object.entries({ pessoas, integracoes, agentes: { agentes }, "composio-contas": { migrado: true, contas: {}, pendentes: [] } })) writeFileSync(join(raiz, "config", `${n}.json`), JSON.stringify(v));
  return raiz;
}

test("Claude Code gets the same servers, by the same names", (t) => {
  const raiz = workspace(t, { hours: team }), ana = teamServer("ana", "hours");
  const servers = (pessoa, agente) => mcpDaEntrada({ raiz, pessoa, agente, env: {} }).servidores;
  for (const agente of ["revy", "com"]) {
    assert.deepEqual(Object.keys(servers("ana", agente)), [ana]);
    assert.deepEqual(servers("ana", agente)[ana].env, { BRAIN_RAIZ: raiz, BRAIN_PESSOA: "ana", CONEXAO: "hours" });
  }
  assert.deepEqual(servers("ana", "sem"), {});
  assert.deepEqual(servers("bia", "com"), {});
  assert.deepEqual(Object.keys(servers("gustavo", "revy")), ["hours"]);
});

test("the tools guide shows the person's own server", (t) => {
  const integracoes = { linear: { ...team, nome: "Linear", tools: ["list_issues"] } }, raiz = workspace(t, integracoes), estado = join(raiz, "openclaw");
  mkdirSync(estado);
  writeFileSync(join(estado, "openclaw.json"), JSON.stringify(config(integracoes)));
  assert.ok(guiaDoPerfil({ estado, raiz, entrada: "ana" }).includes(`\`${teamServer("ana", "linear")}__list_issues\``));
});
