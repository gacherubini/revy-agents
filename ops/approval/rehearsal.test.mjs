// The rehearsal before "Acts on its own" (rehearsal.mjs): the note on each new request, and the count of the week.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarAgente } from "../agent/agents.mjs";
import { avaliarChamada, decidir, GUARDA_MS, publica, registroEmMemoria, registroNoBanco } from "./approval.mjs";
import { criarAutonomia, nomeDaAcao } from "./autonomy.mjs";
import { emMemoria } from "./autonomy-database.mjs";
import { rehearsal, withRehearsal } from "./rehearsal.mjs";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";

const AGENT = "zq-agent-7", OTHER = "other-9", NOW = 1_700_000_000_000;
const PEOPLE = { ana: { dono: true }, bia: {}, caio: { agirSemAprovacao: true } };
const ALL = { [AGENT]: { nome: "Zq" }, [OTHER]: { nome: "Other" }, revy: {} };
const tool = (slug) => `composio_ana--${AGENT}__${slug}`;
const EMAIL = tool("GMAIL_SEND_EMAIL"), DELETE = tool("GMAIL_DELETE_MESSAGE"), ACCOUNT = { id: "ca_1", apelido: "Personal" };
const CARD = { titulo: "Rodar", onde: "x", detalhes: [] };

// One call through the door both engines use. `on`: the agents that act on their own.
async function ask({ on = [], person = "ana", toolName = EMAIL, params = { recipient_email: "new@z.com" }, waiting, inRoutine, call = {}, always = [], account = ACCOUNT, change = (a) => a, store = emMemoria(), log = registroEmMemoria(), at = NOW } = {}) {
  for (const agente of on) await store.ligar({ agente, nascido: "" }, "ana");
  for (const [agente, name] of always) await store.liberar({ agente, nascido: "" }, { conta: ACCOUNT.id, acao: nomeDaAcao(name) }, "ana");
  const autonomia = change(criarAutonomia({ agentes: () => ALL, banco: store, contaDe: async () => account }));
  const answer = await avaliarChamada(log, {
    entrada: `${person}--${AGENT}`, pessoas: PEOPLE, lerAgentes: () => ALL, raiz: "/x", autonomia, daRotina: inRoutine, quemEspera: waiting,
    chamada: { chave: "agent:x:explicit:1", sessao: "s", toolName, params, ...call },
  }, at);
  return { answer, log, request: [...log.linhas?.values() ?? []].at(-1) };
}
// The answer without what is new in each request.
const plain = ({ aprovacao, ...rest }) => ({ ...rest, ...(aprovacao && { aprovacao: { ...aprovacao, id: null, wouldPass: null } }) });

for (const [name, o] of [
  ["an e-mail", {}],
  ["deleting", { toolName: DELETE, params: { message_id: "1" } }],
  ["spending money", { toolName: "shop__acao_comprar", params: {} }],
  ["an account it cannot tell", { account: null }],
  ["a team member's request", { person: "bia" }],
  ["a team member who acts without approval", { person: "caio" }],
  ["called by an agent that asks", { waiting: () => ["revy"] }],
  ["called by an agent that acts on its own", { others: [OTHER], waiting: () => [OTHER] }],
  ["called by an agent that may always send this", { always: [[OTHER, EMAIL]], waiting: () => [OTHER] }],
  ["the same, in a routine", { always: [[OTHER, EMAIL]], waiting: () => [OTHER], inRoutine: true }],
  ["called, without a way to tell by whom", { waiting: () => null }],
  ["a routine", { inRoutine: true, call: { cron: "c1" } }],
  ["a routine that deletes", { inRoutine: true, toolName: DELETE, params: { message_id: "1" } }],
  ["a script with its own card", { toolName: "brain_ana__rodar", params: { skill: "report", acao: "send" }, call: { sim: CARD } }],
]) test(`the note says what happens once the switch is on: ${name}`, async () => {
  const { others = [], ...rest } = o;
  const off = await ask({ ...rest, on: others }), on = await ask({ ...rest, on: [...others, AGENT] });
  assert.equal(off.answer.passa, false);
  assert.equal(off.request.wouldPass, on.answer.passa);
  // The same call without the note gets the same answer.
  const without = await ask({ ...rest, on: others, change: ({ rehearse: _, ...a }) => a });
  assert.deepEqual(plain(off.answer), plain(without.answer));
  assert.equal("wouldPass" in without.request, false);
});

test("no note: the agent is already on, or the check fails", async () => {
  const deleting = { toolName: DELETE, params: { message_id: "1" } };
  assert.equal("wouldPass" in (await ask({ ...deleting, on: [AGENT] })).request, false);
  const store = emMemoria(), real = store.estado; let reads = 0;
  store.estado = (q) => (++reads === 2 ? Promise.reject(new Error("down")) : real(q));
  const { answer, request } = await ask({ store });
  assert.equal(reads, 2); assert.equal(answer.nova, true); assert.equal("wouldPass" in request, false);
  const thrown = await ask({ change: (a) => ({ ...a, rehearse: () => { throw new Error("x"); } }) });
  assert.equal(thrown.answer.nova, true); assert.equal("wouldPass" in thrown.request, false);
});

