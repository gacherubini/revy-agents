// Developer chat tools, with real pipeline, routes and database (only claude, git and check fake).
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cardsDaOrigem, criarCard, evento, eventos, mudar, proximoNaFila } from "../../ops/pipeline/cards.mjs";
import { pastaDeTrabalho } from "../../ops/pipeline/folder.mjs";
import { PARADO_PELO_DONO } from "../../ops/pipeline/pipeline.mjs";
import { REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL, TOOLS_DE_TAREFA } from "../../ops/pipeline/tasks-tools.mjs";
import { freeTasks } from "../../ops/pipeline/task-waits.mjs";
import { S, SPEC, ate, comBanco, fala, montar, nunca } from "../../ops/tests/pipeline-fixture.mjs";
import { criarRotasEsteira } from "./pipeline.mjs";
import { criarTarefasDoChat } from "./chat-tasks-api.mjs";

const PESSOA = "ana", CHAT = S(1);
function chat(t, banco, { ciclo = {}, rodar = {}, ...extra } = {}) {
  const criados = [];
  const m = montar(t, banco, { chat: true, rodar: { grill: nunca, produto: nunca, dev: nunca, ...rodar }, ciclo: {
    alcancaRepo: async (slug) => ({ ok: true, slug, permissao: "WRITE", arquivado: false }), contaDoGitHub: async () => "acme", criarRepo: async (o) => { criados.push(o); return { ok: true, slug: `${o.conta}/${o.nome}` }; }, ...ciclo }, ...extra });
  mkdirSync(join(m.raiz, "Projects", "x"), { recursive: true });
  writeFileSync(join(m.raiz, "Projects", "x", "INSTRUCOES.md"), "# x\n\nRepo: acme/x\nChecagem: `npm test`\nPreparo: ``\n");
  const rotas = criarRotasEsteira({ raiz: m.raiz, banco, esteira: m.esteira, claudeCode: {} });
  const historia = [];
  const noTelegram = [];
  // The test database may be in a container with its clock some ms ahead: what the owner writes now is after what is already saved. A test about the order says `desde`.
  const tarefas = criarTarefasDoChat({ raiz: m.raiz, banco, rotas, agora: () => Date.now() + 1000, historico: async () => historia, mandarNoTelegram: async (...a) => { noTelegram.push(a); return true; } });
  // An owner message: `chamar` uses tool as model would in that turn.
  const disse = (texto, { conversa = CHAT, repo = () => "acme/x", ...mais } = {}) => {
    const falas = [].concat(texto), turno = tarefas.abrirTurno({ pessoa: PESSOA, agente: "dev", conversa, falas: () => falas, repo, ...mais });
    return Object.assign((nome, args = {}) => tarefas.pelaSessao(turno.token, `tarefa_${nome}`, args), { falas, fechar: turno.fechar });
  };
  const comPlano = async ({ titulo = "Arruma o login", origem = CHAT, pessoa = PESSOA } = {}) => {
    const c = await criarCard(banco, { agente: "dev", pessoa, repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa: randomUUID(), origem });
    writeFileSync(join(pastaDeTrabalho(m.raiz, c.numero), "spec.md"), SPEC);
    return mudar(banco, c.numero, { estado: "spec-para-aprovar", etapa: "aprovacao", despacho: randomUUID(), tipo: "feature", tamanho: "medio", tela: false });
  };
  // What screen shows to confirm, and owner click by its route.
  const abertas = async (conversa = CHAT) => (await rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa }), { dono: PESSOA })).confirmacoes;
  const clicar = (id, sim = true, dono = PESSOA, conversa = CHAT) => rotas.escrever("/api/esteira/confirmacao", { id, sim, conversa }, { dono });
  // What popup does showing plan, and version it showed.
  const verPlano = async (c) => { const { versao } = (await rotas.ler("/api/esteira/card", new URLSearchParams({ numero: String(c.numero) }), { dono: PESSOA })).plano; await rotas.escrever("/api/esteira/plano-visto", { numero: c.numero, versao }, { dono: PESSOA }); return versao; };
  return { ...m, rotas, tarefas, disse, comPlano, historia, criados, noTelegram, abertas, clicar, verPlano };
}
const recusa = (status, re) => (e) => { assert.equal(e.status, status, e.message); if (re) assert.match(e.message, re); return true; };

comBanco("create: three requests in one message become three tasks, with owner message and conversation repo", async (t, banco) => {
  const m = chat(t, banco), usar = m.disse("arruma o login, troca a cor do botão e sobe a versão do node");
  for (const pedido of ["Arrumar o login", "Trocar a cor do botão\nO azul do site", "Subir a versão do Node"]) assert.match((await usar("criar", { pedido })).texto, /^Criei a tarefa #\d+/);
  const cs = await cardsDaOrigem(banco, CHAT, { pessoa: PESSOA });
  assert.deepEqual(cs.map((c) => [c.titulo, c.repo, c.agente]), [["Arrumar o login", "acme/x", "dev"], ["Trocar a cor do botão", "acme/x", "dev"], ["Subir a versão do Node", "acme/x", "dev"]]);
  assert.match(cs[1].pedido, /^Trocar a cor do botão\n\n\[.*do chat.*\]\nO azul do site\n\n\[A mensagem do dono.*\]\n> arruma o login, troca a cor/);
  assert.deepEqual(cs.map((c) => c.exigePlano), [true, true, true]);
  assert.equal(JSON.parse((await usar("listar")).texto).tarefas.length, 3);
});

comBanco("create: same request not born twice in turn, nor parallel, nor in turn redone after restart", async (t, banco) => {
  const m = chat(t, banco), desde = Date.now() - 1000, a = { pedido: "Arrumar o login do site" };
  const usar = m.disse("arruma o login", { desde });
  await Promise.all([usar("criar", a), usar("criar", a)]);
  const refeito = m.disse("arruma o login", { desde, refeito: true });
  assert.match((await refeito("criar", { pedido: "Arrumar o login do site agora" })).texto, /já existe/);
  assert.equal((await cardsDaOrigem(banco, CHAT)).length, 1);
  await refeito("criar", { pedido: "Arrumar o login do site no celular" });
  assert.equal((await cardsDaOrigem(banco, CHAT)).length, 2, "a de antes já respondeu por um pedido: o segundo parecido é outro");
  await m.disse("arruma o login")("criar", a);
  assert.equal((await cardsDaOrigem(banco, CHAT)).length, 3, "o dono pediu de novo: é outra");
});

comBanco("create: repo owner did not say does not count, nor quick mode; five direct, rest in one confirmation", async (t, banco) => {
  const m = chat(t, banco);
  await m.disse("arruma o login")("criar", { pedido: "Arrumar o login", repo: "outra/coisa", modo: "rapida" });
  await m.disse("arruma o rodapé no acme/loja, modo rápido")("criar", { pedido: "Arrumar o rodapé", repo: "acme/loja", modo: "cuidadosa" });
  assert.deepEqual((await cardsDaOrigem(banco, CHAT)).map((x) => [x.repo, x.nivel]), [["acme/x", null], ["acme/loja", "cuidadosa"]]);
  const muitas = m.disse("faz a lista toda");
  for (let i = 1; i <= 7; i++) await muitas("criar", { pedido: `Item ${i}\nDetalhe ${i}` });
  assert.match((await muitas("criar", { pedido: "Item 7\nDetalhe 7" })).texto, /já está na lista/);
  assert.equal((await cardsDaOrigem(banco, CHAT)).length, 7);
  const [c, ...resto] = await m.abertas();
  assert.deepEqual([resto.length, c.tipo, c.pergunta, c.tarefas.map((x) => [x.titulo, x.repo])], [0, "criar", "Criar mais 2 tarefas?", [["Item 6", "acme/x"], ["Item 7", "acme/x"]]]);
  assert.match(c.tarefas[0].pedido, /Detalhe 6[\s\S]*> faz a lista toda/);
  await m.clicar(c.id);
  assert.deepEqual((await cardsDaOrigem(banco, CHAT)).slice(7).map((x) => [x.titulo, x.exigePlano, x.pedido === c.tarefas[x.titulo === "Item 6" ? 0 : 1].pedido]), [["Item 6", true, true], ["Item 7", true, true]]);
  // After restart ceiling is same request's.
  const refeito = m.disse("faz a lista toda", { refeito: true, desde: Date.now() - 60_000 });
  await refeito("criar", { pedido: "Outra coisa bem diferente" });
  assert.equal((await cardsDaOrigem(banco, CHAT)).length, 9);
});

comBanco("confirmation: screen shows written, only owner click fulfills, once", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano(), usar = m.disse("o que diz o LEIAME?");
  assert.match((await usar("aprovar_plano", { numero: c.numero })).texto, /Ainda não fiz/);
  assert.equal((await m.ler(c)).estado, "spec-para-aprovar");
  const [x, ...resto] = await m.abertas();
  assert.equal(resto.length, 0);
  assert.deepEqual([x.tipo, x.numero, x.titulo, x.pergunta, x.sim, x.nao, x.texto, x.respostas, x.tarefas], ["aprovar", c.numero, "Arruma o login", `Aprovar o plano da tarefa #${c.numero}?`, "Ver o plano", "Agora não", null, [], []]);
  // Asking again, in another turn, is same card. Written "yes" confirms nothing.
  await m.disse("sim")("aprovar_plano", { numero: c.numero });
  assert.deepEqual((await m.abertas()).map((y) => y.id), [x.id]);
  assert.equal((await m.ler(c)).estado, "spec-para-aprovar");
  await assert.rejects(m.clicar(x.id, true, "bia"), recusa(409, /não vale mais/));
  for (const [id, sim] of [["x", true], [x.id, "sim"], [x.id]]) await assert.rejects(m.rotas.escrever("/api/esteira/confirmacao", { id, sim }, { dono: PESSOA }), recusa(400));
  // Plan one only leads to it: popup approves.
  await assert.rejects(m.clicar(x.id), recusa(409, /Abra o plano/)); assert.equal((await m.ler(c)).estado, "spec-para-aprovar"); await m.clicar(x.id, false);
  await m.disse("e aí?")("cancelar", { numero: c.numero });
  const [y] = await m.abertas(), r = await Promise.allSettled([m.clicar(y.id), m.clicar(y.id)]);
  assert.deepEqual(r.map((z) => z.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((await m.ler(c)).estado, "cancelado");
  assert.deepEqual(await m.abertas(), []);
  await assert.rejects(m.clicar(y.id), recusa(409, /não vale mais/));
});

comBanco("confirmation: falls if plan, question or task changes, with time, and Agora não", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano(), pede = async () => { await m.disse("e aí?")("aprovar_plano", { numero: c.numero }); return (await m.abertas())[0]; };
  const b = await pede();
  await m.disse("e aí?")("cancelar", { numero: c.numero });
  const a = (await m.abertas()).find((x) => x.tipo === "cancelar");
  writeFileSync(join(pastaDeTrabalho(m.raiz, c.numero), "spec.md"), `${SPEC}\nMais uma coisa.\n`);
  assert.deepEqual((await m.abertas()).map((x) => x.id), [b.id], "o plano na tela já é outro: só a de aprovar fica, e quem confere a versão é a rota");
  await assert.rejects(m.clicar(a.id), recusa(409, /mudou depois/));
  await mudar(banco, c.numero, { despacho: randomUUID() });
  await assert.rejects(m.clicar(b.id), recusa(409, /mudou depois/));
  const d = await pede();
  assert.deepEqual([(await m.clicar(d.id, false)).sim, (await m.abertas()).length, (await m.ler(c)).estado], [false, 0, "spec-para-aprovar"]);
  const e = await pede();
  await banco.consultar("update esteira_confirmacoes set criada = now() - interval '25 hours' where id = $1", [e.id]);
  assert.deepEqual(await m.abertas(), []);
  await assert.rejects(m.clicar(e.id), recusa(409, /não vale mais/));
  // Doubt swapped: answer to previous does not count for new.
  const g = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo: "G", pedido: "G", conversa: randomUUID(), origem: CHAT });
  const duvida = (id) => evento(banco, g.numero, "pergunta", { id, perguntas: [{ question: "Apago a tabela?", options: [{ label: "Sim, apague" }, { label: "Não" }] }] });
  await mudar(banco, g.numero, { estado: "grill", etapa: "grill" }); await duvida("q1");
  await m.disse("não apaga")("responder", { numero: g.numero, respostas: ["2"] });
  const [h] = await m.abertas();
  assert.deepEqual([h.tipo, h.respostas], ["responder", [{ pergunta: "Apago a tabela?", resposta: "Não" }]]);
  await duvida("q2");
  await assert.rejects(m.clicar(h.id), recusa(409, /mudou depois/));
  assert.equal((await m.tipos(g, "resposta")).length, 0);
});

