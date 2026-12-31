// Sending to main from the Developer chat (tarefa_mandar_na_main): the owner's whole message is the order, or they confirm on a button.
// The send itself is the task button's route; here mandarNaMain is fake and records what it got. Its own rule: ops/pipeline/pipeline-main.test.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import test from "node:test";
import { join } from "node:path";
import { criarCard, evento, eventos, mudar } from "../../ops/pipeline/cards.mjs";
import { commitDaPR } from "../../ops/pipeline/verification.mjs";
import { NOMES_DE_TAREFA, REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL, ehDeTarefa } from "../../ops/pipeline/tasks-tools.mjs";
import { S, comBanco, montar, nunca } from "../../ops/tests/pipeline-fixture.mjs";
import { criarRotasEsteira } from "./pipeline.mjs";
import { criarTarefasDoChat } from "./chat-tasks-api.mjs";

const PESSOA = "ana", CHAT = S(1);
const falha = (status, message) => Object.assign(new Error(message), { status });

function chat(t, banco) {
  const m = montar(t, banco, { chat: true, rodar: { grill: nunca, produto: nunca, dev: nunca }, ciclo: { alcancaRepo: async (slug) => ({ ok: true, slug, permissao: "WRITE", arquivado: false }) } });
  const rotas = criarRotasEsteira({ raiz: m.raiz, banco, esteira: m.esteira, claudeCode: {} });
  const historia = [], noTelegram = [], envios = [], como = new Map();
  // The task button's rule, fake: records the call and answers as the real one would.
  m.esteira.mandarNaMain = async ({ numero, commit }) => {
    envios.push([numero, commit]);
    const r = como.get(numero);
    if (r instanceof Error) throw r;
    if (commit !== commitDaPR(await eventos(banco, numero))) throw falha(409, "A PR mudou desde que você viu. Confira de novo.");
    return mudar(banco, numero, { estado: r === "conflito" ? "na-fila" : "feito" });
  };
  const tarefas = criarTarefasDoChat({ raiz: m.raiz, banco, rotas, historico: async () => historia, mandarNoTelegram: async (...a) => { noTelegram.push(a); return true; } });
  const disse = (texto, mais = {}) => {
    const falas = [].concat(texto), turno = tarefas.abrirTurno({ pessoa: PESSOA, agente: "dev", conversa: CHAT, falas: () => falas, repo: () => "acme/x", ...mais });
    return (numeros) => tarefas.pelaSessao(turno.token, "tarefa_mandar_na_main", { numeros: [].concat(numeros) });
  };
  // A task with its PR ready at `commit`, made before the owner writes.
  const pronta = async ({ commit = "c1", pessoa = PESSOA, agente = "dev", estado = "pr-pronta" } = {}) => {
    const c = await criarCard(banco, { agente, pessoa, repo: "acme/x", projeto: "x", titulo: "Arruma o login", pedido: "x", conversa: randomUUID(), origem: CHAT });
    await evento(banco, c.numero, "pr", { commit });
    return mudar(banco, c.numero, { estado, etapa: "pr", pr: `https://github.com/acme/x/pull/${c.numero}` });
  };
  const abertas = async () => (await rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: CHAT }), { dono: PESSOA })).confirmacoes;
  const clicar = (id) => rotas.escrever("/api/esteira/confirmacao", { id, sim: true, conversa: CHAT }, { dono: PESSOA });
  const fechar = async () => { for (const x of await abertas()) await rotas.escrever("/api/esteira/confirmacao", { id: x.id, sim: false, conversa: CHAT }, { dono: PESSOA }); };
  return { ...m, rotas, tarefas, disse, pronta, abertas, clicar, fechar, historia, noTelegram, envios, como };
}
const recusa = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

test("the tool is in the chat list, and the rule says only with the owner's release, never by terminal", () => {
  assert.ok(NOMES_DE_TAREFA.includes("tarefa_mandar_na_main"));
  assert.ok(ehDeTarefa("tarefa_mandar_na_main"));
  for (const regra of [REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL]) assert.match(regra, /tarefa_mandar_na_main/);
  assert.match(REGRA_DO_CHAT_COM_TERMINAL, /gh pr merge/);
});

comBanco("clear order: one task goes now, with the ready commit, and no button", async (t, banco) => {
  const m = chat(t, banco), c = await m.pronta();
  const r = await m.disse(`pode mandar a #${c.numero} na main`)(c.numero);
  assert.deepEqual(m.envios, [[c.numero, "c1"]]);
  assert.match(r.texto, new RegExp(`Entraram na main: #${c.numero}\\.`));
  assert.deepEqual(await m.abertas(), []);
  // In English too, and the same order called again in the message does not send again.
  const d = await m.pronta({ commit: "d1" }), usar = m.disse(`send #${d.numero} to main please`);
  await usar(d.numero);
  await assert.rejects(usar(d.numero), recusa(409));
  assert.deepEqual(m.envios.slice(1), [[d.numero, "d1"]]);
});

