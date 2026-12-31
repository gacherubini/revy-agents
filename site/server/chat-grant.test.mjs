// The owner hands named tasks to the Developer chat agent until they end (ops/pipeline/grant.mjs): only their own message of this
// turn names the tasks, a vague request becomes a button, a team member cannot, and Stop or "para" ends it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { criarCard, evento, eventos, lerCard, mudar } from "../../ops/pipeline/cards.mjs";
import { pastaDeTrabalho } from "../../ops/pipeline/folder.mjs";
import { opcaoDeCriar } from "../../ops/pipeline/new-repo.mjs";
import { PARADO_PELO_DONO, RELEVANTE_ABERTO } from "../../ops/pipeline/pipeline.mjs";
import { commitDaPR } from "../../ops/pipeline/verification.mjs";
import { GRANT_ACTIONS, numbersIn, saysStop } from "../../ops/pipeline/grant.mjs";
import { NOMES_DE_TAREFA, REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL } from "../../ops/pipeline/tasks-tools.mjs";
import { S, comBanco, montar, nunca } from "../../ops/tests/pipeline-fixture.mjs";
import test from "node:test";
import { criarRotasEsteira } from "./pipeline.mjs";
import { PAREI_NO_ACHADO, UMA_POR_VEZ, criarTarefasDoChat } from "./chat-tasks-api.mjs";

const DONO = "ana", EQUIPE = "bia", CHAT = S(1), OUTRO = S(2);

function chat(t, banco) {
  const m = montar(t, banco, { chat: true, rodar: { grill: nunca, produto: nunca, dev: nunca } });
  writeFileSync(join(m.raiz, "config", "pessoas.json"), JSON.stringify({ [DONO]: { dono: true }, [EQUIPE]: {} }));
  const rotas = criarRotasEsteira({ raiz: m.raiz, banco, esteira: m.esteira, claudeCode: {} });
  const tarefas = criarTarefasDoChat({ raiz: m.raiz, banco, rotas, historico: async () => [] });
  // The task button's send to main, fake: records the call and answers as the real one would (its rule: ops/pipeline/pipeline-main.test.mjs).
  const envios = [], como = new Map();
  m.esteira.mandarNaMain = async ({ numero, commit }) => {
    envios.push([numero, commit]);
    const r = como.get(numero);
    if (r instanceof Error) throw r;
    if (commit !== commitDaPR(await eventos(banco, numero))) throw Object.assign(new Error("A PR mudou desde que você viu. Confira de novo."), { status: 409 });
    return mudar(banco, numero, { estado: r === "conflito" ? "na-fila" : "feito", ...(r === "conflito" && { etapa: "dev" }) });
  };
  // Any tool, in a turn of `pessoa` whose message is `fala`.
  const usar = (fala, nome, args, { pessoa = DONO } = {}) => {
    const turno = tarefas.abrirTurno({ pessoa, agente: "dev", conversa: CHAT, falas: () => [].concat(fala), repo: () => "acme/x" });
    return tarefas.pelaSessao(turno.token, `tarefa_${nome}`, args);
  };
  // The owner (or `pessoa`) wrote `fala` in `conversa`, and the model calls tarefa_cuidar with `numeros`.
  const disse = (fala, numeros, { pessoa = DONO, conversa = CHAT } = {}) => {
    const turno = tarefas.abrirTurno({ pessoa, agente: "dev", conversa, falas: () => [].concat(fala), repo: () => "acme/x" });
    return tarefas.pelaSessao(turno.token, "tarefa_cuidar", { numeros });
  };
  const tarefa = async ({ pessoa = DONO, origem = CHAT, estado = "fazendo" } = {}) => {
    const c = await criarCard(banco, { agente: "dev", pessoa, repo: "acme/x", projeto: "x", titulo: "Arruma o login", pedido: "x", conversa: randomUUID(), origem });
    return mudar(banco, c.numero, { estado, etapa: "dev", despacho: randomUUID(), tipo: "feature", tamanho: "medio", tela: false });
  };
  const grants = async () => (await banco.consultar("select * from chat_grants order by created")).rows;
  const ver = async (conversa = CHAT, pessoa = DONO) => (await rotas.ler("/api/esteira/chat/cuidando", new URLSearchParams({ conversa }), { dono: pessoa })).cuidando ?? null;
  const abertas = async () => (await rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: CHAT }), { dono: DONO })).confirmacoes;
  const clicar = (id) => rotas.escrever("/api/esteira/confirmacao", { id, sim: true, conversa: CHAT }, { dono: DONO });
  // Ready to act on: a plan to approve (with its text, so it has a version), an open question, work going on, a PR ready.
  const comPlano = async () => {
    const c = await tarefa();
    mkdirSync(pastaDeTrabalho(m.raiz, c.numero), { recursive: true });
    writeFileSync(join(pastaDeTrabalho(m.raiz, c.numero), "spec.md"), "# Spec\n\nArrumar o login.\n");
    return mudar(banco, c.numero, { estado: "spec-para-aprovar", etapa: "aprovacao" });
  };
  const comDuvida = async (opcoes = ["Sim", "Não"], id = "q1") => {
    const c = await tarefa();
    await evento(banco, c.numero, "pergunta", { id, perguntas: [{ question: "Pode usar o tema escuro?", options: opcoes.map((label) => ({ label })) }] });
    return c;
  };
  const pronta = async (commit = "c1") => {
    const c = await tarefa();
    await evento(banco, c.numero, "pr", { commit });
    return mudar(banco, c.numero, { estado: "pr-pronta", etapa: "pr", pr: `https://github.com/acme/x/pull/${c.numero}` });
  };
  const versao = async (c) => (await rotas.ler("/api/esteira/card", new URLSearchParams({ numero: String(c.numero) }), { dono: DONO })).plano.versao;
  const decididos = async (c) => (await eventos(banco, c.numero)).filter((e) => e.tipo === "decided").map((e) => e.dados);
  return { ...m, rotas, tarefas, disse, usar, tarefa, comPlano, comDuvida, pronta, versao, decididos, envios, como, grants, ver, abertas, clicar };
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

