import assert from "node:assert/strict";
import test from "node:test";
import { acaoDe, avisosDoCard, desdeQuando, papeisDe } from "./chat-conversation.mjs";

const card = (mais = {}) => ({ numero: 12, titulo: "Arruma o login", criado: "2026-12-23T10:00:00Z", estado: "fazendo", etapa: "dev", pr: null, ...mais });
const ev = (id, tipo, dados = {}) => ({ id, tipo, dados, quando: `t${id}` });
const Q = (id, question = "Qual cor?") => ({ id, perguntas: [{ question, options: [{ label: "Azul" }] }] });
const tipos = (l) => l.map((a) => a.tipo);

test("roles: each stage is someone's; review may have two; ready is nobody's", () => {
  const nomes = (c, e) => papeisDe(c, e).map((p) => p.nome);
  assert.deepEqual(nomes(card({ estado: "grill", etapa: "grill" })), ["PM"]);
  assert.deepEqual(nomes(card({ estado: "grill", etapa: "produto" })), ["PM"]);
  assert.deepEqual(nomes(card({ estado: "grill", etapa: "design" })), ["Designer"]);
  assert.deepEqual(nomes(card({ estado: "na-fila" })), ["Dev"]);
  assert.deepEqual(nomes(card({ estado: "grill", etapa: null })), ["PM"]);
  assert.deepEqual(nomes(card({ etapa: "qa" })), ["QA"]);
  assert.deepEqual(nomes(card({ etapa: "review" }), [ev(1, "etapa", { etapa: "review", despacho: "d" }), ev(2, "etapa", { etapa: "seguranca", despacho: "d" })]), ["Reviewer", "Segurança"]);
  for (const estado of ["pr-pronta", "feito", "cancelado", "conferir"]) assert.deepEqual(nomes(card({ estado })), []);
});

test("open action: one only, and none when work runs alone", () => {
  assert.equal(acaoDe(card()), null);
  assert.deepEqual(acaoDe(card({ estado: "grill" }), { pergunta: Q("q1") }), { tipo: "responder", pergunta: Q("q1") });
  assert.deepEqual(acaoDe(card({ estado: "spec-para-aprovar" })), { tipo: "aprovar" });
  assert.deepEqual(acaoDe(card({ estado: "travou" }), { parado: true }), { tipo: "retomar", parado: true });
  assert.deepEqual(acaoDe(card({ estado: "travou" }), { decidir: true }), { tipo: "decidir" });
  assert.deepEqual(acaoDe(card({ estado: "pr-pronta", pr: "u" })), { tipo: "pr", pr: "u" });
});

test("notices: one per fact, in order; returned by review does not show", () => {
  const l = avisosDoCard(card({ estado: "pr-pronta", pr: "u" }), [ev(1, "etapa", { etapa: "grill" }), ev(2, "pergunta", Q("q1")), ev(3, "resposta", { id: "q1", respostas: { "Qual cor?": "Azul" } }),
    ev(4, "fato", { estado: "spec-para-aprovar" }), ev(5, "aprovado"), ev(6, "etapa", { etapa: "dev" }), ev(7, "volta", { origem: "review" }), ev(8, "barrou", { etapa: "review", barrou: true }), ev(9, "fato", { estado: "pr-pronta", pr: "u" })]);
  assert.deepEqual(tipos(l), ["criada", "duvida", "plano", "pr-pronta"]);
  assert.deepEqual(l.map((a) => a.aberto), [false, false, false, true]);
  assert.deepEqual(l[1].respostas, { "Qual cor?": "Azul" });
  assert.equal(l[1].papel.nome, "PM");
  // When the owner answered and approved: the screen puts that time's line in the conversation.
  assert.deepEqual(l.map((a) => [a.fechado ?? null, a.aprovado ?? null]), [[null, null], [ev(3).quando, null], [ev(5).quando, true], [null, null]]);
  assert.equal(l[3].pr, "u");
  assert.equal(new Set(l.map((a) => a.id)).size, 4);
});