comBanco("confirmation: failure returns card; other text swaps card for new; written text counts", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano(), usar = m.disse("no plano, usa azul");
  await usar("pedir_mudanca", { numero: c.numero, texto: "Usar azul" });
  const [a] = await m.abertas();
  await usar("pedir_mudanca", { numero: c.numero, texto: "Usar azul escuro" }).catch(() => {});
  await m.disse("azul escuro")("pedir_mudanca", { numero: c.numero, texto: "Usar azul escuro" });
  const [b, ...resto] = await m.abertas();
  assert.deepEqual([resto.length, b.texto, b.id === a.id], [0, "Usar azul escuro", false]);
  await assert.rejects(m.clicar(a.id), recusa(409));
  const original = m.esteira.pedirMudanca;
  m.esteira.pedirMudanca = async () => { throw Object.assign(new Error("ocupado"), { status: 409 }); };
  await assert.rejects(m.clicar(b.id), recusa(409, /ocupado/));
  m.esteira.pedirMudanca = original;
  assert.deepEqual((await m.abertas()).map((x) => x.id), [b.id]);
  await m.clicar(b.id);
  assert.deepEqual([(await m.ler(c)).estado, (await m.ler(c)).etapa], ["grill", "produto"]);
  assert.deepEqual((await eventos(banco, c.numero)).filter((e) => e.tipo === "mensagem").map((e) => e.dados.texto), ["Usar azul escuro"]);
  await assert.rejects(m.disse("sim")("pedir_mudanca", { numero: c.numero, texto: "sim" }), recusa(400));
  // Sentences are server's: English for who uses English.
  mkdirSync(join(m.raiz, "config", "perfis"), { recursive: true });
  writeFileSync(join(m.raiz, "config", "perfis", `${PESSOA}.json`), JSON.stringify({ idioma: "en" }));
  await m.disse("e aí?")("cancelar", { numero: c.numero });
  const [en] = await m.abertas();
  assert.deepEqual([en.pergunta, en.sim, en.nao], [`Cancel task #${c.numero}?`, "Cancel the task", "Not now"]);
  assert.equal((await m.clicar(en.id)).texto, `Canceled task #${c.numero}.`);
});

comBanco("shortcut: whole message is short order, single target, nothing else on screen", async (t, banco) => {
  const m = chat(t, banco), a = await m.comPlano(), b = await m.comPlano({ titulo: "Troca o botão" });
  await m.verPlano(a); await m.verPlano(b);
  const tenta = async (fala, c, mais) => { await m.disse(fala, mais)("aprovar_plano", { numero: c.numero }); const l = await m.abertas(); for (const x of l) await m.clicar(x.id, false); return l.length === 0; };
  assert.equal(await tenta("aprova o plano", a), false, "sem o número: de que ele fala?");
  assert.equal(await tenta(`aprova a #${a.numero}`, b), false, "é da outra");
  assert.equal(await tenta(`aprova a #${a.numero}`, a, { anexos: 1 }), false, "veio com anexo");
  assert.equal(await tenta([`aprova a #${a.numero}`, "e o rodapé?"], a), false, "falou outra coisa no meio");
  assert.equal(await tenta(`aprova a #${a.numero}`, a, { refeito: true }), false, "turno refeito");
  assert.equal(await tenta(`aprova a #${a.numero}`, a, { desde: Date.now() - 60_000 }), false, "o plano mudou depois");
  m.historia.push({ papel: "assistant", texto: '```opcoes\n{"pergunta":"Rodo os testes?","opcoes":["Sim","Não"]}\n```' });
  assert.equal(await tenta(`aprova a #${a.numero}`, a), false, "há outra pergunta na tela");
  m.historia.push({ papel: "user", texto: "não" }, { papel: "assistant", texto: "Certo." });
  await m.disse("e aí?")("cancelar", { numero: b.numero });
  await m.disse(`aprova a #${a.numero}`)("aprovar_plano", { numero: a.numero });
  assert.equal((await m.ler(a)).estado, "spec-para-aprovar", "outro cartão aberto");
  for (const x of await m.abertas()) await m.clicar(x.id, false);
  // Message that waited previous turn to end was written before new plan.
  const longo = m.disse("como está?", { desde: Date.now() - 5000 }); await mudar(banco, a.numero, { tamanho: "grande" }); longo.fechar(); await m.verPlano(a);
  assert.equal(await tenta(`aprova a #${a.numero}`, a), false, "escrita durante o turno anterior");
  const outra = m.disse(`aprova a #${a.numero}`, { conversa: S(7) });
  assert.match((await outra("aprovar_plano", { numero: a.numero })).texto, /aprovado/);
  assert.equal((await m.ler(a)).etapa, "dev");
  // One order, one action. Approved Dev starts outside and puts card in "doing" again: only after it state returns.
  await ate(async () => (await eventos(banco, a.numero)).some((e) => e.tipo === "etapa"));
  await mudar(banco, a.numero, { estado: "spec-para-aprovar" }); await m.verPlano(a);
  await outra("aprovar_plano", { numero: a.numero });
  assert.equal((await m.ler(a)).estado, "spec-para-aprovar");
});

comBanco("cancel: 'cancela a #N' cancels; rest waits click", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano(), d = await m.comPlano({ titulo: "Outra" });
  await m.disse("cancela")("cancelar", { numero: c.numero });
  assert.equal((await m.ler(c)).estado, "spec-para-aprovar");
  const [x] = await m.abertas();
  assert.equal(x.sim, "Cancelar a tarefa");
  await m.clicar(x.id);
  assert.equal((await m.ler(c)).estado, "cancelado");
  await m.disse(`cancela a #${d.numero}`)("cancelar", { numero: d.numero });
  assert.equal((await m.ler(d)).estado, "cancelado");
});

comBanco("create: a repo only the model wrote becomes the question, with it first; the repo its text cites is not picked", async (t, banco) => {
  const m = chat(t, banco), sem = { repo: () => null };
  for (const repo of ["acme/x", "acme/minha-loja"]) await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo, projeto: "x", titulo: "Antiga", pedido: "Antiga", conversa: randomUUID() });
  const pergunta = async (c) => (await eventos(banco, c.numero)).find((e) => e.tipo === "pergunta")?.dados.perguntas[0].options.map((o) => o.label);
  const criada = async () => (await cardsDaOrigem(banco, CHAT)).at(-1);

  const usar = m.disse("cria todas", sem);
  assert.match((await usar("criar", { pedido: "Login por link\nA outra metade fica no acme/x", repo: "acme/minha-loja" })).texto, /em qual repo.*acme\/minha-loja/);
  let c = await criada();
  assert.deepEqual([c.repo, (await pergunta(c))[0]], [null, "acme/minha-loja"]);

  // Without the repo in the call, the one the model cites is still not the owner's choice.
  await usar("criar", { pedido: "Trocar o rodapé\nIgual ao que fizemos no acme/x" });
  c = await criada();
  assert.equal(c.repo, null);
  assert.ok((await pergunta(c)).includes("acme/x"));

  // The list that waits for the owner keeps the suggestion until the task exists.
  for (let i = 3; i <= 5; i++) await usar("criar", { pedido: `Item ${i}` });
  await usar("criar", { pedido: "Regras de uso\nVieram do acme/x", repo: "acme/minha-loja" });
  await m.clicar((await m.abertas()).find((x) => x.tipo === "criar").id);
  c = await criada();
  assert.deepEqual([c.titulo, c.repo, (await pergunta(c))[0]], ["Regras de uso", null, "acme/minha-loja"]);
});