comBanco("the screen reads it: the chat's read carries the grant, the popup says since when, and both lose it on Stop", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), fora = await m.tarefa();
  const conversa = async (pessoa = DONO) => (await m.rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: CHAT }), { dono: pessoa })).cuidando ?? null;
  const popup = async (c) => (await m.rotas.ler("/api/esteira/card", new URLSearchParams({ numero: String(c.numero) }), { dono: DONO })).cuidada;
  assert.equal(await conversa(), null);
  assert.equal(await popup(a), null);
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  const [g] = await m.grants(), lida = await conversa();
  assert.deepEqual(lida.tarefas, [{ numero: a.numero, titulo: "Arruma o login", estado: "fazendo" }]);
  assert.equal(lida.id, g.id); assert.deepEqual(lida.retidas, {}); assert.ok(Date.parse(lida.concedidaEm));
  assert.equal(await conversa(EQUIPE), null, "only its owner sees it");
  assert.deepEqual(await popup(a), { desde: lida.concedidaEm });
  assert.equal(await popup(fora), null);
  await m.rotas.escrever("/api/esteira/chat/cuidando/parar", { conversa: CHAT }, { dono: DONO });
  assert.equal(await conversa(), null);
  assert.equal(await popup(a), null);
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
  // The screen draws a row per task and says what the yes allows.
  assert.deepEqual([cartao.itens, cartao.pode], [[a, b].map((x) => ({ numero: x.numero, titulo: "Arruma o login" })), [...GRANT_ACTIONS]]);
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

