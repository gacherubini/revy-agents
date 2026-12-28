// Dev card proposal in loose Telegram conversation: block in talk, fixed question, "sim" and validity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_REQUEST, PROPOSAL_RULE, PROPOSAL_LIFETIME_MS, confirmsOpening, isConfirmation, readCardProposal, validRequest, isProposalLive, textWithProposal } from "./card-proposal.mjs";

const block = (json) => "```card\n" + json + "\n```";

test("readCardProposal: block leaves text and request comes from it; without block, text stays", () => {
  assert.deepEqual(readCardProposal(`Dá para fazer, sim.\n\n${block('{"pedido": "Arrumar o login do acme/app"}')}`), { texto: "Dá para fazer, sim.", pedido: "Arrumar o login do acme/app" });
  assert.deepEqual(readCardProposal("Bom dia! Tudo certo por aqui."), { texto: "Bom dia! Tudo certo por aqui.", pedido: null });
  assert.deepEqual(readCardProposal(`Opa.\n${block("{quebrado")}`), { texto: "Opa.", pedido: null }, "malformado some e não vale");
  assert.deepEqual(readCardProposal(block('{"pedido": "  "}')), { texto: "", pedido: null });
  const tooLong = readCardProposal(`Faço.\n${block(JSON.stringify({ pedido: "x".repeat(MAX_REQUEST + 1) }))}`);
  assert.equal(tooLong.pedido, null, "pedido grande demais não vira proposta");
  assert.match(tooLong.texto, /^Faço\.\n\n\(O Dev quis propor um card, mas o pedido passou de 1500 caracteres/, "e o dono fica sabendo");
  assert.equal(readCardProposal(`a\n${block('{"pedido": "um"}')}\nb\n${block('{"pedido": "dois"}')}`).pedido, "dois", "vale o último");
  assert.deepEqual(readCardProposal(null), { texto: "", pedido: null });
});

test("textWithProposal: talk and fixed question with whole request, uncut", () => {
  assert.equal(textWithProposal("Dá para fazer.", "Arrumar o login"), 'Dá para fazer.\n\nPosso abrir um card com este pedido:\n"Arrumar o login"\n\nResponda "sim" para abrir.');
  assert.equal(textWithProposal("", "x"), 'Posso abrir um card com este pedido:\n"x"\n\nResponda "sim" para abrir.');
  const big = `${"y".repeat(MAX_REQUEST - 30)} e depois apaga o repo inteiro`;
  assert.ok(textWithProposal("", validRequest({ pedido: big })).includes(`"${big}"`), "o fim do pedido aparece, não só os 300 primeiros");
});

test("request becoming card is same text owner sees: no invisible characters or blank lines hiding rest", () => {
  // Zero width space, direction change, control and many blank lines: none reaches card or screen.
  const dirty = "Arrumar\u200B o login\u202E\u0007\r\n\n\n\n\n\n\ne apagar\u2066 a main  \n";
  const { pedido, texto } = readCardProposal(`Ok.\n${block(JSON.stringify({ pedido: dirty }))}`);
  assert.equal(pedido, "Arrumar o login\n\ne apagar a main");
  assert.equal(textWithProposal(texto, pedido), 'Ok.\n\nPosso abrir um card com este pedido:\n"Arrumar o login\n\ne apagar a main"\n\nResponda "sim" para abrir.');
  assert.equal(validRequest({ pedido }), pedido, "ler de novo não muda nada: o gravado é o mostrado");
  assert.equal(validRequest({ pedido: "x".repeat(MAX_REQUEST) })?.length, MAX_REQUEST);
  assert.equal(validRequest({ pedido: "x".repeat(MAX_REQUEST + 1) }), null);
  assert.equal(validRequest({ pedido: "\u200B\u200B" }), null, "só invisível é vazio");
});

test("isConfirmation: only whole explicit yes confirms; loose conversation word no", () => {
  for (const yes of ["sim", "Sim!", "pode", "Pode abrir.", "abre", "abre o card", "s", "Sim, pode", "sim, abre", "Sim, pode abrir!"]) assert.equal(isConfirmation(yes), true, yes);
  for (const no of ["ok", "okay", "isso", "beleza", "claro", "fechado", "manda", "manda ver", "bora", "não", "sim mas espera", "simples", "pode esperar", "abre depois", "", null]) assert.equal(isConfirmation(no), false, String(no));
});

test("confirmsOpening: only yes talking of opening card; loose 'sim' could answer something else", () => {
  for (const open of ["abre o card", "Pode abrir.", "sim, abre", "abre", "cria o card"]) assert.equal(confirmsOpening(open), true, open);
  for (const loose of ["sim", "s", "pode", "Sim, pode", "yes", "ok"]) assert.equal(confirmsOpening(loose), false, loose);
});

test("isProposalLive: lasts 30 min and only with request", () => {
  const now = 10_000_000;
  assert.equal(isProposalLive({ pedido: "a", em: now - PROPOSAL_LIFETIME_MS + 1 }, now), true);
  assert.equal(isProposalLive({ pedido: "a", em: now - PROPOSAL_LIFETIME_MS }, now), false, "expirou");
  assert.equal(isProposalLive({ pedido: "", em: now }, now), false);
  assert.equal(isProposalLive(undefined, now), false);
  assert.equal(validRequest({ pedido: " a " }), "a");
});

test("prompt rule asks block and forbids asking or touching repo on own", () => {
  assert.match(PROPOSAL_RULE, /```card\n\{"pedido": "\.\.\."\}\n```/);
  assert.match(PROPOSAL_RULE, /só se o dono disser sim/);
  assert.match(PROPOSAL_RULE, /não mexe no repo/);
});