test("notices: question remade after restart is same doubt, with new id; another question is another", () => {
  const eventos = [ev(1, "pergunta", Q("q1")), ev(2, "etapa", { etapa: "grill" }), ev(3, "pergunta", Q("q2"))];
  const l = avisosDoCard(card({ estado: "grill", etapa: "grill" }), eventos, { pergunta: { id: "q2" } }).filter((a) => a.tipo === "duvida");
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].id, l[0].pergunta.id, l[0].aberto], ["duvida-q1", "q2", true]);
  assert.equal(avisosDoCard(card(), [...eventos, ev(4, "pergunta", Q("q3", "E o tamanho?"))]).filter((a) => a.tipo === "duvida").length, 2);
  assert.equal(avisosDoCard(card(), [ev(1, "pergunta", Q("q1")), ev(2, "resposta", { id: "q1", respostas: { a: "b" } }), ev(3, "pergunta", Q("q2"))]).filter((a) => a.tipo === "duvida").length, 2, "já respondida: perguntar de novo é outra dúvida");
});

test("notices: a question closed by a change of repository is not an answer of the owner", () => {
  const [, q] = avisosDoCard(card(), [ev(1, "pergunta", Q("q1")), ev(2, "resposta", { id: "q1", respostas: {}, swapped: true })]);
  assert.deepEqual([q.tipo, q.aberto, q.respostas, q.fechado], ["duvida", false, undefined, undefined]);
});

test("notices: blocked carries clean reason and who had it; unblocked, closes", () => {
  const eventos = [ev(1, "etapa", { etapa: "qa" }), ev(2, "fato", { estado: "travou", motivo: "token abc" })];
  const [, t] = avisosDoCard(card({ estado: "travou", etapa: "qa" }), eventos, { limpar: (x) => x.replace("abc", "•••") });
  assert.deepEqual([t.tipo, t.motivo, t.papel.nome, t.aberto], ["travou", "token •••", "QA", true]);
  assert.equal(avisosDoCard(card({ estado: "fazendo" }), eventos)[1].aberto, false);
});

test("notices: each merge is a notice, by button or GitHub, with its PR and whether live", () => {
  const url = (n) => `https://github.com/a/b/pull/${n}`, feito = card({ estado: "feito", pr: url(2) });
  const naMain = (eventos) => avisosDoCard(feito, eventos).filter((a) => a.tipo === "na-main").map((a) => [a.quando, a.pr, a.noAr ?? false]);
  const botao = [ev(1, "fato", { estado: "pr-pronta", pr: url(1) }), ev(2, "main", { commit: "abc" }), ev(3, "entrou", { commit: "abcdef", por: "main" })];
  assert.deepEqual(naMain(botao), [["t2", url(1), false]], "os dois eventos do botão são um merge só");
  assert.deepEqual(naMain([ev(1, "fato", { estado: "pr-pronta", pr: url(1) }), ev(2, "feito"), ev(3, "entrou", { por: "pr" })]), [["t3", url(1), false]]);
  // The owner asked a tweak after merge: the new PR is another card.
  const dois = [...botao, ev(4, "no-ar"), ev(5, "volta", { origem: "dono" }), ev(6, "fato", { estado: "pr-pronta", pr: url(2) }), ev(7, "entrou", { por: "pr" })];
  assert.deepEqual(naMain(dois), [["t2", url(1), true], ["t7", url(2), false]]);
  assert.deepEqual(naMain([ev(2, "main")]), [["t2", url(2), false]], "tarefa antiga, sem o fato");
});

test("notices: sent to main by owner becomes notice, at the time it was", () => {
  const l = avisosDoCard(card({ estado: "feito" }), [ev(1, "fato", { estado: "pr-pronta", pr: "u" }), ev(2, "main", { main: "main", commit: "abc" }), ev(3, "fato", { estado: "feito" })]);
  assert.deepEqual(tipos(l), ["criada", "pr-pronta", "na-main"]);
  assert.deepEqual([l[2].id, l[2].quando, l[2].aberto, l[2].numero], ["main-2", "t2", false, 12]);
});