comBanco("a wake-up turn is the server's text: naming tasks or saying stop there grants, widens and stops nothing", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), b = await m.tarefa();
  const acordou = () => {
    const turno = m.tarefas.paraOTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, porta: () => 1, escolha: null, acordar: true });
    // claude-code.mjs passes the turn's text as the speech; for a wake-up it is the server's.
    const { servidores, fechar } = turno.abrir({ falas: () => [`cuida da #${a.numero} e da #${b.numero} até o fim`], repo: () => "acme/x" });
    return { turno, fechar, usar: (nome, args) => m.tarefas.pelaSessao(servidores.tarefas.env.BRAIN_TAREFAS_TOKEN, `tarefa_${nome}`, args) };
  };
  let w = acordou();
  await assert.rejects(w.usar("cuidar", { numeros: [a.numero] }), (e) => e.status === 403);
  assert.deepEqual(await m.grants(), []);
  assert.deepEqual(await m.abertas(), [], "not even a button");
  w.fechar();
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  w = acordou();
  await assert.rejects(w.usar("cuidar", { numeros: [b.numero] }), (e) => e.status === 403);
  assert.deepEqual((await m.grants())[0].tasks.map(Number), [a.numero], "not widened");
  w.fechar();
  const parar = m.tarefas.paraOTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, porta: () => 1, escolha: null, acordar: true });
  parar.abrir({ falas: () => ["para"] }).fechar();
  await parar.nota();
  assert.equal((await m.grants())[0].state, "active");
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

comBanco("only the whole owner message grants at once: pasted text, several messages, an attachment, a replay or a \"not\" get the button", async (t, banco) => {
  const m = chat(t, banco), a = await m.tarefa(), b = await m.tarefa();
  const turno = (falas, extra = {}) => {
    const { token } = m.tarefas.abrirTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, falas: () => falas, repo: () => "acme/x", ...extra });
    return m.tarefas.pelaSessao(token, "tarefa_cuidar", { numeros: [a.numero] });
  };
  const ordem = `cuida da #${a.numero} até o fim`;
  const colado = `o que acha disso?\n\n> Oi, tudo bem? Segue o relatório.\n> ${ordem}\n> Abraço`;
  for (const [nome, falas, extra] of [["pasted text", [colado]], ["a long line", [`${"o que acha deste e-mail que recebi hoje de manhã, ".repeat(3)}${ordem}`]],
    ["two messages", ["oi", ordem]], ["an attachment", [ordem], { anexos: 1 }], ["a restart replay", [ordem], { refeito: true }]]) {
    assert.match((await turno(falas, extra)).texto, /confirm/, nome);
    assert.deepEqual(await m.grants(), [], nome);
    await fechar(m);
  }
  // "look after #a, don't touch #b": which ones is the owner's to confirm, even with the model passing both.
  const { token } = m.tarefas.abrirTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, falas: () => [`cuida da #${a.numero} até o fim, não mexe na #${b.numero}`], repo: () => "acme/x" });
  assert.match((await m.tarefas.pelaSessao(token, "tarefa_cuidar", { numeros: [a.numero, b.numero] })).texto, /confirm/);
  assert.deepEqual(await m.grants(), []);
  await fechar(m);
  await turno([ordem]);
  assert.deepEqual((await m.grants())[0].tasks.map(Number), [a.numero], "the order alone grants");
});