test("the turn that only reads asks with the switch on too", async () => {
  assert.equal((await ask({ change: (a) => a.soLendo() })).request.wouldPass, false);
});

test("an approved call passes once, a waiting one is not noted again, and the note does not leave the server", async () => {
  const store = emMemoria(), log = registroEmMemoria(); let notes = 0;
  const change = (a) => ({ ...a, rehearse: (c) => { notes++; return a.rehearse(c); } });
  const { answer } = await ask({ store, log, change });
  assert.equal((await ask({ store, log, change })).answer.nova, false);
  assert.equal(notes, 1); assert.equal("wouldPass" in publica(answer.aprovacao), false);
  await decidir(log, { id: answer.aprovacao.id, pessoa: "ana", decisao: "aceitar" }, NOW);
  assert.equal((await ask({ store, log, change })).answer.passa, true); assert.equal(notes, 1);
  assert.equal((await rehearsal(log, { id: AGENT }, NOW)).total, 1);
});

// A week: `count` e-mails and `deletes`, one minute apart, the first `refuse` e-mails refused.
async function week(log, { count, deletes = 0, refuse = 0, start = NOW }) {
  for (let i = 0; i < count + deletes; i++) {
    const at = start + i * 60_000, o = i < count ? { params: { recipient_email: `p${i}@z.com` } } : { toolName: DELETE, params: { message_id: String(i) } };
    const { answer } = await ask({ ...o, log, at });
    if (i < refuse || i >= count) assert.ok((await decidir(log, { id: answer.aprovacao.id, pessoa: "ana", decisao: "recusar" }, at + 1)).aprovacao);
  }
}

async function counts(log) {
  await week(log, { count: 21, deletes: 2, refuse: 2 });
  await log.gravar({ id: "0".repeat(16), agente: `ana--${AGENT}`, tipo: "review", titulo: "Enviar o review", criado: NOW, expira: NOW + GUARDA_MS, estado: "recusado" });
  await log.gravar({ id: "1".repeat(16), agente: `ana--${OTHER}`, titulo: "x", criado: NOW, expira: NOW + 1, estado: "recusado", wouldPass: true });
  const seen = await rehearsal(log, { id: AGENT }, NOW + 3_600_000);
  assert.deepEqual({ ...seen, refused: seen.refused.map(({ id: _, ...r }) => r) }, {
    total: 23, alone: 21, unanswered: 19,
    refused: [1, 0].map((i) => ({ action: `mandar um e-mail para p${i}@z.com`, where: "Gmail · Personal", when: NOW + i * 60_000 })).map((r, i) => ({ ...r, where: seen.refused[i].where })),
  });
  // One that got its yes is not without an answer.
  const sent = await ask({ log, params: { recipient_email: "yes@z.com" }, at: NOW + 3_500_000 });
  await decidir(log, { id: sent.answer.aprovacao.id, pessoa: "ana", decisao: "aceitar" }, NOW + 3_500_001);
  const after = await rehearsal(log, { id: AGENT }, NOW + 3_600_000); assert.deepEqual([after.total, after.alone, after.unanswered], [24, 22, 19]);
  // A deleted agent's requests are not those of another with the same id.
  assert.equal((await rehearsal(log, { id: AGENT, born: new Date(NOW + 20 * 60_000).toISOString() }, NOW + 3_600_000)).total, 4);
  // Seven days on, only the newer ones are left.
  assert.equal((await rehearsal(log, { id: AGENT }, NOW + GUARDA_MS + 20 * 60_000)).total, 3);
}
test("counts the week, with what was refused and would have passed, the newest first", () => counts(registroEmMemoria()));
test("counts the same in the database", { skip: semBanco }, async (t) => { const db = await bancoDeTeste(t, { migrado: true }); await counts(registroNoBanco(async () => db)); });

test("the sheet has the rehearsal only while the agent asks, and opens without the database", async (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "rehearsal-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const p of ["config", "estado"]) mkdirSync(join(raiz, p));
  const { id } = criarAgente(raiz, { nome: "Zq", personagem: "ideias", faz: "Testa.", instrucoes: "", contas: [] }, NOW), registro = registroEmMemoria();
  await registro.gravar({ id: "a", agente: `ana--${id}`, titulo: "Você quer sair?", onde: "x", criado: NOW + 1, expira: NOW + 2, estado: "recusado", wouldPass: true });
  const sheet = (autonomia, log = registro) => withRehearsal({ raiz, registro: log, agentes: [{ id, autonomia }], agora: NOW + 5 }).then(([a]) => a);
  assert.deepEqual((await sheet("pergunta")).rehearsal, { total: 1, alone: 1, unanswered: 0, refused: [{ id: "a", action: "sair", where: "x", when: NOW + 1 }] });
  assert.equal("rehearsal" in await sheet("sozinho"), false);
  assert.deepEqual(await sheet("pergunta", { listar: async () => { throw new Error("down"); } }), { id, autonomia: "pergunta" });
});
