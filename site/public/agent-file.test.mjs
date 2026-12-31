import { test } from "node:test";
import assert from "node:assert/strict";
import { readAgentFile, writeAgentFile } from "./agent-file.mjs";
import { PERSONAGENS, validarAgente } from "../../ops/agent/agents.mjs";

const agent = { nome: "Guide", faz: "Help", personagem: "ideias", instrucoes: "Review first.\nAsk before acting." };
const extras = { contas: ["navegador"], aprende: true, autonomia: true, memory: "private", chats: ["private"], key: "private", openSource: {}, people: ["private"] };

test("export and import round-trip only the four portable fields", () => {
  assert.deepEqual(JSON.parse(writeAgentFile({ ...agent, ...extras })), agent);
  assert.deepEqual(readAgentFile(writeAgentFile(agent)), agent);
  assert.deepEqual(readAgentFile(JSON.stringify({ ...agent, ...extras })), agent);
  assert.deepEqual(readAgentFile(JSON.stringify({ ...agent, ["__proto__"]: { contas: ["all"] } })), agent);
});

test("accepts the registry's characters and validates at the same length limits", () => {
  for (const personagem of PERSONAGENS) {
    const input = { nome: "x".repeat(40), faz: "x".repeat(160), personagem, instrucoes: "x".repeat(4000) };
    const result = readAgentFile(writeAgentFile(input));
    assert.deepEqual(validarAgente({ ...result, contas: [] }), { ...input, contas: [] });
  }
  for (const [key, length] of [["nome", 41], ["faz", 161], ["instrucoes", 4001]]) {
    const input = { ...agent, [key]: "x".repeat(length) };
    assert.throws(() => readAgentFile(JSON.stringify(input)));
    assert.throws(() => validarAgente({ ...input, contas: [] }));
  }
  assert.deepEqual(readAgentFile(JSON.stringify({ ...agent, nome: " Guide ", faz: "", instrucoes: "" })), { ...agent, faz: "", instrucoes: "" });
});

test("rejects malformed, missing, wrong-type and unknown-character input", () => {
  for (const input of ["{", "null", "[]", "42", "{}", JSON.stringify({ ...agent, nome: " " }), JSON.stringify({ ...agent, faz: 1 }), JSON.stringify({ ...agent, instrucoes: null }), JSON.stringify({ ...agent, personagem: "unknown" })]) {
    assert.throws(() => readAgentFile(input));
  }
  assert.throws(() => writeAgentFile(Object.create(agent)));
});