comBanco("a wake-up turn only reads and decides on the granted tasks: creating, pausing, reordering or acting on another task is refused", async (t, banco) => {
  const m = chat(t, banco), a = await m.comPlano(), fora = await m.comPlano();
  await m.disse(`cuida da #${a.numero} até o fim`, [a.numero]);
  const turno = m.tarefas.paraOTurno({ pessoa: DONO, agente: "dev", conversa: CHAT, porta: () => 1, escolha: null, acordar: true });
  const { servidores, fechar: sair } = turno.abrir({ repo: () => "acme/x" });
  t.after(sair);
  const usar = (nome, args) => m.tarefas.pelaSessao(servidores.tarefas.env.BRAIN_TAREFAS_TOKEN, `tarefa_${nome}`, args);
  for (const [nome, args] of [["criar", { titulo: "Nova", pedido: "x" }], ["pausar", { numero: a.numero }], ["ordenar", { numero: a.numero, lugar: "primeira" }],
    ["cancelar", { numero: a.numero }], ["aprovar_plano", { numero: fora.numero, motivo: MOTIVO, versao: await m.versao(fora) }]]) {
    await assert.rejects(usar(nome, args), (e) => e.status === 403, nome);
  }
  assert.equal((await lerCard(banco, fora.numero)).estado, "spec-para-aprovar");
  assert.deepEqual(await m.abertas(), [], "nothing put on the owner");
  assert.ok(await usar("ver", { numero: a.numero }));
  assert.match((await usar("aprovar_plano", { numero: a.numero, motivo: MOTIVO, versao: await m.versao(a) })).texto, /Aprovei o plano/);
});

comBanco("Stop with a send to main under way waits for it and says how it ended", async (t, banco) => {
  const m = chat(t, banco), pr = await m.pronta("p1");
  await m.disse(`cuida da #${pr.numero} até o fim`, [pr.numero]);
  const real = m.esteira.mandarNaMain;
  let soltar, chegou;
  const chegando = new Promise((ok) => { chegou = ok; });
  m.esteira.mandarNaMain = async (x) => { chegou(); await new Promise((ok) => { soltar = ok; }); return real(x); };
  const enviando = m.usar("[Painel]", "mandar_na_main", { numeros: [pr.numero], motivo: MOTIVO });
  await chegando;
  const parando = m.rotas.escrever("/api/esteira/chat/cuidando/parar", { conversa: CHAT }, { dono: DONO });
  let parou = false;
  parando.then(() => { parou = true; });
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(parou, false, "stop waits for the send");
  assert.equal((await m.grants())[0].state, "stopped", "but the grant ends at once");
  soltar();
  const r = await parando;
  assert.equal(r.parou, true);
  assert.match(r.envio, new RegExp(`Entraram na main: #${pr.numero}`));
  assert.match((await enviando).texto, /Entraram na main/);
});

const MOTIVO = "O plano cumpre o pedido do dono: só o login.";
const fechar = async (m) => { for (const x of await m.abertas()) await m.rotas.escrever("/api/esteira/confirmacao", { id: x.id, sim: false, conversa: CHAT }, { dono: DONO }); };

comBanco("without a grant: approve, answer, change and send to main wait for the owner, as today, even with a reason", async (t, banco) => {
  const m = chat(t, banco), [plano, duvida, obra, pr] = [await m.comPlano(), await m.comDuvida(), await m.tarefa(), await m.pronta()];
  const fala = "segue com as tarefas";
  const v = await m.versao(plano);
  for (const [nome, args] of [["aprovar_plano", { numero: plano.numero, motivo: MOTIVO, versao: v }], ["responder", { numero: duvida.numero, respostas: ["Sim"], motivo: MOTIVO }],
    ["pedir_mudanca", { numero: obra.numero, texto: "Use o tema escuro", motivo: MOTIVO }], ["mandar_na_main", { numeros: [pr.numero], motivo: MOTIVO }]]) {
    const r = await m.usar(fala, nome, args);
    assert.match(r.texto, /Ainda não fiz/, nome);
  }
  assert.equal((await lerCard(banco, plano.numero)).estado, "spec-para-aprovar");
  assert.ok(!(await eventos(banco, duvida.numero)).some((e) => e.tipo === "resposta"));
  assert.ok(!(await eventos(banco, obra.numero)).some((e) => e.tipo === "mensagem"));
  assert.deepEqual(m.envios, []);
  for (const c of [plano, duvida, obra, pr]) assert.deepEqual(await m.decididos(c), []);
});