comBanco("create: the repo the owner named counts, also written with spaces, and the answer says where the task is", async (t, banco) => {
  const m = chat(t, banco), sem = { repo: () => null };
  assert.match((await m.disse("arruma o rodapé na minha loja", sem)("criar", { pedido: "Arrumar o rodapé\nIgual ao acme/x", repo: "acme/minha-loja" })).texto, /no repo acme\/minha-loja/);
  await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo: "Antiga", pedido: "Antiga", conversa: randomUUID() });
  await m.disse("troca a cor no acme/x", sem)("criar", { pedido: "Trocar a cor" });
  assert.deepEqual((await cardsDaOrigem(banco, CHAT)).map((c) => c.repo), ["acme/minha-loja", "acme/x"]);
  // The conversation repo still wins over one only the model wrote, and the model hears it.
  assert.match((await m.disse("arruma o login")("criar", { pedido: "Arrumar o login", repo: "outra/coisa" })).texto, /no repo acme\/x.*outra\/coisa/);
});

comBanco("question: answer waits owner, repo one shows name to be created", async (t, banco) => {
  const m = chat(t, banco), usar = m.disse("faz um projeto novo chamado notas", { repo: () => null });
  assert.match((await usar("criar", { pedido: "Projeto novo chamado notas" })).texto, /em qual repo/);
  const [c] = await cardsDaOrigem(banco, CHAT);
  await usar("responder", { numero: c.numero, respostas: ["Criar o repo privado acme/notas"] });
  assert.deepEqual(m.criados, []);
  const [x] = await m.abertas();
  assert.deepEqual([x.tipo, x.pergunta, x.respostas[0].resposta], ["criar-repo", `Criar o repo privado acme/notas para a tarefa #${c.numero}?`, "Criar o repo privado acme/notas"]);
  await m.clicar(x.id);
  assert.deepEqual(m.criados, [{ nome: "notas", conta: "acme" }]);
});

comBanco("question with invisible character: owner reads and confirms clean text, answer reaches right question", async (t, banco) => {
  const m = chat(t, banco), pergunta = "Qual cor?\u200b" + String.fromCodePoint(0xE0041), azul = "Azul\u200b (recomendado)";
  const c = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo: "G", pedido: "G", conversa: randomUUID(), origem: CHAT });
  await evento(banco, c.numero, "pergunta", { id: "q1", perguntas: [{ question: pergunta, options: [{ label: azul }, { label: "Verde" }] }, { question: "Qual lugar?" }] });
  await m.disse("azul, no topo")("responder", { numero: c.numero, respostas: ["azul", "no topo"] });
  const [x] = await m.abertas();
  assert.deepEqual(x.respostas, [{ pergunta: "Qual cor?", resposta: "Azul (recomendado)" }, { pergunta: "Qual lugar?", resposta: "no topo" }]);
  await m.clicar(x.id);
  assert.deepEqual((await eventos(banco, c.numero)).find((e) => e.tipo === "resposta").dados.respostas, { [pergunta]: azul, "Qual lugar?": "no topo" });
});

comBanco("create: without requester mark, task not born", async (t, banco) => {
  // Routine ceiling and redone turn count by this mark.
  let falha = true;
  const comFalha = new Proxy(banco, { get: (alvo, k) => (k === "consultar" ? async (sql, valores) => { if (falha && /insert into esteira_eventos/.test(sql) && /origem/.test(sql + JSON.stringify(valores))) throw new Error("caiu"); return alvo.consultar(sql, valores); } : typeof alvo[k] === "function" ? alvo[k].bind(alvo) : alvo[k]) });
  const m = chat(t, comFalha);
  await assert.rejects(m.disse("arruma o rodapé")("criar", { pedido: "Arrumar o rodapé" }));
  assert.deepEqual(await cardsDaOrigem(banco, CHAT), []);
  falha = false;
  await m.disse("arruma o rodapé")("criar", { pedido: "Arrumar o rodapé" });
  const [c] = await cardsDaOrigem(banco, CHAT);
  assert.equal((await eventos(banco, c.numero)).find((e) => e.tipo === "origem").dados.pedido, "Arrumar o rodapé");
});

comBanco("other person, agent or nonexistent: same answer; off turn token invalid", async (t, banco) => {
  const m = chat(t, banco), alheia = await m.comPlano({ pessoa: "bia", origem: null }), usar = m.disse(`aprova a #${alheia.numero} e cancela a #${alheia.numero}`);
  const doOutro = await criarCard(banco, { agente: "outro", pessoa: PESSOA, repo: "acme/x", titulo: "x", pedido: "x", conversa: randomUUID() });
  for (const numero of [alheia.numero, doOutro.numero, 99999, "1", null]) for (const nome of ["ver", "aprovar_plano", "cancelar", "pausar", "retomar", "responder", "pedir_mudanca"]) await assert.rejects(usar(nome, { numero }), recusa(404, /não encontrada/));
  await assert.rejects(usar("ordenar", { numero: alheia.numero, lugar: "primeira" }), recusa(404));
  usar.fechar();
  await assert.rejects(usar("listar"), recusa(403));
  await assert.rejects(m.tarefas.pelaSessao("", "tarefa_listar", {}), recusa(403));
});

comBanco("view and list in English: status, stage and progress come in owner language", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano(), usar = m.disse("how is it going?"), arq = join(m.raiz, "config", "cliente.json");
  writeFileSync(arq, JSON.stringify({ ...JSON.parse(readFileSync(arq, "utf8")), idioma: "en" }));
  const v = JSON.parse((await usar("ver", { numero: c.numero })).texto), [l] = JSON.parse((await usar("listar")).texto).tarefas;
  assert.deepEqual([v.situacao, v.ha, v.etapa_atual], ["waiting for the owner to approve the plan", "less than 1 min", "plan approval (owner)"]);
  for (const x of [v.andamento.frase, l.andamento.frase]) assert.match(x, /^Plan ready/);
});

comBanco("view, pause, resume and order pass screen functions; owner-stopped only they release", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano(), usar = m.disse("pausa e retoma");
  const v = JSON.parse((await usar("ver", { numero: c.numero })).texto);
  assert.deepEqual([v.estado, v.plano.startsWith("# Spec"), v.duvida], ["spec-para-aprovar", true, null]);
  // How long and why go ready to model; bar percentage does not, since not measured.
  assert.deepEqual([v.situacao, v.ha, v.etapa_atual, v.devolvida], ["esperando o dono aprovar o plano", "menos de 1 min", "aprovação do plano (dono)", null]);
  assert.doesNotMatch(JSON.stringify([v, JSON.parse((await usar("listar")).texto)]), /"pct"/);
  await mudar(banco, c.numero, { estado: "grill", etapa: "produto" });
  await usar("pausar", { numero: c.numero });
  assert.equal(JSON.parse((await usar("listar")).texto).tarefas[0].estado, "pausada");
  await assert.rejects(usar("pausar", { numero: c.numero }), recusa(409, /Já fiz isso/));
  assert.match((await usar("retomar", { numero: c.numero })).texto, /Ainda não fiz/);
  assert.equal((await m.ler(c)).motivo, PARADO_PELO_DONO);
  await m.clicar((await m.abertas())[0].id);
  assert.equal((await m.ler(c)).estado, "grill");
  await m.disse("e aí?")("pausar", { numero: c.numero });
  await m.disse(`retoma a #${c.numero}`)("retomar", { numero: c.numero });
  assert.equal((await m.ler(c)).estado, "grill", "a ordem curta dele solta");
  await m.disse("e aí?")("pausar", { numero: c.numero });
  // The one stuck alone may retry.
  const travada = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo: "T", pedido: "T", conversa: randomUUID(), origem: CHAT });
  await mudar(banco, travada.numero, { estado: "travou", etapa: "dev", motivo: "O servidor caiu." });
  assert.match((await usar("retomar", { numero: travada.numero })).texto, /^Retomei/);
  await mudar(banco, travada.numero, { estado: "cancelado" });
  // A card takes only slot; other two wait in queue.
  await m.card(); m.esteira.tique(); await ate(() => m.chamadas.some((x) => x.etapa === "dev"));
  const [y, z] = [await m.card(), await m.card()];
  await usar("ordenar", { numero: z.numero, lugar: "antes", antes_de: y.numero });
  assert.equal((await proximoNaFila(banco, new Date())).numero, z.numero);
});

comBanco("routine: queries and creates, with its request on card; rest no", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano();
  const sessao = m.tarefas.paraOTurno({ pessoa: PESSOA, agente: "dev", conversa: CHAT, porta: () => 1, desde: Date.now(), rotina: { id: "r1", pedido: "Abra uma tarefa por erro novo" } });
  const { servidores } = sessao.abrir({ falas: () => ["PREÂMBULO"], repo: () => "acme/x" }), token = servidores.tarefas.env.BRAIN_TAREFAS_TOKEN;
  assert.equal(servidores.tarefas.env.BRAIN_MCP_AGENTE, "dev");
  const usar = (nome, args = {}) => m.tarefas.pelaSessao(token, `tarefa_${nome}`, args);
  assert.equal(JSON.parse((await usar("listar")).texto).tarefas.length, 1);
  for (const nome of ["aprovar_plano", "cancelar", "pausar", "retomar", "pedir_mudanca", "responder", "ordenar", "lembrar"]) await assert.rejects(usar(nome, { numero: c.numero, texto: "x" }), recusa(403, /Numa rotina/));
  for (let i = 0; i < 5; i++) await usar("criar", { pedido: `Erro ${i}` });
  await assert.rejects(usar("criar", { pedido: "Erro 6" }), recusa(409, /o máximo/));
  const nova = (await cardsDaOrigem(banco, CHAT))[1];
  assert.match(nova.pedido, /O pedido da rotina[\s\S]*> Abra uma tarefa por erro novo/);
  assert.equal(nova.exigePlano, true);
});

