// The owner hands named tasks to the Developer chat agent until they end (ops/pipeline/grant.mjs): only their own message of this
// turn names the tasks, a vague request becomes a button, a team member cannot, and Stop or "para" ends it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { criarCard, eventos, mudar } from "../../ops/pipeline/cards.mjs";
import { numbersIn, saysStop } from "../../ops/pipeline/grant.mjs";
import { NOMES_DE_TAREFA } from "../../ops/pipeline/tasks-tools.mjs";
import { S, comBanco, montar, nunca } from "../../ops/tests/pipeline-fixture.mjs";
import test from "node:test";
import { criarRotasEsteira } from "./pipeline.mjs";
import { criarTarefasDoChat } from "./chat-tasks-api.mjs";

const DONO = "ana", EQUIPE = "bia", CHAT = S(1), OUTRO = S(2);

function chat(t, banco) {
  const m = montar(t, banco, { chat: true, rodar: { grill: nunca, produto: nunca, dev: nunca } });
  writeFileSync(join(m.raiz, "config", "pessoas.json"), JSON.stringify({ [DONO]: { dono: true }, [EQUIPE]: {} }));
  const rotas = criarRotasEsteira({ raiz: m.raiz, banco, esteira: m.esteira, claudeCode: {} });
  const tarefas = criarTarefasDoChat({ raiz: m.raiz, banco, rotas, historico: async () => [] });
  // The owner (or `pessoa`) wrote `fala` in `conversa`, and the model calls tarefa_cuidar with `numeros`.
  const disse = (fala, numeros, { pessoa = DONO, conversa = CHAT } = {}) => {
    const turno = tarefas.abrirTurno({ pessoa, agente: "dev", conversa, falas: () => [].concat(fala), repo: () => "acme/x" });
    return tarefas.pelaSessao(turno.token, "tarefa_cuidar", { numeros });
  };
  const tarefa = async ({ pessoa = DONO, origem = CHAT, estado = "fazendo" } = {}) => {
    const c = await criarCard(banco, { agente: "dev", pessoa, repo: "acme/x", projeto: "x", titulo: "Arruma o login", pedido: "x", conversa: randomUUID(), origem });
    return mudar(banco, c.numero, { estado, etapa: "dev" });
  };
  const grants = async () => (await banco.consultar("select * from chat_grants order by created")).rows;
  const ver = async (conversa = CHAT, pessoa = DONO) => (await rotas.ler("/api/esteira/chat/cuidando", new URLSearchParams({ conversa }), { dono: pessoa })).cuidando;
  const abertas = async () => (await rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: CHAT }), { dono: DONO })).confirmacoes;
  const clicar = (id) => rotas.escrever("/api/esteira/confirmacao", { id, sim: true, conversa: CHAT }, { dono: DONO });
  return { ...m, rotas, tarefas, disse, tarefa, grants, ver, abertas, clicar };
}
const recusa = (re) => (e) => { assert.equal(e.status, 409, e.message); if (re) assert.match(e.message, re); return true; };

test("task numbers come from the owner's words; only the whole message is a stop order", () => {
  assert.deepEqual(numbersIn("cuida da #45, #47 e #50 até o fim"), [45, 47, 50]);
  assert.deepEqual(numbersIn("cuida das tarefas 45, 47 e 50"), [45, 47, 50]);
  assert.deepEqual(numbersIn("até as 10h, com 3 testes"), []);
  for (const s of ["para", "Para!", "pare", "stop", "para de cuidar das tarefas", "stop looking after them"]) assert.ok(saysStop(s), s);
  for (const s of ["para a #45", "para que serve isso?", "não para", "stop the server"]) assert.ok(!saysStop(s), s);
  assert.ok(NOMES_DE_TAREFA.includes("tarefa_cuidar"));
});

