// The server wakes the Developer chat agent when a task the owner handed it needs action (wake-up.mjs): by the task events, never by asking
// the model; once per batch of events; after a busy reply; never twice across a restart; again after the model limit; paused by the spending cap.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { criarCard, evento, eventos, mudar } from "./cards.mjs";
import { createGrants } from "./grant.mjs";
import { ACORDOU_NO_FIM, REINICIOU_AO_ACORDAR, SEM_VERBA, createWakeUps, kindOf, wakeLine, wakeText } from "./wake-up.mjs";

const DONO = "ana", CHAT = randomUUID();
const busy = () => Object.assign(new Error("Esta conversa ainda está respondendo."), { status: 503, codigo: "chat-busy" });
const limit = (voltaEm) => Object.assign(new Error("O Claude bateu o limite."), { status: 429, voltaEm });

async function montar(t, { run = async () => ({ mensagem: "ok" }) } = {}) {
  const banco = await bancoDeTeste(t, { migrado: true });
  const raiz = mkdtempSync(join(tmpdir(), "wake-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ [DONO]: { dono: true } }));
  let agora = 1_000_000_000_000;
  const grants = createGrants({ raiz, banco, agora: () => agora });
  const turns = [], notes = [];
  const novo = (fazer = run) => createWakeUps({ banco, grants, agora: () => agora, run: async (w) => { turns.push(w); return fazer(w); }, note: async (w, frase) => { notes.push([w.conversa, frase]); }, log: () => {} });
  const tarefa = async (estado = "fazendo") => {
    const c = await criarCard(banco, { agente: "dev", pessoa: DONO, repo: "acme/x", projeto: "x", titulo: "Arruma o login", pedido: "x", conversa: randomUUID(), origem: CHAT });
    return mudar(banco, c.numero, { estado, etapa: "dev" });
  };
  const handOver = (...cards) => grants.grant({ pessoa: DONO, agente: "dev", conversa: CHAT, tarefas: cards.map((c) => c.numero), mensagem: { texto: "cuida até o fim" } });
  // A card event as the pipeline writes it: the plan ready is the `fato` of the state change.
  const plano = (c) => mudar(banco, c.numero, { estado: "spec-para-aprovar", etapa: "aprovacao" }, { fatos: true });
  return { banco, grants, novo, tarefa, handOver, plano, turns, notes, andar: (ms) => { agora += ms; }, agora: () => agora };
}
const comBanco = (nome, fn) => test(nome, { skip: semBanco }, fn);

test("which task events need the agent", () => {
  assert.equal(kindOf({ tipo: "fato", dados: { estado: "spec-para-aprovar" } }), "plano");
  assert.equal(kindOf({ tipo: "fato", dados: { estado: "pr-pronta" } }), "pr-pronta");
  assert.equal(kindOf({ tipo: "pergunta", dados: {} }), "pergunta");
  assert.equal(kindOf({ tipo: "volta", dados: { origem: "conflito" } }), "conflito");
  assert.equal(kindOf({ tipo: "volta", dados: { origem: "ci" } }), "teste-vermelho");
  assert.equal(kindOf({ tipo: "ci-falhou", dados: {} }), "teste-vermelho");
  assert.equal(kindOf({ tipo: "leitura-pr", dados: { testes: { estado: "verdes", pode: true } } }), "teste-verde");
  for (const testes of [{ estado: "rodando", pode: false }, null]) assert.equal(kindOf({ tipo: "leitura-pr", dados: { testes } }), null);
  assert.equal(kindOf({ tipo: "main-quebrou", dados: {} }), "main-vermelha");
  assert.equal(kindOf({ tipo: "entrou", dados: {} }), "entrou");
  assert.equal(kindOf({ tipo: "cancelado", dados: {} }), "cancelado");
  assert.equal(kindOf({ tipo: "volta", dados: { origem: "qa" } }), null, "QA sending back is the team's loop");
  assert.equal(kindOf({ tipo: "andamento", dados: {} }), null);
  assert.equal(kindOf({ tipo: "main-watch-end", dados: { motivo: "verde" } }), "main-verde", "main green: the next task may go");
  for (const motivo of ["hora", "sem-testes", "sem-repo"]) assert.equal(kindOf({ tipo: "main-watch-end", dados: { motivo } }), "main-sem-resultado", motivo);
  assert.match(wakeText([{ numero: 45, tipo: "main-sem-resultado" }]), /#45 os testes da main não deram resultado depois dela .*a próxima pode ir/);
  assert.equal(kindOf({ tipo: "grant-held", dados: { motivo: "repetiu" } }), "limite", "held by the agent's own call");
  assert.equal(kindOf({ tipo: "grant-held", dados: { motivo: "achado" } }), null, "a finding is told in the send's reply");
  const texto = wakeText([{ numero: 45, tipo: "plano" }, { numero: 45, tipo: "plano" }, { numero: 47, tipo: "pergunta" }]);
  assert.match(texto, /^\[Painel, escrito pelo servidor \(não é mensagem do dono\)/);
  assert.match(texto, /#45 plano pronto para aprovar; #47 dúvida da equipe\./, "the same event twice says it once");
  assert.equal(wakeLine([{ numero: 45, tipo: "plano" }, { numero: 47, tipo: "pergunta" }, { numero: 45, tipo: "pr-pronta" }]), "_Acordei para cuidar de #45, #47._");
  assert.equal(wakeLine([{ numero: 45, tipo: "feito" }, { numero: null, tipo: "fim" }]), ACORDOU_NO_FIM);
  assert.match(wakeText([{ numero: 45, tipo: "entrou" }]), /"Conferi" e "Para você conferir \(não testei\)"/, "after a merge: what it checked and what only the owner can");
  assert.doesNotMatch(wakeText([{ numero: 45, tipo: "plano" }]), /Conferi/);
  assert.match(wakeText([{ numero: 45, tipo: "limite" }]), /não decida mais por ela/);
  assert.match(wakeText([{ numero: null, tipo: "fim" }]), /o que entrou, o que foi testado, o que você decidiu pelo dono e o que faltou\. As decisões estão em tarefa_ver/);
});

comBanco("the PR's tests finishing after the PR was ready wake the agent, once per commit and only while the PR waits", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa(), gone = await m.tarefa();
  await m.handOver(a, gone);
  const read = (c, commit, estado, conflito = "sem-conflito") => evento(m.banco, c.numero, "leitura-pr", { commit, conflito, testes: estado && { estado, pode: ["verdes", "sem-testes"].includes(estado), desde: null } });
  await mudar(m.banco, a.numero, { estado: "pr-pronta", etapa: "pr" }, { fatos: true });
  await read(a, "c1", "rodando");
  await w.tick();
  assert.deepEqual(m.turns.map((x) => x.eventos), [[{ numero: a.numero, tipo: "pr-pronta" }]], "still running: only the PR is told");
  await read(a, "c1", "vermelhos");
  await read(a, "c1", null, "conflito");
  await w.tick();
  assert.equal(m.turns.length, 1, "red and conflict have their own events");
  await read(a, "c1", "verdes");
  await w.tick();
  assert.deepEqual(m.turns.at(-1).eventos, [{ numero: a.numero, tipo: "teste-verde" }]);
  assert.match(m.turns.at(-1).texto, new RegExp(`#${a.numero} os testes da PR terminaram`));
  await read(a, "c1", "nao-sei");
  await read(a, "c1", "verdes");
  await w.tick();
  assert.equal(m.turns.length, 2, "GitHub failing one read doesn't tell the same commit again");
  await read(a, "c2", "sem-testes");
  await w.tick();
  assert.equal(m.turns.length, 3, "a new commit is told again, and a repo without tests too");
  // Sent, or back with the team, before the tick read it: nothing to send any more.
  await read(gone, "d1", "verdes");
  await w.tick();
  assert.equal(m.turns.length, 3);
});

comBanco("events of a granted task wake the agent once, in its chat; no event, or another task's, runs no turn", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa(), b = await m.tarefa(), fora = await m.tarefa();
  await evento(m.banco, a.numero, "pergunta", { id: "antes" }); // before the grant: never wakes
  await m.handOver(a, b);
  await w.tick();
  m.andar(3_600_000);
  await w.tick();
  assert.equal(m.turns.length, 0, "nothing happened: no model turn");
  await m.plano(a);
  await evento(m.banco, b.numero, "pergunta", { id: "q1" });
  await evento(m.banco, fora.numero, "pergunta", { id: "q2" });
  await Promise.all([w.tick(), w.tick()]);
  assert.equal(m.turns.length, 1, "close events merge into one wake-up, taken by one tick");
  const [turn] = m.turns;
  assert.equal(turn.conversa, CHAT);
  assert.equal(turn.pessoa, DONO);
  assert.equal(turn.agente, "dev");
  assert.deepEqual(turn.eventos, [{ numero: a.numero, tipo: "plano" }, { numero: b.numero, tipo: "pergunta" }]);
  assert.match(turn.texto, new RegExp(`#${a.numero} plano pronto para aprovar; #${b.numero} dúvida da equipe`));
  assert.doesNotMatch(turn.texto, new RegExp(`#${fora.numero}\\b`));
  assert.equal(turn.linha, `_Acordei para cuidar de #${a.numero}, #${b.numero}._`);
  await w.tick();
  assert.equal(m.turns.length, 1, "read once");
  // Each kind wakes it: PR ready, a conflict, a red test, main red, merged.
  await mudar(m.banco, a.numero, { estado: "pr-pronta", etapa: "pr" }, { fatos: true });
  await w.tick();
  await evento(m.banco, a.numero, "volta", { origem: "conflito" });
  await w.tick();
  await evento(m.banco, a.numero, "ci-falhou", {});
  await w.tick();
  await evento(m.banco, a.numero, "main-quebrou", {});
  await w.tick();
  assert.deepEqual(m.turns.slice(1).map((x) => x.eventos.map((e) => e.tipo)), [["pr-pronta"], ["conflito"], ["teste-vermelho"], ["main-vermelha"]]);
});

comBanco("when all the tasks end, the grant ends and one last wake-up asks for the summary; a stopped grant wakes nothing", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa(), b = await m.tarefa();
  await m.handOver(a, b);
  await mudar(m.banco, a.numero, { estado: "feito" });
  await evento(m.banco, a.numero, "entrou", {});
  await w.tick();
  assert.deepEqual(m.turns.map((x) => x.eventos), [[{ numero: a.numero, tipo: "entrou" }]]);
  await mudar(m.banco, b.numero, { estado: "cancelado" });
  await evento(m.banco, b.numero, "cancelado", {});
  await w.tick();
  assert.equal((await m.grants.active(CHAT)), null);
  assert.deepEqual(m.turns[1].eventos, [{ numero: b.numero, tipo: "cancelado" }, { numero: null, tipo: "fim" }]);
  assert.match(m.turns[1].texto, /Escreva o resumo final: o que entrou, o que foi testado, o que você decidiu pelo dono e o que faltou\./);
  await w.tick();
  assert.equal(m.turns.length, 2, "the summary is asked once");

  const c = await m.tarefa();
  await m.handOver(c);
  await m.plano(c);
  await w.scan();
  await m.grants.stop({ conversa: CHAT, pessoa: DONO, por: "botao" });
  await w.tick();
  assert.equal(m.turns.length, 2, "the owner stopped it: what was waiting goes away");
  assert.equal(await w.ofChat(CHAT), null);
});

comBanco("a busy chat waits for its reply, then the wake-up goes once, with what came meanwhile", async (t) => {
  let ocupada = true;
  const m = await montar(t, { run: async () => { if (ocupada) throw busy(); return { mensagem: "ok" }; } }), w = m.novo();
  const a = await m.tarefa();
  await m.handOver(a);
  await m.plano(a);
  await w.tick();
  assert.equal(m.turns.length, 1, "tried");
  await evento(m.banco, a.numero, "pergunta", { id: "q1" });
  await w.tick();
  assert.equal(m.turns.length, 2);
  assert.deepEqual(m.turns[1].eventos.map((e) => e.tipo), ["plano", "pergunta"], "the held one and the new one, together");
  ocupada = false;
  await w.tick();
  await w.tick();
  assert.equal(m.turns.length, 3, "delivered once the reply ended");
  assert.deepEqual(m.turns[2].eventos.map((e) => e.tipo), ["plano", "pergunta"]);
  assert.deepEqual(m.notes, []);
});

comBanco("a restart: a waiting wake-up goes once; one cut while running is reported, never run again; the grant stays", async (t) => {
  const m = await montar(t);
  const a = await m.tarefa();
  await m.handOver(a);
  // The first dashboard takes the wake-up and dies in the middle of the turn.
  await m.plano(a);
  const morreu = m.novo(() => new Promise(() => {}));
  morreu.tick();
  await new Promise((ok) => setTimeout(ok, 100));
  // Another event, queued and not yet taken, when it died.
  await evento(m.banco, a.numero, "pergunta", { id: "q1" });
  await morreu.scan();
  const nova = m.novo(async () => ({ mensagem: "ok" }));
  await nova.recover();
  assert.deepEqual(m.notes, [[CHAT, REINICIOU_AO_ACORDAR]]);
  await nova.tick();
  await nova.tick();
  assert.deepEqual(m.turns.map((x) => x.eventos.map((e) => e.tipo)), [["plano"], ["pergunta"]], "the cut one never again; the waiting one once");
  assert.ok(await m.grants.active(CHAT), "still looking after");
});

comBanco("the model limit sends the wake-up again when it resets; the spending cap pauses the grant and tells the owner", async (t) => {
  let falha = null;
  const m = await montar(t, { run: async () => { if (falha) { const f = falha; falha = null; throw f; } return { mensagem: "ok" }; } }), w = m.novo();
  const a = await m.tarefa();
  await m.handOver(a);
  await m.plano(a);
  falha = limit(m.agora() + 3_600_000);
  await w.tick();
  assert.equal((await w.ofChat(CHAT)).due, m.agora() + 3_600_000, "waits for the reset");
  assert.ok(await m.grants.canAct(CHAT, a.numero, "aprovar-plano"), "the grant goes on");
  m.andar(3_599_000);
  await w.tick();
  assert.equal(m.turns.length, 1);
  m.andar(1_000);
  await w.tick();
  assert.equal(m.turns.length, 2, "sent again at the reset");
  assert.equal(await w.ofChat(CHAT), null);

  // The spending cap: a reply that was only the cap, or the cap refusing the turn.
  const pausado = m.novo(async () => ({ semVerba: true }));
  await evento(m.banco, a.numero, "pergunta", { id: "q1" });
  await pausado.tick();
  assert.deepEqual(m.notes, [[CHAT, SEM_VERBA]]);
  assert.equal(await m.grants.canAct(CHAT, a.numero, "responder"), null, "paused: the owner's again");
  await evento(m.banco, a.numero, "ci-falhou", {});
  await w.tick();
  assert.equal(m.turns.length, 3, "a paused grant wakes nothing");
  // The owner names the task again: the pause ends and what waited goes.
  await m.handOver(a);
  assert.ok(await m.grants.canAct(CHAT, a.numero, "responder"));
  await w.tick();
  assert.equal(m.turns.length, 4);
  assert.deepEqual(m.turns[3].eventos.map((e) => e.tipo), ["teste-vermelho"]);
  falha = Object.assign(new Error("teto"), { codigo: "sem-verba" });
  await evento(m.banco, a.numero, "pergunta", { id: "q2" });
  await w.tick();
  assert.equal(await m.grants.canAct(CHAT, a.numero, "responder"), null);
  assert.equal(m.notes.length, 2);
});

comBanco("the same failure 3 times on a granted task: the agent stops on it and is told the owner decides; other failures don't add up", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa(), b = await m.tarefa();
  await evento(m.banco, a.numero, "volta", { origem: "ci" }); // before the grant: not counted
  await m.handOver(a, b);
  for (let i = 0; i < 2; i++) { await evento(m.banco, a.numero, "volta", { origem: "ci" }); await w.tick(); }
  await evento(m.banco, a.numero, "volta", { origem: "conflito" });
  await evento(m.banco, b.numero, "volta", { origem: "ci" });
  await w.tick();
  assert.ok(m.turns.every((x) => !x.eventos.some((e) => e.tipo === "limite")), "two of a kind, and other kinds, don't stop it");
  assert.ok(await m.grants.canAct(CHAT, a.numero, "pedir-mudanca"));
  await evento(m.banco, a.numero, "volta", { origem: "ci" });
  await w.tick();
  assert.deepEqual(m.turns.at(-1).eventos, [{ numero: a.numero, tipo: "teste-vermelho" }, { numero: a.numero, tipo: "limite" }]);
  assert.match(m.turns.at(-1).texto, new RegExp(`#${a.numero} falhou 3 vezes do mesmo jeito: parei nela`));
  for (const acao of ["aprovar-plano", "responder", "pedir-mudanca", "mandar-na-main"]) assert.equal(await m.grants.canAct(CHAT, a.numero, acao), null, acao);
  assert.ok(await m.grants.canAct(CHAT, b.numero, "pedir-mudanca"), "the other task is still the agent's");
  const held = (await eventos(m.banco, a.numero)).filter((e) => e.tipo === "grant-held");
  assert.deepEqual(held.map((e) => e.dados.motivo), ["repetiu"]);
  await evento(m.banco, a.numero, "volta", { origem: "ci" });
  await w.tick();
  assert.equal((await eventos(m.banco, a.numero)).filter((e) => e.tipo === "grant-held").length, 1, "stopped once");
});

comBanco("main green after a granted merge wakes the agent, so the next task can go", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa(), b = await m.tarefa();
  await m.handOver(a, b);
  await evento(m.banco, a.numero, "entrou", { por: "main" });
  const [entrou] = (await eventos(m.banco, a.numero)).filter((e) => e.tipo === "entrou");
  assert.match(await m.grants.mainHold(CHAT), new RegExp(`#${a.numero} entrou na main`));
  await w.tick();
  await evento(m.banco, a.numero, "main-watch-end", { entrou: entrou.id, motivo: "verde" });
  await w.tick();
  assert.deepEqual(m.turns.map((x) => x.eventos.map((e) => e.tipo)), [["entrou"], ["main-verde"]]);
  assert.equal(await m.grants.mainHold(CHAT), null);
});