comBanco("remember: only with switch on and owner click; each preference a card", async (t, banco) => {
  const m = chat(t, banco), arq = join(m.raiz, "config", "agentes.json"), memoria = join(m.raiz, "privado", PESSOA, "agentes", "dev");
  writeFileSync(join(m.raiz, "config", "pessoas.json"), JSON.stringify({ ana: { dono: true } }));
  await assert.rejects(m.disse("sem emoji")("lembrar", { texto: "Sem emoji" }), recusa(409, /desligada/));
  const d = JSON.parse(readFileSync(arq, "utf8")); d.agentes.dev.aprende = true; writeFileSync(arq, JSON.stringify(d));
  const usar = m.disse("sem emoji, e sempre com teste");
  await usar("lembrar", { texto: "Sem emoji" }); await usar("lembrar", { texto: "Sempre com teste" });
  await assert.rejects(usar("lembrar", { texto: "x".repeat(400) }), recusa(400));
  const l = await m.abertas();
  assert.deepEqual(l.map((x) => [x.tipo, x.texto, x.numero]), [["lembrar", "Sem emoji", null], ["lembrar", "Sempre com teste", null]]);
  assert.equal(existsSync(memoria) && readdirSync(memoria, { recursive: true }).some((n) => readFileSync(join(memoria, n)).includes("Sem emoji")), false);
  await m.clicar(l[0].id);
  assert.ok(readdirSync(memoria, { recursive: true }).some((n) => { try { return readFileSync(join(memoria, n), "utf8").includes("Sem emoji"); } catch { return false; } }));
});

comBanco("Telegram: owner speech opens writing via that conversation; routine, delegation and other person read only", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano({ origem: null });
  const direto = "agent:ana--dev:telegram:direct:111";
  const pelo = (chave, nome, args = {}, pessoa = PESSOA) => m.tarefas.peloGateway({ chave, pessoa }, `tarefa_${nome}`, args);
  assert.equal(JSON.parse((await pelo(direto, "listar")).texto).tarefas.length, 1);
  await assert.rejects(pelo(direto, "aprovar_plano", { numero: c.numero }), recusa(403, /Só o dono/));
  m.tarefas.falou({ entrada: "ana--dev", pessoa: PESSOA, agente: "dev", texto: "aprova o plano do login" });
  for (const chave of ["agent:ana--dev:explicit:abc", "agent:ana--dev:cron:1", "agent:ana--dev:main"]) await assert.rejects(pelo(chave, "aprovar_plano", { numero: c.numero }), recusa(403));
  await assert.rejects(pelo(direto, "listar", {}, "bia"), recusa(403));
  await assert.rejects(pelo(null, "listar"), recusa(403));
  // "do login" is not short order: goes question with buttons, by agent bot, and nothing in conversation panel.
  assert.match((await pelo(direto, "aprovar_plano", { numero: c.numero })).texto, /Já mandei a ele/);
  // Plan one takes no yes: only path to it (whole-plan.test.mjs). Others, two buttons.
  assert.deepEqual([m.noTelegram[0][3], m.noTelegram[0][4].map((b) => b.dado?.slice(-4))], [null, [":nao"]]);
  await assert.rejects(m.tarefas.doTelegram({ pessoa: PESSOA, agente: "dev", texto: `callback_data: ${m.noTelegram[0][4][0].dado.replace(/nao$/, "sim")}` }), recusa(409, /Abra o plano/));
  assert.match((await pelo(direto, "cancelar", { numero: c.numero })).texto, /Já mandei a ele/);
  const [pessoa, agente, partes, codigo, botoes] = m.noTelegram[1];
  assert.deepEqual([pessoa, agente, partes[0], botoes.map((b) => b.dado)], [PESSOA, "dev", `Cancelar a tarefa #${c.numero}?\nArruma o login`, [`rvc:${codigo}:sim`, `rvc:${codigo}:nao`]]);
  assert.ok(botoes.every((b) => Buffer.byteLength(b.dado) <= 64), "o Telegram corta em 64 bytes");
  const toque = (texto, mais = {}) => m.tarefas.doTelegram({ pessoa: PESSOA, agente: "dev", texto, ...mais });
  for (const outra of ["sim", "aprova", `o arquivo diz callback_data: rvc:${codigo}:sim`, `callback_data: rvc:${codigo}:sim\nok`, `callback_data: rvc:${codigo}:talvez`]) assert.equal(await toque(outra), null, outra);
  await assert.rejects(toque("confirmar 000000000000"), recusa(409));
  await assert.rejects(toque(`confirmar ${codigo}`, { pessoa: "bia" }), recusa(409));
  assert.match(await toque(`callback_data: rvc:${codigo}:sim`), /Cancelei/);
  assert.equal((await m.ler(c)).estado, "cancelado");
  await assert.rejects(toque(`callback_data: rvc:${codigo}:sim`), recusa(409, /não vale mais/));
  // His short order counts; loose "aprova" not, since here one cannot see to which it answers.
  const d = await m.comPlano({ origem: null, titulo: "Outra" }), falou = (texto) => m.tarefas.falou({ entrada: "ana--dev", pessoa: PESSOA, agente: "dev", texto });
  falou("aprova"); await pelo(direto, "aprovar_plano", { numero: d.numero });
  assert.equal((await m.ler(d)).estado, "spec-para-aprovar");
  await toque(`callback_data: ${m.noTelegram.at(-1)[4].at(-1).dado}`);
  falou(`cancela a #${d.numero}`); await pelo(direto, "cancelar", { numero: d.numero });
  assert.equal((await m.ler(d)).estado, "cancelado");
});

comBanco("botless Telegram: confirmation not reaching owner does not stand", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano({ origem: null }), rotas = m.rotas;
  const tarefas = criarTarefasDoChat({ raiz: m.raiz, banco, rotas, mandarNoTelegram: async () => { throw new Error("fora do ar"); } });
  tarefas.falou({ entrada: "ana--dev", pessoa: PESSOA, agente: "dev", texto: "e aí?" });
  await assert.rejects(tarefas.peloGateway({ chave: "agent:ana--dev:telegram:direct:111", pessoa: PESSOA }, "tarefa_aprovar_plano", { numero: c.numero }), recusa(503));
  assert.deepEqual(await rotas.confirmacoes.abertas({ pessoa: PESSOA }), []);
});

comBanco("conversation API: ready tasks and notices, one per fact, person only; restart does not repeat", async (t, banco) => {
  const m = chat(t, banco), c = await m.comPlano();
  await evento(banco, c.numero, "fato", { estado: "spec-para-aprovar", motivo: null, pr: null });
  await m.comPlano({ pessoa: "bia" });
  const ler = (dono = PESSOA) => m.rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: CHAT }), { dono });
  const { tarefas, avisos } = await ler();
  assert.deepEqual(tarefas.map((x) => [x.numero, x.papeis[0].nome, x.acao.tipo]), [[c.numero, "PM", "aprovar"]]);
  assert.deepEqual(avisos.map((a) => [a.tipo, a.numero, a.aberto]), [["criada", c.numero, false], ["plano", c.numero, true]]);
  await m.esteira.recuperar();
  assert.deepEqual((await ler()).avisos.map((a) => a.id), avisos.map((a) => a.id));
  const { agora, ...vazia } = await m.rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: S(9) }), { dono: PESSOA });
  assert.deepEqual(vazia, { tarefas: [], avisos: [], confirmacoes: [] }); assert.ok(Math.abs(Date.parse(agora) - Date.now()) < 60_000);
  await assert.rejects(m.rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: "x" }), { dono: PESSOA }), recusa(400));
});

// The update of an installation whose Developer never had the `chat` key: its cards were made in the older flow, each in its own conversation (no origin).
comBanco("cards from before the chat was the default: all listed, each in its own conversation, and the actions work", async (t, banco) => {
  const m = chat(t, banco), arq = join(m.raiz, "config", "agentes.json"), d = JSON.parse(readFileSync(arq, "utf8")); delete d.agentes.dev.esteira.chat; writeFileSync(arq, JSON.stringify(d));
  const velho = async (titulo, campos) => mudar(banco, (await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa: randomUUID() })).numero, campos);
  const plano = await m.comPlano({ origem: null }), feito = await velho("Pronto", { estado: "feito", etapa: "fim" }), duvida = await velho("Com dúvida", { estado: "grill", etapa: "grill" });
  const parado = await velho("Parado", { estado: "travou", etapa: "dev", motivo: "Os testes falharam." }), fila = await velho("Na fila", { estado: "na-fila", etapa: "dev" }), outro = await velho("Na fila também", { estado: "na-fila", etapa: "dev" });
  const todos = [plano, feito, duvida, parado, fila, outro];
  const { cards } = await m.rotas.ler("/api/esteira/cards", new URLSearchParams({ agente: "dev" }), { dono: PESSOA });
  assert.deepEqual(todos.map((c) => cards.some((x) => x.numero === c.numero)), todos.map(() => true));
  for (const c of todos) {
    assert.equal((await m.rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: c.conversa }), { dono: PESSOA })).deCard, true);
    assert.equal((await m.rotas.ler("/api/esteira/card", new URLSearchParams({ conversa: c.conversa }), { dono: PESSOA })).card.numero, c.numero);
  }
  const fazer = (rota, dados) => m.rotas.escrever(`/api/esteira/${rota}`, dados, { dono: PESSOA });
  await fazer("aprovar", { numero: plano.numero, versao: (await m.rotas.ler("/api/esteira/card", new URLSearchParams({ numero: String(plano.numero) }), { dono: PESSOA })).plano.versao });
  await fazer("retomar", { numero: parado.numero }); await fazer("na-frente", { numero: outro.numero }); await fazer("cancelar", { numero: fila.numero });
  assert.notEqual((await m.ler(plano)).estado, "spec-para-aprovar"); assert.notEqual((await m.ler(parado)).estado, "travou"); assert.equal((await m.ler(fila)).estado, "cancelado");
  // The tools of a new chat reach them by number. The list is of the tasks of its own conversation: these are on the board.
  const usar = m.disse(`como está a #${duvida.numero}?`);
  assert.equal(JSON.parse((await usar("ver", { numero: duvida.numero })).texto).titulo, "Com dúvida");
  assert.deepEqual(JSON.parse((await usar("listar")).texto).tarefas, []);
});