test("notices: a main break is one notice per merge, with what the owner did about it", () => {
  const feito = card({ estado: "feito", pr: "https://github.com/a/b/pull/2" });
  const quebra = (id, entrou, x = {}) => ev(id, "main-quebrou", { entrou, quando: `q${id}`, checks: [{ nome: "Testes / node 22", log: "token abc", repetido: true }], outra: null, ...x });
  const de = (eventos) => avisosDoCard(feito, eventos, { limpar: (x) => x.replace("abc", "•••") }).filter((a) => a.tipo === "main-quebrou");
  const base = [ev(1, "entrou", { commit: "c1", por: "main" }), quebra(2, 1, { outra: { numero: 7, titulo: "Menu", min: 9 } })];
  assert.deepEqual(de(base), [{ numero: 12, titulo: "Arruma o login", id: "quebrou-2", tipo: "main-quebrou", quando: "q2", aberto: false, entrou: 1,
    checks: [{ nome: "Testes / node 22", log: "token •••", repetido: true }], outra: { numero: 7, titulo: "Menu", min: 9 }, revert: null, correcao: null, recusa: null }]);
  const [a] = de([...base, ev(3, "main-recusa", { entrou: 1, recusa: "sem-acesso" }), ev(4, "main-fix", { entrou: 1, numero: 13, titulo: "Corrigir" }), ev(5, "main-revert", { entrou: 99, pr: 1, url: "u" })]);
  assert.deepEqual([a.recusa, a.correcao, a.revert], ["sem-acesso", { numero: 13, titulo: "Corrigir" }, null], "the other merge's revert is not this one's");
  assert.deepEqual(de([...base, ev(3, "main-revert", { entrou: 1, pr: 318, url: "https://github.com/a/b/pull/318" })])[0].revert, { pr: 318, url: "https://github.com/a/b/pull/318" });
  assert.deepEqual(de([...base, ev(3, "entrou", { commit: "c2", por: "main" }), quebra(4, 3)]).map((x) => [x.id, x.entrou]), [["quebrou-2", 1], ["quebrou-4", 3]]);
});

test("since when: time it asked owner or started moving again; switching stage alone does not change", () => {
  const desde = (c, eventos, pergunta = null) => { const x = card(c); return desdeQuando(x, eventos, { acao: acaoDe(x, { pergunta }), avisos: avisosDoCard(x, eventos, { pergunta }) }); };
  const andou = [ev(1, "etapa", { etapa: "grill" }), ev(2, "pergunta", Q("q1"))];
  assert.equal(desde({ estado: "grill" }, [ev(1, "etapa", { etapa: "grill" })]), card().criado);
  assert.equal(desde({ estado: "grill" }, andou, { id: "q1" }), "t2");
  andou.push(ev(3, "resposta", { id: "q1", respostas: { "Qual cor?": "Azul" } }), ev(4, "etapa", { etapa: "produto" }));
  assert.equal(desde({ estado: "grill", etapa: "produto" }, andou), "t3");
  andou.push(ev(5, "fato", { estado: "spec-para-aprovar" }));
  assert.equal(desde({ estado: "spec-para-aprovar" }, andou), "t5");
  andou.push(ev(6, "aprovado"), ev(7, "etapa", { etapa: "dev" }), ev(8, "volta", { origem: "review" }), ev(9, "retomado"), ev(10, "etapa", { etapa: "qa" }));
  assert.equal(desde({ etapa: "qa" }, andou), "t6");
  andou.push(ev(11, "fato", { estado: "pr-pronta" }), ev(12, "comentario-terceiro", { id: "c" }));
  assert.equal(desde({ estado: "pr-pronta" }, andou), "t11");
  assert.equal(desde({}, [...andou, ev(13, "volta", { origem: "dono" }), ev(14, "etapa", { etapa: "dev" })]), "t13");
  assert.equal(desde({ estado: "travou", atualizado: "u" }, []), "u", "tarefa de antes do fato gravado");
});