comBanco("clear order with several: one at a time, in the order said; stops at the first refusal or conflict", async (t, banco) => {
  const m = chat(t, banco), [a, b, c] = [await m.pronta({ commit: "a1" }), await m.pronta({ commit: "b1" }), await m.pronta({ commit: "c1" })];
  const fala = `manda a #${b.numero}, a #${a.numero} e a #${c.numero} na main`;
  await m.disse(fala)([b.numero, a.numero, c.numero]);
  assert.deepEqual(m.envios, [[b.numero, "b1"], [a.numero, "a1"], [c.numero, "c1"]]);
  const [x, y, z] = [await m.pronta({ commit: "x1" }), await m.pronta({ commit: "y1" }), await m.pronta({ commit: "z1" })];
  m.envios.length = 0; m.como.set(y.numero, falha(409, "Os testes ainda não passaram."));
  const r = await m.disse(`manda a #${x.numero}, a #${y.numero} e a #${z.numero} na main`)([x.numero, y.numero, z.numero]);
  assert.deepEqual(m.envios.map(([n]) => n), [x.numero, y.numero]);
  assert.match(r.texto, new RegExp(`Entraram na main: #${x.numero}\\.`));
  assert.match(r.texto, new RegExp(`#${y.numero} não entrou: Os testes ainda não passaram\\.`));
  assert.match(r.texto, new RegExp(`Não tentei: #${z.numero}\\.`));
  const [p, q] = [await m.pronta(), await m.pronta()];
  m.envios.length = 0; m.como.set(p.numero, "conflito");
  const s = await m.disse(`manda a #${p.numero} e a #${q.numero} na main`)([p.numero, q.numero]);
  assert.deepEqual(m.envios.map(([n]) => n), [p.numero]);
  assert.match(s.texto, new RegExp(`#${p.numero} não entrou: deu conflito com a main`));
  assert.doesNotMatch(s.texto, /Entraram/);
});

comBanco("not the whole order, or anything in doubt: nothing goes now, the button shows", async (t, banco) => {
  const m = chat(t, banco), a = await m.pronta(), b = await m.pronta();
  const casos = [
    [`pode mandar a #${a.numero} na main e me avisa`, a, {}, "palavra a mais"],
    ["faça você isso", a, {}, "sem número"],
    [[`manda a #${a.numero} na main`, "e o rodapé?"], a, {}, "segunda fala"],
    [`manda a #${a.numero} na main`, a, { anexos: 1 }, "anexo"],
    [`manda a #${a.numero} na main`, a, { refeito: true }, "turno refeito"],
    [`manda a #${a.numero} na main`, a, { desde: Date.now() - 60_000 }, "a tarefa mudou depois do que ele viu"],
    [`manda a #${a.numero} na main`, a, { sobre: b.numero }, "ligada a outra tarefa"],
    [`manda a #${a.numero} na main`, [b, a], {}, "não são as ditas"],
    [`manda a #${a.numero} e a #${b.numero} na main`, [b, a], {}, "outra ordem"],
  ];
  for (const [fala, alvo, mais, porque] of casos) {
    assert.match((await m.disse(fala, mais)([].concat(alvo).map((c) => c.numero))).texto, /Ainda não fiz/, porque);
    assert.equal((await m.abertas())[0]?.tipo, "mandar-main", porque);
    await m.fechar();
  }
  // Another question open on screen.
  m.historia.push({ papel: "assistant", texto: '```opcoes\n{"pergunta":"Rodo os testes?","opcoes":["Sim","Não"]}\n```' });
  await m.disse(`manda a #${a.numero} na main`)(a.numero);
  m.historia.length = 0; await m.fechar();
  // The PR got a new commit after the owner saw it.
  const usar = m.disse(`manda a #${a.numero} na main`);
  await new Promise((r) => setTimeout(r, 5));
  await evento(banco, a.numero, "pr", { commit: "c2" });
  await usar(a.numero);
  assert.deepEqual(m.envios, []);
});

comBanco("button: one task, in both languages; the tap sends the stored commit, once", async (t, banco) => {
  const m = chat(t, banco), c = await m.pronta();
  await m.disse("faça você isso")(c.numero);
  const [x] = await m.abertas();
  assert.deepEqual([x.tipo, x.numero, x.pergunta, x.sim], ["mandar-main", c.numero, `Mandar na main a tarefa #${c.numero}?`, "Mandar na main"]);
  assert.match((await m.clicar(x.id)).texto, new RegExp(`Entraram na main: #${c.numero}\\.`));
  assert.deepEqual(m.envios, [[c.numero, "c1"]]);
  await assert.rejects(m.clicar(x.id), recusa(409, /não vale mais/));
  mkdirSync(join(m.raiz, "config", "perfis"), { recursive: true });
  writeFileSync(join(m.raiz, "config", "perfis", `${PESSOA}.json`), JSON.stringify({ idioma: "en" }));
  const d = await m.pronta(), e = await m.pronta();
  await m.disse("go ahead")(d.numero);
  const [y] = await m.abertas();
  assert.deepEqual([y.pergunta, y.sim], [`Send task #${d.numero} to main?`, "Send to main"]);
  await m.fechar();
  await m.disse("go ahead")([d.numero, e.numero]);
  assert.equal((await m.abertas())[0].pergunta, `Send tasks #${d.numero}, #${e.numero} to main, in this order?`);
});