comBanco("with chat off tools do not exist, even with token in hand", async (t, banco) => {
  const m = chat(t, banco), usar = m.disse("arruma o login"), arq = join(m.raiz, "config", "agentes.json");
  const d = JSON.parse(readFileSync(arq, "utf8")); d.agentes.dev.esteira.chat = false; writeFileSync(arq, JSON.stringify(d));
  await assert.rejects(usar("listar"), recusa(404, /desligadas/));
  await assert.rejects(usar("criar", { pedido: "x" }), recusa(404));
  assert.equal(await m.rotas.escrever("/api/esteira/confirmacao", { id: randomUUID(), sim: true }, { dono: PESSOA }), undefined);
  assert.equal(await m.tarefas.doTelegram({ pessoa: PESSOA, agente: "dev", texto: "confirmar 000000000000" }), null);
  assert.equal((await eventos(banco, 1)).length, 0);
});

comBanco("asking change does not answer repo question, resume undoes nothing by owner", async (t, banco) => {
  const m = chat(t, banco), sem = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: null, projeto: null, titulo: "Site novo", pedido: "Site novo", conversa: randomUUID(), origem: CHAT });
  await mudar(banco, sem.numero, { estado: "grill", etapa: "grill" });
  await evento(banco, sem.numero, "pergunta", { id: `repo-${randomUUID()}`, perguntas: [{ question: "Em qual repo?", options: [{ label: "Criar o repo privado acme/site" }] }] });
  await assert.rejects(m.disse("muda o fundo do site")("pedir_mudanca", { numero: sem.numero, texto: "Criar o repo privado acme/site" }), recusa(409, /dúvida aberta/));
  assert.deepEqual([(await m.ler(sem)).repo, m.criados.length], [null, 0]);
  const c = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo: "Troca o botão", pedido: "Troca o botão", conversa: randomUUID(), origem: CHAT });
  await mudar(banco, c.numero, { estado: "travou", etapa: "qa", motivo: "O QA quer desfazer." });
  await evento(banco, c.numero, "pergunta", { id: `desfazer-${randomUUID()}`, perguntas: [{ question: "Manter ou desfazer?", options: [{ label: "Manter o que fiz" }, { label: "Desfazer" }] }] });
  await assert.rejects(m.disse("continua a do botão")("retomar", { numero: c.numero }), recusa(409, /dúvida aberta/));
  assert.equal((await m.ler(c)).estado, "travou");
});

comBanco("wait: a task waits for others without running, says so, and goes back to work by itself when they are on main", async (t, banco) => {
  const m = chat(t, banco), novo = async (titulo, campos) => { const c = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa: randomUUID(), origem: CHAT }); return mudar(banco, c.numero, { etapa: "dev", despacho: randomUUID(), ...campos }); };
  const a = await novo("A", { estado: "fazendo" }), b = await novo("B", { estado: "fazendo" }), c = await novo("C", { estado: "travou", motivo: "2 voltas sem mudar nada" });
  const usar = m.disse("a C espera a A e a B");
  assert.match((await usar("esperar", { numero: c.numero, esperar: [a.numero, b.numero] })).texto, new RegExp(`#${c.numero} espera #${a.numero}, #${b.numero}`));
  const frase = `Esperando as tarefas #${a.numero}, #${b.numero} entrarem na main.`;
  const naTela = async () => (await m.rotas.ler("/api/esteira/conversa", new URLSearchParams({ conversa: CHAT }), { dono: PESSOA })).tarefas.find((x) => x.numero === c.numero);
  let tela = await naTela();
  assert.deepEqual([tela.estado, tela.esperandoVoce, tela.acao, tela.progresso.frase, tela.retomarEm, tela.waitsFor], ["na-fila", false, null, frase, null, [a.numero, b.numero]], "nada é pedido ao dono");
  assert.equal(JSON.parse((await usar("ver", { numero: c.numero })).texto).situacao, `na fila: espera #${a.numero}, #${b.numero} entrar na main`);
  // It never starts while it waits, however late.
  assert.equal(await proximoNaFila(banco, new Date("2100-01-01")), null);
  await mudar(banco, a.numero, { estado: "feito" }); await freeTasks(banco);
  assert.equal((await m.ler(c)).motivo, frase, "falta uma");
  await mudar(banco, b.numero, { estado: "conferir" }); await freeTasks(banco);
  const solta = await m.ler(c);
  assert.deepEqual([solta.estado, solta.motivo, solta.retomarEm, solta.etapa], ["na-fila", null, null, "dev"]);
  assert.equal((await proximoNaFila(banco, new Date())).numero, c.numero);
  const recado = (await eventos(banco, c.numero)).filter((e) => e.tipo === "mensagem");
  assert.equal(recado.length, 1); assert.match(recado[0].dados.texto, /^\[Painel: .*já entrou na main/);
  await freeTasks(banco);
  assert.equal((await eventos(banco, c.numero)).filter((e) => e.tipo === "mensagem").length, 1, "solta uma vez só");
});

comBanco("wait: one of them cancelled asks the owner; running stops first; an empty list ends the wait", async (t, banco) => {
  const m = chat(t, banco), novo = async (titulo, campos) => { const c = await criarCard(banco, { agente: "dev", pessoa: PESSOA, repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa: randomUUID(), origem: CHAT }); return mudar(banco, c.numero, { etapa: "dev", despacho: randomUUID(), ...campos }); };
  const a = await novo("A", { estado: "travou", motivo: "x" }), c = await novo("C", { estado: "fazendo" });
  await m.disse("a C espera a A")("esperar", { numero: c.numero, esperar: [a.numero] });
  assert.equal((await m.ler(c)).motivo, `Esperando a tarefa #${a.numero} entrar na main.`);
  await m.disse("não espera mais")("esperar", { numero: c.numero, esperar: [] });
  assert.deepEqual([(await m.ler(c)).motivo, (await m.ler(c)).retomarEm], [null, null]);
  await m.disse("a C espera a A")("esperar", { numero: c.numero, esperar: [a.numero] });
  await mudar(banco, a.numero, { estado: "cancelado" }); await freeTasks(banco);
  const parada = await m.ler(c);
  assert.deepEqual([parada.estado, parada.motivo, parada.retomarEm], ["travou", `A tarefa #${a.numero}, que esta esperava, foi cancelada.`, null]);
  assert.equal((await eventos(banco, c.numero)).filter((e) => e.tipo === "fato").length, 1, "vira aviso ao dono");
});

comBanco("wait: refuses itself, a circle, what is not there, a ready PR, a plan to approve and what the owner paused", async (t, banco) => {
  const m = chat(t, banco), novo = async (titulo, campos, pessoa = PESSOA) => { const c = await criarCard(banco, { agente: "dev", pessoa, repo: "acme/x", projeto: "x", titulo, pedido: titulo, conversa: randomUUID(), origem: CHAT }); return mudar(banco, c.numero, { etapa: "dev", despacho: randomUUID(), ...campos }); };
  const parada = { estado: "travou", motivo: "x" }, a = await novo("A", parada), b = await novo("B", parada), pr = await novo("PR", { estado: "pr-pronta", pr: "https://github.com/acme/x/pull/1" });
  const dono = await novo("D", { estado: "travou", motivo: PARADO_PELO_DONO }), alheia = await novo("Z", parada, "bia"), feita = await novo("F", { estado: "feito" }), fora = await novo("X", { estado: "cancelado" }), plano = await m.comPlano();
  const pedir = (numero, esperar) => m.disse("espera")("esperar", { numero, esperar });
  await assert.rejects(pedir(a.numero, [a.numero]), recusa(400, /ela mesma/));
  await assert.rejects(pedir(a.numero, [alheia.numero]), recusa(404)); await assert.rejects(pedir(alheia.numero, [a.numero]), recusa(404));
  for (const esperar of [null, ["1"], [a.numero, a.numero]]) await assert.rejects(pedir(b.numero, esperar), recusa(400));
  await assert.rejects(pedir(a.numero, []), recusa(409, /não espera/)); await assert.rejects(pedir(a.numero, [fora.numero]), recusa(409, /cancelada/)); await assert.rejects(pedir(a.numero, [feita.numero]), recusa(409, /já/));
  await assert.rejects(pedir(pr.numero, [a.numero]), recusa(409, /PR/)); await assert.rejects(pedir(plano.numero, [a.numero]), recusa(409, /plano/)); await assert.rejects(pedir(dono.numero, [a.numero]), recusa(409, /pausou/));
  assert.equal((await m.ler(dono)).motivo, PARADO_PELO_DONO);
  await pedir(a.numero, [b.numero]);
  await assert.rejects(pedir(b.numero, [a.numero]), recusa(409, /uma pela outra/));
  assert.equal((await m.ler(b)).estado, "travou");
});