comBanco("inside the grant: the agent approves, answers, adjusts and sends its tasks itself, with the reason on the log; other tasks wait for the owner", async (t, banco) => {
  const m = chat(t, banco), [plano, duvida, obra, pr] = [await m.comPlano(), await m.comDuvida(), await m.tarefa(), await m.pronta()];
  const [planoFora, prFora] = [await m.comPlano(), await m.pronta("f1")];
  await m.disse(`cuida da #${plano.numero}, #${duvida.numero}, #${obra.numero} e #${pr.numero} até o fim`, [plano.numero, duvida.numero, obra.numero, pr.numero]);
  const acordou = "[Painel: a tarefa mudou]";
  // No reason: refused, and nothing happens.
  await assert.rejects(m.usar(acordou, "aprovar_plano", { numero: plano.numero, versao: await m.versao(plano) }), (e) => e.status === 400 && /motivo/.test(e.message));
  await assert.rejects(m.usar(acordou, "mandar_na_main", { numeros: [pr.numero] }), (e) => e.status === 400);
  // A plan without the version the agent read, or with an old one: refused by the same rule as the owner's.
  await assert.rejects(m.usar(acordou, "aprovar_plano", { numero: plano.numero, motivo: MOTIVO }), (e) => e.status === 400);
  await assert.rejects(m.usar(acordou, "aprovar_plano", { numero: plano.numero, motivo: MOTIVO, versao: "0".repeat(32) }), (e) => e.status === 409);
  assert.equal((await lerCard(banco, plano.numero)).estado, "spec-para-aprovar");
  assert.deepEqual(m.envios, []);

  const r = await m.usar(acordou, "aprovar_plano", { numero: plano.numero, motivo: MOTIVO, versao: await m.versao(plano) });
  assert.match(r.texto, /Aprovei o plano/); assert.match(r.texto, new RegExp(MOTIVO));
  assert.notEqual((await lerCard(banco, plano.numero)).estado, "spec-para-aprovar");
  await m.usar(acordou, "responder", { numero: duvida.numero, respostas: ["Sim"], motivo: "O dono pediu tema escuro." });
  assert.ok((await eventos(banco, duvida.numero)).some((e) => e.tipo === "resposta"));
  await m.usar(acordou, "pedir_mudanca", { numero: obra.numero, texto: "Faltou o teste do login", motivo: "O teste ficou vermelho." });
  assert.ok((await eventos(banco, obra.numero)).some((e) => e.tipo === "mensagem"));
  await m.usar(acordou, "mandar_na_main", { numeros: [pr.numero], motivo: "Testes verdes e sem achados." });
  assert.deepEqual(m.envios, [[pr.numero, "c1"]]);
  const [g] = await m.grants();
  for (const [c, acao] of [[plano, "aprovar-plano"], [duvida, "responder"], [obra, "pedir-mudanca"], [pr, "mandar-na-main"]]) {
    const [d] = await m.decididos(c);
    assert.deepEqual([d.por, d.grant, d.acao, typeof d.motivo], ["agente", g.id, acao, "string"], acao);
  }
  // Outside the grant: the owner's button, as before; and a list with one task outside goes to the owner whole.
  await fechar(m);
  assert.match((await m.usar(acordou, "aprovar_plano", { numero: planoFora.numero, motivo: MOTIVO, versao: await m.versao(planoFora) })).texto, /Ainda não fiz/);
  assert.equal((await lerCard(banco, planoFora.numero)).estado, "spec-para-aprovar");
  const outra = await m.pronta("o1");
  await m.disse(`cuida da #${outra.numero} até o fim`, [outra.numero]);
  assert.match((await m.usar(acordou, "mandar_na_main", { numeros: [outra.numero, prFora.numero], motivo: MOTIVO })).texto, /Ainda não fiz/);
  assert.deepEqual(m.envios, [[pr.numero, "c1"]]);
});