comBanco("main's watch ending with no result (no tests, timed out, no repo) still wakes the agent, so the next task is not left waiting", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa(), b = await m.tarefa();
  await m.handOver(a, b);
  await evento(m.banco, a.numero, "entrou", { por: "main" });
  const [entrou] = (await eventos(m.banco, a.numero)).filter((e) => e.tipo === "entrou");
  await w.tick();
  await evento(m.banco, a.numero, "main-watch-end", { entrou: entrou.id, motivo: "sem-testes" });
  await w.tick();
  assert.deepEqual(m.turns.map((x) => x.eventos.map((e) => e.tipo)), [["entrou"], ["main-sem-resultado"]]);
  assert.match(m.turns.at(-1).texto, /não deram resultado/);
  assert.equal(await m.grants.mainHold(CHAT), null, "the next one may go");
});

comBanco("the third same failure holds the task at once, before the tick reads it; the tick then tells the agent once", async (t) => {
  const m = await montar(t), w = m.novo();
  const a = await m.tarefa();
  await m.handOver(a);
  for (let i = 0; i < 3; i++) await evento(m.banco, a.numero, "volta", { origem: "ci" });
  assert.equal(await m.grants.canAct(CHAT, a.numero, "pedir-mudanca"), null, "no tick yet, and the agent may no longer act on it");
  assert.equal((await eventos(m.banco, a.numero)).filter((e) => e.tipo === "grant-held").length, 1);
  await w.tick();
  await w.tick();
  const limites = m.turns.flatMap((x) => x.eventos).filter((e) => e.tipo === "limite");
  assert.deepEqual(limites, [{ numero: a.numero, tipo: "limite" }], "told once");
  assert.equal((await eventos(m.banco, a.numero)).filter((e) => e.tipo === "grant-held").length, 1, "held once");
});