// Which repository a task goes to. `github`: the whole list of the account, or null when it did not answer; `denied`: the ones it refuses. In `create`, the owner says
// `said` and the agent indicates `repo`; it returns where the task is, or what its question offers.
const LOJA = "acme/minha-loja", PAINEL = "acme/painel";
function picking(t, banco, { github = [LOJA, PAINEL], denied = [], projects = {}, ...extra } = {}) {
  const seen = { github, denied }, m = chat(t, banco, { ...extra, ciclo: { allRepos: async () => seen.github, alcancaRepo: async (slug) => (seen.denied.includes(slug) ? { erro: "HTTP 404" } : { ok: true, slug, permissao: "WRITE", arquivado: false }) } });
  for (const [name, repo] of Object.entries(projects)) { mkdirSync(join(m.raiz, "Projects", name), { recursive: true }); writeFileSync(join(m.raiz, "Projects", name, "INSTRUCOES.md"), `# ${name}\n\nRepo: ${repo}\n`); }
  const task = (repo, { origem = null, pessoa = PESSOA, ...fields } = {}) => criarCard(banco, { agente: "dev", pessoa, repo, projeto: null, titulo: "Antiga", pedido: "Antiga", conversa: randomUUID(), origem }).then((c) => mudar(banco, c.numero, { titulo: "Antiga", ...fields }));
  const offers = async (c) => (await eventos(banco, c.numero)).findLast((e) => e.tipo === "pergunta")?.dados.perguntas[0].options.map((o) => o.label) ?? null;
  let n = 0;
  const create = async (said, repo, { own = null, pedido = `Pedido ${++n}`, before = [], conversa = S(5) } = {}) => {
    m.historia.splice(0, Infinity, ...before.map((x) => (typeof x === "string" ? { papel: "user", texto: x } : x)));
    const { texto } = await m.disse(said, { conversa, repo: () => own })("criar", { pedido, repo }), c = (await cardsDaOrigem(banco, conversa)).at(-1);
    return { c, texto, repo: c.repo, offers: c.repo ? null : await offers(c) };
  };
  const goes = async (to, ...a) => { const r = await create(...a); assert.deepEqual([r.repo, r.offers], [to, null], String(a[0])); return r; };
  const asks = async (first, ...a) => { const r = await create(...a); assert.deepEqual([r.repo, r.offers?.slice(0, first.length)], [null, first], String(a[0])); return r; };
  return Object.assign(m, { seen, task, create, goes, asks, offers });
}

comBanco("repo: one a task of this conversation already used counts without a word; not of a cancelled task, another conversation or another person", async (t, banco) => {
  const m = picking(t, banco);
  await m.task(LOJA, { origem: S(5) });
  await m.goes(LOJA, "arruma o rodapé também", LOJA);
  await m.task(LOJA, { origem: S(6), estado: "cancelado" }); await m.task(LOJA, { origem: S(7), pessoa: "bia" });
  for (const n of [6, 7, 8]) await m.asks([LOJA], "arruma o rodapé também", LOJA, { conversa: S(n) });
});

comBanco("repo: a piece of the name only one of the owner's repos has is enough, whether it comes from tasks, GitHub or projects", async (t, banco) => {
  for (const from of ["tasks", "github", "projects"]) {
    const m = picking(t, banco, { github: from === "github" ? [LOJA, PAINEL] : [PAINEL], projects: from === "projects" ? { loja: LOJA } : {} });
    if (from === "tasks") await m.task(LOJA);
    await m.goes(LOJA, "arruma o rodapé da loja", LOJA);
    await banco.consultar("truncate esteira_cards cascade");
  }
});

comBanco("repo: a piece several repos have asks, with the indicated one first, also when the other is far down the GitHub list", async (t, banco) => {
  const m = picking(t, banco, { github: ["acme/app-web", "acme/app-celular"] });
  await m.asks(["acme/app-celular", "acme/app-web"], "arruma o app", "acme/app-celular");
  await m.asks(["acme/app-celular", "acme/app-web"], "arruma o app", "acme/app-celular", { own: "acme/x" });
  m.seen.github = [LOJA, ...Array.from({ length: 130 }, (_, i) => `acme/r${i}`), "beta/loja-antiga"];
  await m.asks([LOJA, "beta/loja-antiga"], "arruma a loja", LOJA);
});

comBanco("repo: only whole words count, and never a linking word, a loose letter or a number", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, "acme/casa-de-cha", "acme/ui", "acme/b-2026", "acme/to-do", "acme/x"] });
  for (const [said, repo] of [["avisa o lojista", LOJA], ["arruma a minha página", LOJA], ["a cor de fundo", "acme/casa-de-cha"], ["arruma aquilo", "acme/ui"], ["plano b para 2026", "acme/b-2026"], ["o que falta to do?", "acme/to-do"],
    ["veja loja.example.com", LOJA], ["muda src/loja/topo.js", LOJA], ["abre https://gitlab.com/acme/loja", LOJA]]) await m.asks([repo], said, repo);
  await m.goes("acme/casa-de-cha", "arruma o CHÁ", "acme/casa-de-cha");
  await m.goes("acme/ui", "arruma a ui", "acme/ui");
});

comBanco("repo: a new project still asks and offers to create one, whatever the conversation used or a piece of a name says", async (t, banco) => {
  const m = picking(t, banco), pedido = "Projeto novo chamado notas"; await m.task(LOJA, { origem: S(5) });
  await m.asks(["Criar o repo privado acme/notas", LOJA], "faz um projeto novo chamado notas", LOJA, { pedido, own: PAINEL });
  await m.asks(["Criar o repo privado acme/notas", LOJA], "faz um projeto novo chamado notas, parecido com a loja", LOJA, { pedido, conversa: S(6) });
  await m.asks(["Criar o repo privado acme/notas", LOJA, PAINEL], "faz um projeto novo chamado notas, como o acme/painel", LOJA, { pedido, conversa: S(7) });
});

comBanco("repo: a repo named before a new project was asked for does not count; named since then, it does", async (t, banco) => {
  const m = picking(t, banco), pedido = "Projeto novo chamado notas";
  await m.asks(["Criar o repo privado acme/notas", LOJA], "faz um projeto novo chamado notas", LOJA, { pedido, before: ["arruma o rodapé na minha loja"] });
  await m.goes(LOJA, "sim, cria", LOJA, { pedido, conversa: S(6), before: ["faz um projeto novo chamado notas dentro da minha loja"] });
});

comBanco("repo: what the owner said wins over the agent: by the whole name the task goes there, by a piece it asks with both", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, PAINEL, "acme/x"] }); await m.task(LOJA, { origem: S(5) });
  for (const own of [null, LOJA]) {
    const { texto } = await m.goes(PAINEL, "troca a cor no painel", LOJA, { own });
    assert.match(texto, /no repo acme\/painel.*Não usei acme\/minha-loja, porque o dono falou de acme\/painel/);
    await m.asks([PAINEL, LOJA], "arruma o rodapé da loja", PAINEL, { own });
    await m.goes(PAINEL, "sim, cria", "acme/x", { own, before: ["muda a cor no acme/painel", { papel: "assistant", texto: "Crio a tarefa?" }] });
  }
  await m.goes(PAINEL, "sim, cria", LOJA, { before: ["muda a cor no acme/painel"] });
  await m.asks(["acme/x", PAINEL, LOJA], "muda a cor no acme/painel e na minha loja", "acme/x");
});

comBanco("repo: when the message of now may be about the indicated one but cannot settle it, an earlier one about another repo does not win: it asks", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, PAINEL, "acme/app-web", "acme/app-celular"] }); await m.task(PAINEL);
  await m.asks(["acme/app-celular", "acme/app-web"], "arruma o app", "acme/app-celular", { before: ["muda a cor no acme/painel"] });
  m.seen.github = null;
  await m.asks([LOJA], "agora arruma a loja", LOJA, { before: ["muda a cor no painel"] });
});

comBanco("repo: the message just before, about another repo only, wins over an older one about the indicated one", async (t, banco) => {
  const m = picking(t, banco);
  await m.goes(PAINEL, "sim, cria", LOJA, { before: ["arruma a loja", "muda a cor no acme/painel"] });
  await m.goes(LOJA, "sim, cria", LOJA, { before: ["arruma a loja", "obrigado"] });
});

comBanco("repo: two in one message give one task in each, as each call indicates", async (t, banco) => {
  const m = picking(t, banco), use = m.disse("muda a cor no acme/painel e o rodapé na minha loja", { conversa: S(5), repo: () => null });
  await use("criar", { pedido: "Mudar a cor", repo: PAINEL }); await use("criar", { pedido: "Mudar o rodapé", repo: LOJA });
  assert.deepEqual((await cardsDaOrigem(banco, S(5))).map((c) => c.repo), [PAINEL, LOJA]);
});

comBanco("repo: the whole name, with or without spaces; the longest wins; the same name in two accounts, or inside another, asks", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, "acme/minha-loja-web", "acme/blog", "beta/blog", "acme/loja"] });
  for (const said of ["na minha loja", "na Minha-Loja.", "em https://github.com/acme/minha-loja/pull/3"]) await m.goes(LOJA, said, LOJA);
  await m.goes("acme/minha-loja-web", "arruma a minha loja web", LOJA);
  await m.asks(["acme/blog", "beta/blog"], "arruma o blog", "acme/blog");
  await m.goes("acme/blog", "arruma o acme/blog", "acme/blog");
  await m.goes("acme/blog", "sim, no blog", "acme/blog", { conversa: S(6), before: ["arruma o acme/blog"] });
  await m.goes("beta/blog", "arruma o beta/blog", "acme/blog", { conversa: S(7) });
  await m.goes("acme/loja", "arruma a loja", "acme/loja");
  await m.asks([LOJA, "acme/loja"], "arruma a loja", LOJA);
});

comBanco("repo: a whole name that is a common word counts only when the owner calls it a repo or a project", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, "acme/tasks", "acme/ai"] });
  for (const said of ["arruma isso ai", "cria duas tasks", "vê o projeto aí"]) await m.asks([LOJA], said, LOJA);
  await m.goes("acme/tasks", "arruma no repo tasks", LOJA);
  await m.goes("acme/tasks", "fix the tasks repo", LOJA);
  await m.goes("acme/ai", "muda a cor no projeto ai", "acme/ai");
});