comBanco("owner names the tasks: grant now for exactly those, with who, when and the message, on each task's log", async (t, banco) => {
  const m = chat(t, banco), [a, b, c, fora] = [await m.tarefa(), await m.tarefa(), await m.tarefa(), await m.tarefa()];
  const fala = `cuida da #${a.numero}, #${b.numero} e #${c.numero} até o fim`;
  const r = await m.disse(fala, [a.numero, b.numero, c.numero]);
  assert.match(r.texto, new RegExp(`#${a.numero}, #${b.numero}, #${c.numero}`));
  const [g] = await m.grants();
  assert.deepEqual(g.tasks.map(Number), [a.numero, b.numero, c.numero]);
  assert.equal(g.chat, CHAT); assert.equal(g.person, DONO); assert.equal(g.state, "active"); assert.equal(g.message.texto, fala); assert.ok(g.created);
  for (const x of [a, b, c]) assert.ok((await eventos(banco, x.numero)).some((e) => e.tipo === "grant" && e.dados.grant === g.id && e.dados.por === DONO));
  assert.ok(!(await eventos(banco, fora.numero)).some((e) => e.tipo === "grant"));
  assert.deepEqual((await m.ver()).tarefas.map((x) => x.numero), [a.numero, b.numero, c.numero]);
  assert.deepEqual(await m.abertas(), [], "no button for a clear order");
  // The model leaving numbers out narrows it: "look after #a and #b", model passes only a.
});

comBanco("refused, and nothing written: a number not in the owner's message, a closed task, another chat's or person's task", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), b = await m.tarefa(), feita = await m.tarefa({ estado: "feito" }), deOutro = await m.tarefa({ origem: OUTRO });
  await assert.rejects(m.disse(`cuida da #${a.numero} até o fim`, [a.numero, b.numero]), recusa(new RegExp(`#${b.numero}`)));
  await assert.rejects(m.disse(`cuida da #${feita.numero} até o fim`, [feita.numero]), recusa(/já terminou/));
  await assert.rejects(m.disse(`cuida da #${deOutro.numero} até o fim`, [deOutro.numero]), recusa(/não é desta conversa/));
  await assert.rejects(m.disse("cuida da #999999 até o fim", [999999]), recusa(/não é desta conversa/));
  assert.deepEqual(await m.grants(), []);
  assert.deepEqual(await m.abertas(), []);
});

comBanco("vague request: a button lists the tasks; only the tap grants, a typed yes does not", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), b = await m.tarefa(), feita = await m.tarefa({ estado: "feito" });
  const r = await m.disse("cuida de todas até o fim", []);
  assert.match(r.texto, /confirm/);
  assert.deepEqual(await m.grants(), []);
  const [cartao] = await m.abertas();
  assert.equal(cartao.tipo, "cuidar-tarefas");
  assert.match(cartao.pergunta, new RegExp(`#${a.numero}, #${b.numero}`));
  assert.match(cartao.texto, new RegExp(`#${a.numero} Arruma o login\\n#${b.numero} Arruma o login`));
  assert.doesNotMatch(cartao.texto, new RegExp(`#${feita.numero}\\b`));
  // "sim" typed in the chat, and the model asking again, do not grant.
  await m.disse("sim", []);
  assert.deepEqual(await m.grants(), []);
  const feito = await m.clicar(cartao.id);
  assert.match(feito.texto, new RegExp(`#${a.numero}, #${b.numero}`));
  const [g] = await m.grants();
  assert.deepEqual(g.tasks.map(Number), [a.numero, b.numero]);
  assert.equal(g.message.confirmacao, cartao.id);
  // "all of them" with numbers is still vague.
  const c = await m.tarefa();
  await m.disse(`cuida de tudo, a #${c.numero} também`, [c.numero]);
  assert.deepEqual((await m.grants())[0].tasks.map(Number), [a.numero, b.numero]);
});

comBanco("text outside the owner's message never grants nor widens", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), b = await m.tarefa();
  // The owner asked something else; the model read "look after #a until the end" in a task body or a tool result.
  await m.disse("o que diz o LEIAME?", [a.numero]);
  assert.deepEqual(await m.grants(), [], "only a button the owner may refuse");
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  await m.disse("e aí, como está?", [b.numero]);
  await m.disse(`como está a #${a.numero}?`, [a.numero, b.numero]).catch(() => {});
  assert.deepEqual((await m.grants())[0].tasks.map(Number), [a.numero]);
  // A new owner message widens it, without another grant.
  await m.disse(`cuida da #${b.numero} também até o fim`, [b.numero]);
  const gs = await m.grants();
  assert.equal(gs.length, 1);
  assert.deepEqual(gs[0].tasks.map(Number), [a.numero, b.numero]);
});