comBanco("the agent's send to main is the button's: same refusals, and a conflict goes back to the team, with no owner card", async (t, banco) => {
  const m = chat(t, banco), [a, b, c] = [await m.pronta("a1"), await m.pronta("b1"), await m.pronta("c1")];
  const feita = await m.tarefa();
  await m.disse(`cuida da #${a.numero}, #${b.numero}, #${c.numero} e #${feita.numero} até o fim`, [a.numero, b.numero, c.numero, feita.numero]);
  m.como.set(a.numero, Object.assign(new Error("Os testes ainda não passaram."), { status: 409 }));
  const r = await m.usar("[Painel]", "mandar_na_main", { numeros: [a.numero], motivo: MOTIVO });
  assert.match(r.texto, /Os testes ainda não passaram/);
  assert.equal((await lerCard(banco, a.numero)).estado, "pr-pronta");
  m.como.set(b.numero, "conflito");
  assert.match((await m.usar("[Painel]", "mandar_na_main", { numeros: [b.numero], motivo: MOTIVO })).texto, /conflito com a main e voltou para a equipe/);
  assert.deepEqual([(await lerCard(banco, b.numero)).estado, (await lerCard(banco, b.numero)).etapa], ["na-fila", "dev"]);
  // The PR got a new commit: the route refuses it the same.
  await evento(banco, c.numero, "pr", { commit: "c2" });
  m.como.set(c.numero, Object.assign(new Error("A PR mudou desde que você viu. Confira de novo."), { status: 409 }));
  assert.match((await m.usar("[Painel]", "mandar_na_main", { numeros: [c.numero], motivo: MOTIVO })).texto, /A PR mudou/);
  // Not ready: refused before the route, as for the owner.
  await assert.rejects(m.usar("[Painel]", "mandar_na_main", { numeros: [feita.numero], motivo: MOTIVO }), (e) => e.status === 409);
  assert.deepEqual(await m.abertas(), [], "nothing went to the owner");
});

comBanco("still the owner's inside the grant: creating a repo, undoing, and changing what the owner paused", async (t, banco) => {
  const m = chat(t, banco), repo = await m.tarefa(), parada = await m.tarefa();
  await evento(banco, repo.numero, "pergunta", { id: "repo-1", perguntas: [{ question: "Qual repo?", options: [{ label: opcaoDeCriar("acme/novo") }, { label: "Usar acme/x" }] }] });
  await mudar(banco, parada.numero, { estado: "travou", motivo: PARADO_PELO_DONO });
  await m.disse(`cuida da #${repo.numero} e #${parada.numero} até o fim`, [repo.numero, parada.numero]);
  const r = await m.usar("[Painel]", "responder", { numero: repo.numero, respostas: [opcaoDeCriar("acme/novo")], motivo: MOTIVO }).catch((e) => ({ texto: e.message }));
  assert.doesNotMatch(r.texto, /Decidi pelo dono/);
  assert.match((await m.usar("[Painel]", "pedir_mudanca", { numero: parada.numero, texto: "Continue", motivo: MOTIVO })).texto, /Ainda não fiz/);
  for (const c of [repo, parada]) assert.deepEqual(await m.decididos(c), []);
});

