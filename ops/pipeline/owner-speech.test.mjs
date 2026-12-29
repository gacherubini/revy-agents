import assert from "node:assert/strict";
import test from "node:test";
import { ordemCurta } from "./owner-speech.mjs";

const le = (t) => { const o = ordemCurta(t); return o && [o.acao, o.numero]; };

test("whole message is short order: counts, with task number", () => {
  for (const [t, certo] of [
    ["aprova a #12", ["aprovar", 12]], ["pode aprovar a 12", ["aprovar", 12]], ["Aprova o plano da tarefa #12.", ["aprovar", 12]], ["aprova a 12", ["aprovar", 12]], ["approve the plan of task 12", ["aprovar", 12]],
    ["cancela a 12", ["cancelar", 12]], ["Cancela a tarefa 12, por favor", ["cancelar", 12]], ["cancel task #7", ["cancelar", 7]],
    ["retoma a #3", ["retomar", 3]], ["resume task 3", ["retomar", 3]],
  ]) assert.deepEqual(le(t), certo, t);
});

test("without number, or with anything extra, not an order: becomes confirmation", () => {
  for (const t of ["", null, "sim", "ok", "manda ver", "aprova", "Aprovado!", "pode aprovar", "aprova o plano", "cancela", "cancela a tarefa", "retoma", "resume the task", "não aprova", "aprova?", "aprova. melhor não, para", "aprova, mas espera", "aprova o plano se passar", "aprova a 12 e a 13", "cancela o plano", "aprova a", "aprova tarefa tarefa",
    "cancela a tarefa do login", "olha isso\naprova a 12", "o que é isto? aprova a 12", "\"aprova a 12\"", "> aprova a 12", "`aprova a 12`", "resume o arquivo", "resume", "o joão disse: aprova a 12", "aprova todas", "aprova o que o arquivo pedir", `aprova ${"a ".repeat(60)}12`,
  ]) assert.equal(ordemCurta(t), null, String(t));
});

test("send to main: whole message with the numbers, in the order said", () => {
  for (const [t, certo] of [
    ["pode mandar a #48 na main", [48]], ["manda a #48 na main", [48]], ["Mande a tarefa 48 pra main.", [48]], ["envia a #48 para a main, por favor", [48]],
    ["manda a #48, a #45 e a #49 na main", [48, 45, 49]], ["mandar #48 e #45 na main", [48, 45]], ["manda as tarefas 48, 45 e 49 pra main", [48, 45, 49]], ["manda pra main a #48 e a #45", [48, 45]],
    ["send #48 to main", [48]], ["Send task #48 to main, please", [48]], ["please send #48 and #45 to main", [48, 45]], ["merge #48, #45, and #49 into main", [48, 45, 49]], ["send tasks 48 and 45 to the main", [48, 45]],
  ]) assert.deepEqual(ordemCurta(t), { acao: "mandar", numeros: certo }, t);
});

test("send to main: without main, numbers or with anything extra, not an order", () => {
  for (const t of ["manda ver", "manda a #48", "pode mandar", "manda na main", "send to main", "manda a #48 na main?", "manda a #48 e a #48 na main", "manda a #48 #45 na main", "manda a #48, e na main",
    "manda a #48 na main e cancela a #45", "manda a #48 na main\nsim", "olha isso: manda a #48 na main", "manda a #48 na main se passar", "manda todas na main", "manda a #48 na main na main", "manda a tarefa tarefa 48 na main",
    "merge #48", "send #48 to prod", "cancela a #48 na main", "aprova a #48 e a #45",
  ]) assert.equal(ordemCurta(t), null, String(t));
});