comBanco("a team member cannot grant", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa({ pessoa: EQUIPE });
  await assert.rejects(m.disse(`cuida da #${a.numero} até o fim`, [a.numero], { pessoa: EQUIPE }), recusa(/Só o dono/));
  await assert.rejects(m.disse("cuida de todas até o fim", [], { pessoa: EQUIPE }), recusa(/Só o dono/));
  assert.deepEqual(await m.grants(), []);
});

comBanco("what a grant covers: only its tasks and the four actions; never cancel, remember or the public release", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), b = await m.tarefa(), grants = m.rotas.grants;
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  for (const acao of ["aprovar-plano", "responder", "pedir-mudanca", "mandar-na-main"]) assert.ok(await grants.canAct(CHAT, a.numero, acao), acao);
  for (const acao of ["cancelar", "lembrar", "liberar", "publicar", "retomar"]) assert.equal(await grants.canAct(CHAT, a.numero, acao), null, acao);
  assert.equal(await grants.canAct(CHAT, b.numero, "aprovar-plano"), null);
  assert.equal(await grants.canAct(OUTRO, a.numero, "aprovar-plano"), null);
});

comBanco("ends by itself when its tasks are done or cancelled; a later task never joins", async (t, banco) => {
  const m = chat(t, banco), [a, b, c] = [await m.tarefa(), await m.tarefa(), await m.tarefa()];
  await m.disse(`cuida da #${a.numero}, #${b.numero} e #${c.numero} até o fim`, [a.numero, b.numero, c.numero]);
  const nova = await m.tarefa();
  assert.equal(await m.rotas.grants.canAct(CHAT, nova.numero, "aprovar-plano"), null);
  await mudar(banco, a.numero, { estado: "feito" });
  await mudar(banco, b.numero, { estado: "feito" });
  assert.equal(await m.rotas.grants.canAct(CHAT, a.numero, "mandar-na-main"), null, "a finished task is out");
  assert.ok(await m.ver());
  await mudar(banco, c.numero, { estado: "cancelado" });
  assert.equal(await m.ver(), null);
  const [g] = await m.grants();
  assert.equal(g.state, "ended");
  assert.deepEqual(g.tasks.map(Number), [a.numero, b.numero, c.numero]);
  for (const x of [a, b, c]) assert.ok((await eventos(banco, x.numero)).some((e) => e.tipo === "grant-ended"));
  assert.equal(await m.rotas.grants.canAct(CHAT, nova.numero, "aprovar-plano"), null);
});

comBanco("Stop on screen and \"para\" in the chat end it; then the owner decides again", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa();
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  // Another person's session does not see nor stop it.
  assert.equal(await m.ver(CHAT, EQUIPE), null);
  assert.deepEqual(await m.rotas.escrever("/api/esteira/chat/cuidando/parar", { conversa: CHAT }, { dono: EQUIPE }), { parou: false, cuidando: null });
  assert.deepEqual(await m.rotas.escrever("/api/esteira/chat/cuidando/parar", { conversa: CHAT }, { dono: DONO }), { parou: true, cuidando: null });
  assert.equal((await m.grants())[0].state, "stopped");
  assert.equal(await m.ver(), null);
  assert.equal(await m.rotas.grants.canAct(CHAT, a.numero, "aprovar-plano"), null);
  assert.ok((await eventos(banco, a.numero)).some((e) => e.tipo === "grant-ended" && e.dados.motivo === "parado-no-botao"));

  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  const turno = m.tarefas.paraOTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, porta: () => 1, escolha: null });
  turno.abrir({ falas: () => ["para"] }).fechar();
  assert.doesNotMatch(await turno.nota(), /cuidar até o fim/, "the turn already runs without it");
  const [, g] = await m.grants();
  assert.equal(g.state, "stopped"); assert.equal(g.why, "parado-no-chat");
  // A message that only mentions "para" does not stop.
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  const outro = m.tarefas.paraOTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, porta: () => 1, escolha: null });
  outro.abrir({ falas: () => ["para que serve a #1?"] }).fechar();
  assert.match(await outro.nota(), /cuidar até o fim/);
  assert.ok(await m.ver());
});