comBanco("repo: a name that is a common word counts also when the owner marks it, or puts it after a colon, next to \"repo\"", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, "acme/tasks", "acme/ai"] }); await m.task(LOJA, { origem: S(5) });
  for (const [i, said] of ['arruma no repo "tasks"', "arruma no repo 'tasks'", "arruma no repo `tasks`, por favor", "arruma no repo **tasks**", "arruma no repo (tasks)", "arruma no repo “tasks”", "arruma no repo: tasks",
    "Repo: tasks\nArruma o topo", "**Repo:** `tasks`", 'fix the "tasks" repo'].entries()) await m.goes("acme/tasks", said, LOJA, { own: i % 2 ? LOJA : null });
  // Here the word is only part of what is said.
  for (const said of ["melhora o projeto: tasks que somem da lista", 'vê no projeto "tasks atrasadas"', "ajusta o projeto (tasks somem)", 'cria duas "tasks"', "tira a lista de tasks: o projeto pede"]) await m.goes(LOJA, said, LOJA);
});

comBanco("repo: a name that is a common word, after \"repo:\", counts also with more words behind it; after \"project:\" those words leave a doubt, and it asks", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, "acme/tasks", "acme/tarefas"] }); await m.task(LOJA, { origem: S(5) });
  for (const own of [null, LOJA]) for (const said of ["arruma no repo: tasks por favor", "arruma no repo: tasks e o topo também", "repo: tasks, arruma o topo", "fix it in the repo: tasks please", "**Repo:** tasks por favor", "arruma no **repo** tasks",
    "fix the tasks **repo**", "arruma no repo _tasks_", "no projeto: tasks, por favor"]) await m.goes("acme/tasks", said, LOJA, { own });
  for (const own of [null, LOJA]) for (const [said, repo] of [["no projeto: tarefas pra ontem", "acme/tarefas"], ["no projeto: tasks, filtros e busca precisam de ajuste", "acme/tasks"],
    ...["no projeto: tasks - filtros e busca precisam de ajuste", "no projeto: tasks – filtros e busca", "no projeto: tasks; filtros e busca", "no projeto: tasks (filtros e busca)", "no projeto: tasks. Filtros e busca precisam de ajuste", "no projeto: tasks: filtros e busca",
      "no projeto: tasks / filtros", "**no projeto: tasks** - filtros e busca", 'no projeto: "tasks - filtros e busca"', "no projeto:\ntasks - filtros e busca",
      "no projeto: tasks, por favor arruma os filtros", "no projeto: tasks por favor arruma os filtros", "no projeto: tasks - por favor filtros e busca", "in the project: tasks - please, filters and search", "**no projeto:** tasks, por favor arruma os filtros"].map((said) => [said, "acme/tasks"])]) await m.asks([LOJA, repo], said, LOJA, { own });
  // Nothing else on its line, or the name alone between marks: no doubt.
  for (const said of ["arruma o topo no projeto: tasks.", "arruma o topo (projeto: tasks)", "no projeto: tasks - por favor", "no projeto: tasks, por favor!", "in the project: tasks, please\nfix the filters", "no projeto: tasks\narruma o topo", 'no projeto: "tasks" - arruma o topo', "no repo: tasks - arruma o topo", "no repo: tasks (o topo)"]) await m.goes("acme/tasks", said, LOJA);
  await m.goes("acme/tarefas", "no projeto: tarefas pra ontem", "acme/tarefas");
  // The word opens what is said about the tasks, or a list on the next line.
  for (const said of ["melhora o meu repo: tasks que somem da lista", "arruma no meu repo:\ntasks atrasadas somem", 'vê no repo: "tasks atrasadas"']) await m.goes(LOJA, said, LOJA);
  const use = m.disse("muda a cor no repo: tasks e o rodapé na minha loja", { conversa: S(6), repo: () => null });
  await use("criar", { pedido: "Mudar a cor", repo: "acme/tasks" }); await use("criar", { pedido: "Mudar o rodapé", repo: LOJA });
  assert.deepEqual((await cardsDaOrigem(banco, S(6))).map((c) => c.repo), ["acme/tasks", LOJA]);
});

comBanco("repo: one GitHub refuses becomes the question; without its list a piece of a name asks; the agent's own text is never the owner's", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, PAINEL, "acme/x"], denied: [LOJA] }); await m.task(LOJA, { origem: S(5) });
  for (const said of ["arruma o rodapé", "arruma o rodapé da loja"]) assert.match((await m.asks([LOJA], said, LOJA)).texto, /em qual repo.*O GitHub não deixou usar acme\/minha-loja/);
  await assert.rejects(m.create("arruma a minha loja", LOJA), recusa(400, /não alcança acme\/minha-loja/));
  m.seen.denied = [PAINEL];
  await assert.rejects(m.create("arruma o painel", LOJA), recusa(400, /não alcança acme\/painel/));
  m.seen.denied = [];
  for (const list of [null, []]) { m.seen.github = list; await m.asks([LOJA], "arruma o rodapé da loja", LOJA, { conversa: S(6), own: "acme/x" }); }
  m.seen.github = [LOJA, PAINEL];
  await m.asks([LOJA], "arruma isso", LOJA, { conversa: S(7), pedido: "Arrumar a minha loja\nNo acme/minha-loja" });
  await m.asks([LOJA], "sim, cria", LOJA, { conversa: S(8), before: [{ papel: "assistant", texto: "Crio no acme/minha-loja?" }] });
});

comBanco("repo: in an answer from the question card only the answer is the owner's speech, not the question the agent asked", async (t, banco) => {
  const m = picking(t, banco), card = (q, a) => `> ${q}\n\n${a}`, mine = card(`Crio a tarefa no ${LOJA}?`, "Não, em outro");
  await m.asks([LOJA], mine, LOJA);
  await m.asks([LOJA], card("O README cita a minha loja. Sigo?", "sim"), LOJA, { conversa: S(6) });
  await m.asks([LOJA], "sim, cria", LOJA, { before: [mine], conversa: S(7) });
  await m.asks([LOJA], ["arruma o rodapé", mine], LOJA, { conversa: S(8) });
  await m.goes(PAINEL, card(`Crio no ${LOJA}?`, "não"), LOJA, { own: PAINEL, conversa: S(9) });
  await m.goes(LOJA, card("Em qual repo?", "na loja"), LOJA, { conversa: S(2) });
});

comBanco("repo: a \"no\" on the card to the agent asking about a new project is not a request for one; a \"yes\" is", async (t, banco) => {
  const m = picking(t, banco), card = (a) => `> É um projeto novo?\n\n${a}`;
  await m.goes(LOJA, card("Não, é na loja"), LOJA);
  await m.goes(LOJA, "sim, cria", LOJA, { before: [card("Não, é na loja")], conversa: S(6) });
  assert.equal((await m.create([card("sim"), "é na loja"], LOJA, { conversa: S(7) })).repo, null);
});

comBanco("repo: the answer says where the task is and that it can change; the list that waits keeps the repo or the options, also one written before", async (t, banco) => {
  const m = picking(t, banco, { github: [LOJA, PAINEL, "acme/app-web", "acme/app-celular"] });
  assert.match((await m.goes(LOJA, "arruma a loja", LOJA)).texto, /no repo acme\/minha-loja: .*trocar o repo antes de o código começar/);
  const use = m.disse("faz a lista na loja", { repo: () => null });
  for (let i = 1; i <= 6; i++) await use("criar", { pedido: `Item ${i}`, repo: LOJA });
  await use("criar", { pedido: "Item 7", repo: "acme/app-web" });
  const [x] = await m.abertas();
  assert.deepEqual(x.tarefas.map((y) => [y.titulo, y.repo]), [["Item 6", LOJA], ["Item 7", null]]);
  await m.clicar(x.id);
  const [six, seven] = (await cardsDaOrigem(banco, CHAT)).slice(5);
  assert.deepEqual([six.repo, seven.repo, (await m.offers(seven)).slice(0, 2)], [LOJA, null, ["acme/app-web", LOJA]]);

  const old = { titulo: "Velha", resumo: "Velha", pedido: "Velha", repo: null, repoSugerido: PAINEL, falaDoDono: "faz isso", nivel: null, escolha: {} };
  await m.clicar((await m.rotas.confirmacoes.propor({ pessoa: PESSOA, agente: "dev", conversa: CHAT, acao: "criar", dados: { tarefas: [old] } })).id);
  const c = (await cardsDaOrigem(banco, CHAT)).at(-1);
  assert.deepEqual([c.titulo, c.repo, (await m.offers(c))[0]], ["Velha", null, PAINEL]);
});

// A Grill that plans by the card's repository.
const planner = (o) => { const d = o.extraDirs[0]; writeFileSync(join(d, "decisoes.md"), `# ${o.card.repo}\n\n<!-- esteira {"tipo":"feature","tamanho":"medio","tela":false,"nivel":"normal"} -->\n`); writeFileSync(join(d, "spec.md"), `${SPEC}\n${o.card.repo}\n`); return fala("ok"); };
const swapping = (t, banco, extra = {}) => picking(t, banco, { projects: { loja: LOJA }, etapas: { produto: false, design: false }, ...extra });
const swapTo = (m, said, c, repo = LOJA, more) => m.disse(said, more)("trocar_repo", { numero: c.numero, repo });

