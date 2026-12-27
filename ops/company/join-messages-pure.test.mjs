import assert from "node:assert/strict";
import { test } from "node:test";
import { planejar, juntarDados } from "./join-messages.mjs";

const message = (papel, texto, dados = {}) => ({ papel, texto, dados });

test("a stale incoming list keeps saved-only messages before new ones", () => {
  const saved = [message("user", "first"), message("assistant", "saved reply")];
  const incoming = [message("user", "first"), message("user", "new question")];
  const plan = planejar(saved, incoming);
  assert.deepEqual(plan.lista, [
    { i: 0, j: 0, papel: "user" },
    { i: 1, j: undefined, papel: "assistant" },
    { j: 1, papel: "user" },
  ]);
  assert.deepEqual(plan.saem, []);
});

test("only explicitly removed unread user messages leave the saved list", () => {
  const saved = [
    message("user", "read"),
    message("user", "remove", { naoLida: true }),
    message("user", "keep", { naoLida: true }),
    message("assistant", "reply", { naoLida: true }),
  ];
  const incoming = [];
  assert.deepEqual(planejar(saved, incoming).saem, []);
  const plan = planejar(saved, incoming, { tirar: ["read", "remove", "reply"] });
  assert.deepEqual(plan.saem, [1]);
  assert.deepEqual(plan.lista.map(({ i }) => i), [0, 2, 3]);
});

test("repeated texts retain each distinct message", () => {
  const saved = [message("user", "ok", { quando: 1 }), message("user", "ok", { quando: 2 })];
  const incoming = [...saved, message("user", "ok", { quando: 3 })];
  const plan = planejar(saved, incoming);
  assert.deepEqual(plan.lista, [
    { i: 0, j: 0, papel: "user" },
    { i: 1, j: 1, papel: "user" },
    { j: 2, papel: "user" },
  ]);
  assert.deepEqual(plan.saem, []);
});

test("a decided approval stays decided when stale data says pending", () => {
  const decided = { id: "approval-1", estado: "aprovada" };
  const pending = { id: "approval-1", estado: "pendente" };
  const extra = { id: "approval-2", estado: "pendente" };
  assert.deepEqual(
    juntarDados({ aprovacoes: [decided] }, { aprovacoes: [pending, extra] }),
    { aprovacoes: [decided, extra] },
  );
});
