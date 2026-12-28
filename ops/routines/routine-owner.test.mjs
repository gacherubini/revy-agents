// In which agent the routine proposed by conversation will run: comes from gateway context, never model writing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposalAgent, paramsWithRoutineEntry, whoWrites } from "./routine-owner.mjs";

const NO_AGENT = "Não consegui identificar o agente desta conversa, então não criei a rotina.";

test("paramsWithRoutineEntry ignores other tool", () => {
  assert.equal(paramsWithRoutineEntry({ toolName: "brain_gustavo__aprender", params: { texto: "x" } }, { agentId: "gustavo" }), undefined);
});

test("paramsWithRoutineEntry swaps forged entry and agent for context agent", () => {
  const r = paramsWithRoutineEntry({ toolName: "brain_gustavo__propor_cron", params: { pedido: "x", entrada: "gustavo", agente: "revy" } }, { agentId: "gustavo--prospeccao" });
  assert.deepEqual(r, { params: { pedido: "x", entrada: "gustavo--prospeccao" } });
});

test("paramsWithRoutineEntry without agentId blocks", () => {
  for (const ctx of [{}, undefined, { agentId: "" }, { agentId: 3 }]) {
    const r = paramsWithRoutineEntry({ toolName: "brain_gustavo__propor_cron", params: { entrada: "gustavo" } }, ctx);
    assert.equal(r.block, true);
    assert.equal(r.blockReason, NO_AGENT);
  }
});

test("who writes line, edit and skill comes from context; without it stays unknown, never what model said", () => {
  for (const tool of ["propor", "propor_edicao", "propor_skill"]) {
    const withContext = (ctx) => paramsWithRoutineEntry({ toolName: `brain_gustavo__${tool}`, params: { texto: "x", entrada: "gustavo--prospeccao" } }, ctx);
    assert.deepEqual(withContext({ agentId: "gustavo" }), { params: { texto: "x", entrada: "gustavo" } }, tool);
    assert.deepEqual(withContext(undefined), { params: { texto: "x", entrada: null } }, tool);
  }
  assert.equal(whoWrites({ pessoa: "gustavo", env: {}, entrada: "gustavo--prospeccao" }), "prospeccao");
  assert.equal(whoWrites({ pessoa: "gustavo", env: {}, entrada: "gustavo" }), "revy");
  assert.equal(whoWrites({ pessoa: "gustavo", env: { BRAIN_MCP_AGENTE: "financas" }, entrada: null }), "financas");
  for (const entrada of [null, undefined, "maria--financas"]) assert.equal(whoWrites({ pessoa: "gustavo", env: {}, entrada }), null);
});

test("proposalAgent", () => {
  assert.equal(proposalAgent({ pessoa: "gustavo", env: {}, entrada: "gustavo--prospeccao" }), "prospeccao");
  assert.equal(proposalAgent({ pessoa: "gustavo", env: {}, entrada: "gustavo" }), undefined);
  assert.equal(proposalAgent({ pessoa: "gustavo", env: {} }), undefined);
  assert.throws(() => proposalAgent({ pessoa: "gustavo", env: {}, entrada: "maria--financas" }), /rotina de outra pessoa/);
  assert.equal(proposalAgent({ pessoa: "gustavo", env: { BRAIN_MCP_AGENTE: "prospeccao" }, entrada: "gustavo" }), "prospeccao");
  assert.equal(proposalAgent({ pessoa: "gustavo", env: { BRAIN_MCP_AGENTE: "revy" }, entrada: "gustavo--prospeccao" }), undefined);
});