comBanco("change of repo: the same task starts over there, nothing of the old plan counts, and the Dev waits for a new yes", async (t, banco) => {
  const m = swapping(t, banco, { rodar: { grill: planner } });
  for (const approved of [false, true]) {
    const c = await m.comPlano(), from = m.chamadas.length, d = pastaDeTrabalho(m.raiz, c.numero);
    mkdirSync(join(d, "anexos")); writeFileSync(join(d, "anexos", "a.png"), "x"); writeFileSync(join(d, "design.html"), "old");
    await evento(banco, c.numero, "mensagem", { texto: "sem mexer no cabeçalho", lida: true });
    await m.disse("e aí?")("pedir_mudanca", { numero: c.numero, texto: "Usar azul" });
    const old = (await m.abertas()).find((x) => x.tipo === "mudar");
    if (approved) { await evento(banco, c.numero, "aprovado", {}); await mudar(banco, c.numero, { estado: "na-fila", etapa: "dev" }); }
    assert.match((await swapTo(m, `não, a #${c.numero} é na minha loja`, c)).texto, /era acme\/x, agora é acme\/minha-loja/);
    await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar"); await m.esteira.ocioso();
    const now = await m.ler(c), [call] = m.chamadas.slice(from);
    assert.deepEqual([now.repo, now.projeto, now.pedido, now.conversa, now.origem], [LOJA, "loja", c.pedido, c.conversa, CHAT]);
    assert.deepEqual([call.etapa, call.card.repo], ["grill", LOJA]);
    for (const x of ["acme/x", LOJA, "sem mexer no cabeçalho"]) assert.ok(call.texto.includes(x), x);
    assert.deepEqual([existsSync(join(d, "design.html")), existsSync(join(d, "anexos", "a.png")), m.arquivo(c, "spec.md").includes(LOJA)], [false, true, true]);
    assert.deepEqual(await m.tipos(c, "repo-swapped"), [{ from: "acme/x", to: LOJA }]);
    await assert.rejects(m.clicar(old.id), recusa(409));
    await m.rodada(); assert.equal(m.chamadas.slice(from).some((x) => x.etapa === "dev"), false);
    await m.rotas.escrever("/api/esteira/aprovar", { numero: c.numero, versao: await m.verPlano(c) }, { dono: PESSOA });
    await ate(() => m.chamadas.slice(from).some((x) => x.etapa === "dev" && x.card.repo === LOJA));
    await m.esteira.cancelar(c.numero); await m.esteira.ocioso();
  }
});

comBanco("change of repo: at once only if the message of now speaks of the new one, of no third and no other task; otherwise a button", async (t, banco) => {
  const m = swapping(t, banco), c = await m.comPlano(), other = await m.comPlano({ titulo: "Outra" }), file = join(m.raiz, "config", "cliente.json");
  const waits = async (said, more) => {
    const before = await m.ler(c); m.historia.splice(0, Infinity, { papel: "user", texto: "é na minha loja" });
    assert.match((await swapTo(m, said, c, LOJA, more)).texto, /Ainda não fiz/, said);
    assert.deepEqual(await m.ler(c), before, said);
    const [x, ...rest] = await m.abertas();
    assert.deepEqual([x.tipo, x.numero, x.pergunta, x.sim, rest.length], ["trocar-repo", c.numero, `Trocar o repo da tarefa #${c.numero} para ${LOJA}? O plano vai ser refeito no repo novo.`, "Trocar o repo", 0]);
  };
  for (const [said, more] of [["troca o repo dela"], [`> Troco essa tarefa para o ${LOJA}?\n\nNão`], [`> Troco a #${other.numero}?\n\né na loja`], ["não é no painel, é na loja"], [`a #${other.numero} é na loja`], ["é na loja", { sobre: other.numero }], ["isso é do lojista"]]) await waits(said, more);
  m.seen.github = null; await waits("é na loja"); m.seen.github = [LOJA, PAINEL];
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), idioma: "en" }));
  const [en] = await m.abertas();
  assert.deepEqual([en.pergunta, en.sim], [`Change the repo of task #${c.numero} to ${LOJA}? The plan will be made again in the new repo.`, "Change the repo"]);
  assert.equal((await m.clicar(en.id)).texto, `Changed the repo of task #${c.numero} to ${LOJA}.`);
  assert.equal((await m.ler(c)).repo, LOJA);
  await assert.rejects(m.clicar(en.id), recusa(409));
  // A repo named by a common word, marked or after a colon.
  m.seen.github = [LOJA, PAINEL, "acme/tasks"];
  for (const said of ['põe no repo "tasks"', "põe no repo `tasks`", "põe no repo: tasks", "põe no repo: tasks por favor"]) { const x = await m.comPlano(); await swapTo(m, said, x, "acme/tasks"); assert.equal((await m.ler(x)).repo, "acme/tasks", said); }
  // The old one may be in the sentence too, and the message may be tied to this task.
  await swapTo(m, "tira do acme/x e põe na loja", other, LOJA, { sobre: other.numero });
  assert.equal((await m.ler(other)).repo, LOJA);
});

comBanco("change of repo on Telegram: the question goes with the button, and the tap does it", async (t, banco) => {
  const m = swapping(t, banco), c = await m.comPlano({ origem: null });
  const swap = () => m.tarefas.peloGateway({ chave: "agent:ana--dev:telegram:direct:111", pessoa: PESSOA }, "tarefa_trocar_repo", { numero: c.numero, repo: LOJA });
  await assert.rejects(swap(), recusa(403));
  m.tarefas.falou({ entrada: "ana--dev", pessoa: PESSOA, agente: "dev", texto: "troca o repo dela" });
  assert.match((await swap()).texto, /Já mandei a ele/);
  const [, , parts, code, buttons] = m.noTelegram[0];
  assert.match(parts[0], /Trocar o repo da tarefa.*acme\/minha-loja/); assert.deepEqual(buttons.map((b) => b.dado), [`rvc:${code}:sim`, `rvc:${code}:nao`]);
  assert.equal((await m.ler(c)).repo, "acme/x");
  assert.match(await m.tarefas.doTelegram({ pessoa: PESSOA, agente: "dev", texto: `callback_data: rvc:${code}:sim` }), /Troquei o repo/);
  assert.equal((await m.ler(c)).repo, LOJA);
});

comBanco("change of repo: a routine, a wake-up and a read-only conversation never do it, also on a task the owner handed over", async (t, banco) => {
  const m = swapping(t, banco), c = await m.comPlano(), args = { numero: c.numero, repo: LOJA };
  writeFileSync(join(m.raiz, "config", "pessoas.json"), JSON.stringify({ ana: { dono: true } }));
  await m.disse(`cuida da #${c.numero} até o fim`)("cuidar", { numeros: [c.numero] });
  const before = await m.ler(c);
  await assert.rejects(m.disse("é na loja", { rotina: { id: "r1", pedido: "é na loja" } })("trocar_repo", args), recusa(403, /Numa rotina/));
  await assert.rejects(m.disse([], { acordar: true })("trocar_repo", args), recusa(403, /Acordado/));
  await assert.rejects(m.tarefas.peloGateway({ chave: "agent:ana--dev:main", pessoa: PESSOA }, "tarefa_trocar_repo", args), recusa(403));
  assert.match((await m.disse("segue")("trocar_repo", args)).texto, /Ainda não fiz/, "in a normal message it is still the owner's button");
  assert.deepEqual(await m.ler(c), before);
});

comBanco("change of repo: refused with the reason, and nothing to confirm, once the code started or where it makes no sense; the task stays the same", async (t, banco) => {
  const m = swapping(t, banco, { denied: [LOJA] });
  const refused = async (c, re, { status = 409, repo = LOJA, said = ["é na loja", "troca o repo"] } = {}) => { const before = await m.ler(c); for (const x of said) await assert.rejects(swapTo(m, x, c, repo), recusa(status, re)); assert.deepEqual([await m.ler(c), await m.abertas()], [before, []]); };
  for (const fields of [{ estado: "fazendo", etapa: "dev" }, { estado: "travou", etapa: "dev", motivo: PARADO_PELO_DONO }, { estado: "pr-pronta", etapa: "fim", pr: "https://github.com/acme/x/pull/1" }]) {
    const c = await m.comPlano(); await evento(banco, c.numero, "etapa", { etapa: "dev" }); await mudar(banco, c.numero, fields);
    await refused(c, /já começou/);
  }
  const c = await m.comPlano();
  await refused(c, /não alcança/, { status: 400, said: ["é na loja"] });
  assert.equal(m.arquivo(c, "spec.md"), SPEC);
  await refused(c, /já está no repo/, { repo: "acme/x" }); await refused(c, /dono\/nome/, { status: 400, repo: "loja" });
  const issue = await m.comPlano(); await evento(banco, issue.numero, "origem", { issue: "acme/x#4" }); await refused(issue, /issue/);
  await refused((await m.asks([LOJA], "arruma isso", LOJA, { conversa: CHAT })).c, /Responda a dúvida/);
});

comBanco("change of repo: approving at the same time, the Dev never starts with the old plan in the new repo; paused stays paused", async (t, banco) => {
  const m = swapping(t, banco);
  for (const first of ["swap", "approve"]) {
    const c = await m.comPlano(), versao = await m.verPlano(c), from = m.chamadas.length;
    const acts = { swap: () => swapTo(m, "é na loja", c), approve: () => m.rotas.escrever("/api/esteira/aprovar", { numero: c.numero, versao }, { dono: PESSOA }) };
    // The approval may come in whole before the change: an approved task still in the queue changes too.
    assert.ok((await Promise.allSettled([acts[first](), acts[first === "swap" ? "approve" : "swap"]()])).some((x) => x.status === "fulfilled"));
    await ate(() => m.chamadas.length > from); await m.esteira.tique();
    assert.equal(m.chamadas.slice(from).map((x) => `${x.etapa} ${x.card.repo}`).join(), (await m.ler(c)).repo === LOJA ? `grill ${LOJA}` : "dev acme/x");
    await m.esteira.cancelar(c.numero); await m.esteira.ocioso();
  }
  const c = await m.comPlano(); await mudar(banco, c.numero, { estado: "travou", etapa: "grill", motivo: PARADO_PELO_DONO });
  await swapTo(m, "é na loja", c);
  const now = await m.ler(c); assert.deepEqual([now.repo, now.estado, now.motivo], [LOJA, "travou", PARADO_PELO_DONO]);
});

test("the chat rule and the tools tell the agent to indicate the repo, say which it was and change it when the owner asks", () => {
  for (const rule of [REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL]) assert.match(rule, /Conte ao dono em qual repo[^\n]*tarefa_trocar_repo/);
  const tool = (name) => TOOLS_DE_TAREFA.find((x) => x.name === name);
  assert.match(tool("tarefa_criar").inputSchema.properties.repo.description, /O repo que o dono falou vence o seu/);
  assert.deepEqual(tool("tarefa_trocar_repo").inputSchema.required, ["numero", "repo"]);
});