comBanco("inside the grant one task goes to main at a time: the next waits for main green, and main red holds them all", async (t, banco) => {
  const m = chat(t, banco), [a, b, c] = [await m.pronta("a1"), await m.pronta("b1"), await m.pronta("c1")];
  await m.disse(`cuida da #${a.numero}, #${b.numero} e #${c.numero} até o fim`, [a.numero, b.numero, c.numero]);
  const enviar = (x) => m.usar("[Painel]", "mandar_na_main", { numeros: [x.numero], motivo: MOTIVO });
  // Two in one call: refused, nothing sent.
  await assert.rejects(m.usar("[Painel]", "mandar_na_main", { numeros: [a.numero, b.numero], motivo: MOTIVO }), (e) => e.status === 409 && e.message === UMA_POR_VEZ);
  assert.deepEqual(m.envios, []);
  await enviar(a);
  // The pipeline writes this after a send by the Developer; the main watch follows it.
  await evento(banco, a.numero, "entrou", { commit: "a1", repo: "acme/x", por: "main" });
  const [entrouA] = (await eventos(banco, a.numero)).filter((e) => e.tipo === "entrou");
  await assert.rejects(enviar(b), recusa(new RegExp(`#${a.numero} entrou na main`)));
  assert.deepEqual(m.envios, [[a.numero, "a1"]]);
  await evento(banco, a.numero, "main-watch-end", { entrou: entrouA.id, motivo: "verde" });
  await enviar(b);
  assert.deepEqual(m.envios.map(([n]) => n), [a.numero, b.numero]);
  await evento(banco, b.numero, "entrou", { commit: "b1", repo: "acme/x", por: "main" });
  const [entrouB] = (await eventos(banco, b.numero)).filter((e) => e.tipo === "entrou");
  await evento(banco, b.numero, "main-quebrou", { entrou: entrouB.id, checks: [] });
  await assert.rejects(enviar(c), recusa(/main ficou vermelha.*Desfazer ou corrigir é do dono/));
  assert.equal(m.envios.length, 2);
  assert.deepEqual(await m.abertas(), [], "the hold is not put on the owner");
});

comBanco("a blocking finding the team did not resolve: send refused as for the button, and the agent stops deciding on that task", async (t, banco) => {
  const m = chat(t, banco), pr = await m.pronta("p1");
  await m.disse(`cuida da #${pr.numero} até o fim`, [pr.numero]);
  m.como.set(pr.numero, Object.assign(new Error(RELEVANTE_ABERTO), { status: 409 }));
  const r = await m.usar("[Painel]", "mandar_na_main", { numeros: [pr.numero], motivo: MOTIVO });
  assert.match(r.texto, new RegExp(RELEVANTE_ABERTO));
  assert.ok(r.texto.includes(PAREI_NO_ACHADO.replace("{0}", pr.numero)));
  assert.ok((await eventos(banco, pr.numero)).some((e) => e.tipo === "grant-held" && e.dados.motivo === "achado"));
  // From now on the owner's button, as without a grant.
  m.como.delete(pr.numero);
  assert.match((await m.usar("[Painel]", "mandar_na_main", { numeros: [pr.numero], motivo: MOTIVO })).texto, /Ainda não fiz/);
  assert.equal(m.envios.length, 1);
});

test("the chat rule, inside a grant: owner-only decisions stay with the owner, checks after a merge, and the four-part summary", () => {
  for (const regra of [REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL]) {
    assert.match(regra, /muda o pedido, custa dinheiro, apaga dados ou precisa de chave ou senha continua do dono: não responda/);
    assert.match(regra, /uma por vez na main/);
    assert.match(regra, /"Conferi"[^\n]*"Para você conferir \(não testei\)"[^\n]*Nunca diga que testou/);
    assert.match(regra, /o que entrou, o que foi testado, o que decidi por você[^\n]*e o que faltou/);
  }
});

comBanco("the agent reads back what it decided for the owner, for the final summary", async (t, banco) => {
  const m = chat(t, banco), obra = await m.tarefa();
  await m.disse(`cuida da #${obra.numero} até o fim`, [obra.numero]);
  await m.usar("[Painel]", "pedir_mudanca", { numero: obra.numero, texto: "Faltou o teste do login", motivo: "O teste ficou vermelho." });
  const v = JSON.parse((await m.usar("[Painel]", "ver", { numero: obra.numero })).texto);
  assert.deepEqual(v.decisoes.map((d) => [d.acao, d.motivo]), [["pedir-mudanca", "O teste ficou vermelho."]]);
});