comBanco("button with several: one card, in order; stops at the first refusal and keeps only what is left; falls if a task changes", async (t, banco) => {
  const m = chat(t, banco), [a, b, c] = [await m.pronta({ commit: "a1" }), await m.pronta({ commit: "b1" }), await m.pronta({ commit: "c1" })];
  await m.disse("pode mandar essas")([a.numero, b.numero, c.numero]);
  const [x, ...resto] = await m.abertas();
  assert.deepEqual([resto.length, x.pergunta], [0, `Mandar na main as tarefas #${a.numero}, #${b.numero}, #${c.numero}, nesta ordem?`]);
  assert.deepEqual(x.itens.map((y) => [y.numero, typeof y.titulo]), [a, b, c].map((y) => [y.numero, "string"]));
  m.como.set(b.numero, falha(409, "Os testes ainda não passaram."));
  await assert.rejects(m.clicar(x.id), recusa(409, new RegExp(`Entraram na main: #${a.numero}\\..*#${b.numero} não entrou: Os testes ainda não passaram`)));
  assert.deepEqual(m.envios.map(([n]) => n), [a.numero, b.numero]);
  const [y] = await m.abertas();
  assert.deepEqual([y.id, y.pergunta], [x.id, `Mandar na main as tarefas #${b.numero}, #${c.numero}, nesta ordem?`]);
  m.como.delete(b.numero);
  await m.clicar(y.id);
  assert.deepEqual(m.envios.map(([n]) => n), [a.numero, b.numero, b.numero, c.numero], "a que já entrou não vai de novo");
  // Proposed, then the second one's PR changed: nothing goes.
  const [p, q] = [await m.pronta(), await m.pronta()];
  m.envios.length = 0;
  await m.disse("pode mandar")([p.numero, q.numero]);
  const [z] = await m.abertas();
  await evento(banco, q.numero, "pr", { commit: "q2" });
  await assert.rejects(m.clicar(z.id), recusa(409, /mudou depois/));
  assert.deepEqual(m.envios, []);
});

comBanco("refused before the route: another's, another agent's, nonexistent or without ready PR; routine and read only refused", async (t, banco) => {
  const m = chat(t, banco), alheia = await m.pronta({ pessoa: "bia" }), doOutro = await m.pronta({ agente: "outro" }), andando = await m.pronta({ estado: "fazendo" });
  for (const c of [alheia, doOutro, { numero: 99999 }]) await assert.rejects(m.disse(`manda a #${c.numero} na main`)(c.numero), recusa(404, /não encontrada/));
  await assert.rejects(m.disse(`manda a #${andando.numero} na main`)(andando.numero), recusa(409, /PR pronta/));
  const c = await m.pronta();
  for (const numeros of [[], [c.numero, c.numero]]) await assert.rejects(m.disse("manda")(numeros), recusa(400));
  await assert.rejects(m.disse(`manda a #${c.numero} na main`, { rotina: { id: "r1", pedido: `manda a #${c.numero} na main` } })(c.numero), recusa(403, /Numa rotina/));
  await assert.rejects(m.tarefas.peloGateway({ chave: "agent:ana--dev:explicit:abc", pessoa: PESSOA }, "tarefa_mandar_na_main", { numeros: [c.numero] }), recusa(403));
  assert.deepEqual(m.envios, []);
  // The check of the route refuses: the sentence reaches the model, without saying it went in.
  m.como.set(c.numero, falha(403, "Este repo não aceita mandar direto na main."));
  const r = await m.disse(`manda a #${c.numero} na main`)(c.numero);
  assert.match(r.texto, /não aceita mandar direto na main/);
  assert.doesNotMatch(r.texto, /Entraram/);
});

comBanco("Telegram: the clear order sends now; the vague one goes with the two buttons", async (t, banco) => {
  const m = chat(t, banco), a = await m.pronta(), b = await m.pronta(), direto = "agent:ana--dev:telegram:direct:111";
  const falou = (texto) => m.tarefas.falou({ entrada: "ana--dev", pessoa: PESSOA, agente: "dev", texto });
  const pelo = (numeros) => m.tarefas.peloGateway({ chave: direto, pessoa: PESSOA }, "tarefa_mandar_na_main", { numeros });
  falou(`manda a #${a.numero} na main`);
  await pelo([a.numero]);
  assert.deepEqual(m.envios.map(([n]) => n), [a.numero]);
  falou("manda essa também");
  assert.match((await pelo([b.numero])).texto, /Já mandei a ele/);
  const [, , partes, codigo, botoes] = m.noTelegram[0];
  assert.deepEqual([partes[0].split("\n")[0], botoes.map((x) => x.dado)], [`Mandar na main a tarefa #${b.numero}?`, [`rvc:${codigo}:sim`, `rvc:${codigo}:nao`]]);
  assert.match(await m.tarefas.doTelegram({ pessoa: PESSOA, agente: "dev", texto: `callback_data: ${botoes[0].dado}` }), /Entraram na main/);
  assert.deepEqual(m.envios.map(([n]) => n), [a.numero, b.numero]);
});
