// Several cards and the heavy turn: who tests, who waits, what the diary keeps and what every end gives back.
import assert from "node:assert/strict";
import { ESPEROU, SAIU, criarDiarioDaVez, criarVezPesada } from "./heavy-turn.mjs";
import { evento, eventos } from "./cards.mjs";
import { ESPERA } from "./place.mjs";
import { criarVagas } from "../claude-code/slots.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { GB, SPEC, ate, comBanco, fala, montar, portao } from "../tests/pipeline-fixture.mjs";

const FOLGA = { livre: 20 * GB, total: 32 * GB, nucleos: 16, cpu: 0.1 };
const T0 = Date.parse("2026-12-10T12:00:00Z"), MIN = 60_000;
const planoCom = (arquivo) => `${SPEC}\n## Entregas\n\n1. Mudar \`${arquivo}\`.\n`;
const VERDE = { ok: true, saida: "ok", assinatura: "" }, VERMELHO = { ok: false, saida: "✖ soma (1ms)", assinatura: "soma" };
const QA_OK = (o) => { writeFileSync(join(o.extraDirs[0], "qa.md"), "## Summary\nOk.\n## Criteria\n- C1 [pass] CSV — evidence: vi\n"); };

// Every check ends when the test says (`acabar`), or when its signal cuts it. `testando`: the cards with a check running now.
function comVez(t, banco, { vezes = 1, medida = FOLGA, base = null, ...extra } = {}) {
  const e = { vezes, medida, testando: [], ordem: [], maximo: 0, ocupado: 0, checagens: new Map(), depois: new Map() };
  const cardDe = new Map(); let feitos = 0; // each card touches a file of its own
  e.vez = criarVezPesada({ limite: () => e.vezes, medir: async () => e.medida, aoMudar: criarDiarioDaVez((n, tipo, dados) => evento(banco, n, tipo, dados)) });
  const rodarChecagem = async ({ cwd, sinal, checagem }) => {
    const numero = cardDe.get(cwd) ?? cwd, p = portao(), r = e.depois.get(numero) ?? VERDE;
    e.testando.push(numero); e.ordem.push(numero); e.maximo = Math.max(e.maximo, e.testando.length); e.checagens.set(numero, p);
    const corte = new Promise((ok) => { if (sinal?.aborted) ok("corte"); sinal?.addEventListener("abort", () => ok("corte"), { once: true }); });
    const fim = await Promise.race([p.p, corte]);
    e.testando.splice(e.testando.indexOf(numero), 1);
    return fim === "corte" ? { ok: false, saida: "checagem interrompida", assinatura: "checagem interrompida", interrompida: true } : { ...r, comando: checagem };
  };
  const m = montar(t, banco, {
    etapas: { qa: false, review: false, seguranca: false }, recursos: async () => FOLGA, vez: e.vez,
    durante: async (fn) => { e.ocupado++; try { return await fn(); } finally { e.ocupado--; } },
    checagem: { rodarChecagem, checagemDoBrain: async () => VERDE }, ...(base && { base: { rodarNaBase: (o) => base(o, e) } }),
    ...extra, ciclo: { arquivosMudados: async () => [], estadoDe: (conversa) => ({ worktree: `/wt/${conversa}` }), ...extra.ciclo },
  });
  e.cards = async (n, campos = {}) => {
    const cs = [];
    for (let i = 0; i < n; i++) { const c = await m.card(campos, { spec: planoCom(`src/${feitos++}.mjs`) }); cardDe.set(`/wt/${c.conversa}`, c.numero); cs.push(c); if (campos.etapa === "qa") await evento(banco, c.numero, "checagem", { ok: true, saida: "", assinatura: "", cabeca: m.git.cabeca, mudou: true }); }
    return cs;
  };
  e.espera = (c) => e.vez.situacao(c.numero)?.espera ?? null;
  // One card per minute reaches the check, in order.
  e.chegar = async (cs, de = 0) => { for (const [i, c] of cs.entries()) { await m.esteira.tique(T0 + (de + i) * MIN); await ate(() => e.vez.situacao(c.numero) !== null); } };
  e.acabar = async (c) => { await ate(() => e.checagens.has(c.numero)); const p = e.checagens.get(c.numero); e.checagens.delete(c.numero); p.abrir(); };
  e.diario = async (c) => (await eventos(banco, c.numero)).filter((x) => x.tipo === ESPEROU || x.tipo === SAIU).map((x) => [x.tipo, x.dados.motivo ?? x.dados.chegou]);
  e.fim = async (...cs) => { for (const c of cs) await m.esteira.cancelar(c.numero).catch(() => {}); await m.esteira.ocioso(); };
  e.m = m;
  return e;
}

comBanco("4 cards at the check with 1 turn: one at a time, in arrival order; waiting holds no process and no update", async (t, banco) => {
  const e = comVez(t, banco), cs = await e.cards(4);
  await e.chegar(cs);
  assert.deepEqual(e.testando, [cs[0].numero]);
  assert.deepEqual(cs.map(e.espera), [null, "vez", "vez", "vez"]);
  assert.equal(e.ocupado, 1, "só quem testa segura a atualização do servidor");
  for (const c of cs) { await ate(() => e.testando[0] === c.numero); await e.acabar(c); }
  await ate(async () => (await e.m.ler(cs[3])).estado === "pr-pronta");
  assert.equal(e.maximo, 1);
  assert.deepEqual(e.ordem, cs.map((c) => c.numero));
  assert.deepEqual(await e.diario(cs[0]), [], "quem recebeu na hora não esperou");
  for (const c of cs.slice(1)) assert.deepEqual(await e.diario(c), [[ESPEROU, "vez"], [SAIU, true]]);
  await e.m.esteira.ocioso();
  assert.equal(e.ocupado, 0);
});

comBanco("the retry and the run on main stay in the same turn", async (t, banco) => {
  const naBase = [];
  const e = comVez(t, banco, { base: async (o, eu) => { naBase.push([...eu.testando, eu.vez.situacao(a.numero)?.com, eu.espera(b)]); return VERMELHO; } });
  const [a, b] = await e.cards(2);
  e.depois.set(a.numero, VERMELHO);
  await e.chegar([a, b]);
  await e.acabar(a);
  await ate(() => naBase.length || e.checagens.has(a.numero));
  while (!naBase.length) { assert.equal(e.espera(b), "vez"); await e.acabar(a); await new Promise((ok) => setTimeout(ok, 20)); }
  assert.deepEqual(naBase, [[true, "vez"]]);
  await e.acabar(b);
  await ate(async () => (await e.m.ler(b)).estado === "pr-pronta");
  assert.equal(e.maximo, 1);
  await e.fim(a);
});

comBanco("QA takes the turn before the process and gives it back when it closes", async (t, banco) => {
  const portoes = new Map();
  const e = comVez(t, banco, { etapas: { review: false, seguranca: false }, vagas: criarVagas({ maximo: 6 }), rodar: { qa: async (o) => { const p = portao(); portoes.set(o.card.numero, p); await p.p; return QA_OK(o); } } });
  const cs = await e.cards(3, { etapa: "qa" });
  const emQA = () => e.m.chamadas.filter((c) => c.etapa === "qa").map((c) => c.card.numero);
  await e.chegar(cs);
  await ate(() => portoes.size === 1);
  assert.deepEqual(emQA(), [cs[0].numero]);
  assert.deepEqual(cs.map(e.espera), [null, "vez", "vez"]);
  assert.equal(e.ocupado, 1);
  for (const c of cs) { await ate(() => portoes.has(c.numero)); assert.equal(emQA().at(-1), c.numero); portoes.get(c.numero).abrir(); }
  await ate(async () => (await e.m.ler(cs[2])).estado === "pr-pronta");
  assert.equal(e.m.juntos(), 1);
});

comBanco("Stop, Cancel, account limit, a failure and a dead process give the turn back; who waited leaves the queue and closes its wait", async (t, banco) => {
  const morre = { limite: () => Object.assign(new Error("limite"), { limite: { voltaEm: T0 + 600 * MIN } }), morte: () => new Error("o processo morreu") };
  const portoes = new Map(); let fim = null;
  const e = comVez(t, banco, { etapas: { review: false, seguranca: false }, rodar: { qa: async (o) => { const p = portao(); portoes.set(o.card.numero, p); await p.p; if (fim) throw fim(); return QA_OK(o); } } });
  let minuto = 0;
  for (const caso of ["parar", "cancelar", "limite", "morte"]) {
    const cs = await e.cards(3, { etapa: "qa" }), [a, b, c] = cs;
    await e.chegar(cs, minuto); minuto += 3;
    await ate(() => portoes.has(a.numero));
    if (caso === "parar" || caso === "cancelar") {
      // Who waits leaves at once; then who had the turn gives it to the next.
      await e.m.esteira[caso](b.numero);
      await ate(() => e.vez.situacao(b.numero) === null);
      await ate(async () => (await e.diario(b)).length === 2);
      assert.deepEqual(await e.diario(b), [[ESPEROU, "vez"], [SAIU, false]], caso);
      assert.equal(e.m.chamadas.some((x) => x.etapa === "qa" && x.card.numero === b.numero), false, caso);
      await e.m.esteira[caso](a.numero);
    } else { fim = morre[caso]; portoes.get(a.numero).abrir(); }
    const proximo = caso === "parar" || caso === "cancelar" ? c : b;
    await ate(() => portoes.has(proximo.numero));
    fim = null;
    assert.deepEqual(e.vez.situacao(proximo.numero), { com: true }, caso);
    assert.equal(e.vez.situacao(a.numero), null, caso);
    await e.fim(...cs);
    for (const x of cs) assert.equal(e.vez.situacao(x.numero), null, caso);
  }
});

comBanco("Stop during the check and while waiting for it: the next one tests, and Resume goes back to the line", async (t, banco) => {
  const e = comVez(t, banco), [a, b, c] = await e.cards(3);
  await e.chegar([a, b, c]);
  await e.m.esteira.parar(b.numero);
  await ate(async () => (await e.diario(b)).length === 2);
  assert.deepEqual([(await e.m.ler(b)).estado, await e.diario(b)], ["travou", [[ESPEROU, "vez"], [SAIU, false]]]);
  await e.m.esteira.parar(a.numero);
  await ate(() => e.testando[0] === c.numero);
  await e.m.esteira.retomar({ numero: b.numero });
  await e.m.esteira.tique(T0 + 10 * MIN);
  await ate(() => e.espera(b) === "vez");
  await e.acabar(c); await e.acabar(b);
  await ate(async () => (await e.m.ler(b)).estado === "pr-pronta");
  assert.deepEqual(await e.diario(b), [[ESPEROU, "vez"], [SAIU, false], [ESPEROU, "vez"], [SAIU, true]]);
  await e.fim(a);
});

comBanco("Stop and Cancel cut the process first and give the turn back at once, even if it takes long to close", async (t, banco) => {
  for (const caso of ["parar", "cancelar"]) {
    const portoes = new Map(), noCorte = [], morreu = portao(); let a, b;
    const e = comVez(t, banco, { etapas: { review: false, seguranca: false }, claudeCode: { rodarEtapa: async (o) => {
      const p = portao(); portoes.set(o.card.numero, p);
      if (o.card.numero !== a.numero) { await p.p; return fala("ok"); }
      // The session's hook is still alive when the signal comes: the turn is still the card's, so what it asks does not go to the line.
      o.sinal.addEventListener("abort", () => noCorte.push(e.vez.situacao(a.numero)), { once: true });
      await morreu.p; throw Object.assign(new Error("cancelado"), { cancelado: true });
    } } });
    [a, b] = await e.cards(2, { etapa: "qa" });
    await e.chegar([a, b]);
    await ate(() => portoes.has(a.numero));
    await e.m.esteira[caso](a.numero);
    await ate(() => portoes.has(b.numero));
    assert.deepEqual([noCorte, e.vez.situacao(a.numero), e.vez.situacao(b.numero)], [[{ com: true }], null, { com: true }], caso);
    morreu.abrir();
    await new Promise((ok) => setTimeout(ok, 50));
    assert.deepEqual(e.vez.situacao(b.numero), { com: true }, "o fim atrasado do que foi cortado não tira a vez do outro");
    await e.m.esteira.cancelar(b.numero); portoes.get(b.numero).abrir();
    await e.m.esteira.cancelar(a.numero).catch(() => {});
    await e.m.esteira.ocioso();
  }
});

comBanco("a card that waits is not taken for lost, however long, and gets no second process", async (t, banco) => {
  let agora = T0;
  const e = comVez(t, banco, { agora: () => agora }), [a, b] = await e.cards(2);
  await e.chegar([a, b]);
  const despacho = (await e.m.ler(b)).despacho;
  for (let i = 0; i < 6; i++) { agora += 20 * MIN; await e.m.esteira.tique(agora); }
  assert.equal((await e.m.ler(b)).despacho, despacho);
  assert.equal((await e.m.tipos(b, "recuperado")).length, 0);
  await e.acabar(a);
  await ate(() => e.testando[0] === b.numero);
  assert.equal(e.m.esteira.fase(b.numero).desde, agora, "o relógio dos testes só começa com a vez");
  await e.acabar(b);
  await ate(async () => (await e.m.ler(b)).estado === "pr-pronta");
  assert.equal(e.m.chamadas.filter((c) => c.card.numero === b.numero && c.etapa === "dev").length, 1);
});

comBanco("dashboard restart: the open wait closes in the diary and the card goes back to the line", async (t, banco) => {
  const e = comVez(t, banco), [a] = await e.cards(1, { estado: "fazendo" });
  await evento(banco, a.numero, "dev-fechou", { mudou: true, final: "" });
  await evento(banco, a.numero, ESPEROU, { motivo: "vez" });
  await e.m.esteira.recuperar();
  assert.equal((await e.m.ler(a)).estado, "na-fila");
  assert.deepEqual(await e.diario(a), [[ESPEROU, "vez"], [SAIU, false]]);
  await e.m.esteira.tique(T0); await e.acabar(a);
  await ate(async () => (await e.m.ler(a)).estado === "pr-pronta");
  assert.equal(e.m.etapas().includes("dev"), false, "o Dev já tinha fechado");
});

comBanco("low memory or busy CPU: the first turn goes out and the second waits for room; busy CPU does not hold a card from writing code", async (t, banco) => {
  for (const medida of [{ ...FOLGA, livre: 2 * GB }, { ...FOLGA, cpu: 0.95 }, null]) {
    const e = comVez(t, banco, { vezes: 2, medida, recursos: async () => ({ ...FOLGA, cpu: 0.95 }) }), [a, b] = await e.cards(2);
    await e.chegar([a, b]);
    assert.deepEqual(e.testando, [a.numero]);
    await ate(async () => (await e.diario(b)).length === 1);
    assert.equal(e.espera(b), "folga");
    assert.deepEqual(await e.diario(b), [[ESPEROU, "folga"]]);
    await e.acabar(a); await e.acabar(b);
    await ate(async () => (await e.m.ler(b)).estado === "pr-pronta");
    assert.deepEqual(await e.diario(b), [[ESPEROU, "folga"], [SAIU, true]]);
  }
});

comBanco("the owner writes to a card waiting for QA: an agent answers now, and QA does not get the same message again", async (t, banco) => {
  const portoes = new Map(), recebidas = [];
  const e = comVez(t, banco, { etapas: { review: false, seguranca: false }, rodar: {
    resposta: () => fala("Espero a vez de testar."),
    qa: async (o) => { o.aoControle({ enviar: (texto) => { recebidas.push([o.card.numero, texto]); return true; }, interromper: () => {} }); const p = portao(); portoes.set(o.card.numero, p); await p.p; return QA_OK(o); },
  } });
  const [a, b] = await e.cards(2, { etapa: "qa" });
  await e.chegar([a, b]);
  assert.equal((await e.m.esteira.mensagem({ numero: b.numero, texto: "e aí?" })).respondendo, true);
  await ate(async () => (await e.m.tipos(b, "respondida")).length === 1);
  const pedido = e.m.chamadas.find((c) => c.etapa === "resposta").texto;
  assert.match(pedido, /espera a vez de testar/);
  await ate(() => portoes.has(a.numero)); portoes.get(a.numero).abrir();
  await ate(() => portoes.has(b.numero)); portoes.get(b.numero).abrir();
  await ate(async () => (await e.m.ler(b)).estado === "pr-pronta");
  assert.deepEqual(recebidas, []);
});

comBanco("account limit with 4 cards: all wait for it and come back alone, without holding the turn", async (t, banco) => {
  let agora = T0, estourou = true;
  const e = comVez(t, banco, { agora: () => agora, ciclo: { cabecaDoCard: async () => "a000001" }, etapas: { review: false, seguranca: false }, rodar: { dev: async () => { if (estourou) throw Object.assign(new Error("limite"), { limite: { voltaEm: T0 + 60 * MIN } }); return fala("feito\nCommit: Add x"); }, qa: async (o) => { if (estourou) throw Object.assign(new Error("limite"), { limite: { voltaEm: T0 + 60 * MIN } }); return QA_OK(o); } } });
  const devs = await e.cards(3), [qa] = await e.cards(1, { etapa: "qa" });
  for (let i = 0; i < 4; i++) { agora = T0 + i * MIN; await e.m.rodada(agora); }
  for (const c of [...devs, qa]) { const lido = await e.m.ler(c); assert.deepEqual([lido.estado, lido.motivo, e.vez.situacao(c.numero)], ["na-fila", "limite da conta pessoal", null]); }
  estourou = false;
  for (let i = 0; i < 4; i++) { agora = T0 + (61 + i) * MIN; await e.m.esteira.tique(agora); await new Promise((ok) => setTimeout(ok, 60)); }
  for (const c of devs) await e.acabar(c);
  for (const c of [...devs, qa]) await ate(async () => (await e.m.ler(c)).estado === "pr-pronta");
});

comBanco("the Design photo goes to the front of the line, and a photo that fails does not hold the card", async (t, banco) => {
  const fotos = [];
  const e = comVez(t, banco, { etapas: { qa: false, review: false, seguranca: false, design: true }, skillsDoMotor: undefined, fotografar: async () => { fotos.push([...e.testando]); throw new Error("sem navegador"); },
    rodar: { design: (o) => { writeFileSync(join(o.extraDirs[0], "design.html"), "<!doctype html><title>x</title><p>x</p>"); return fala("pronto"); } } });
  const [a, b, c] = await e.cards(3);
  await e.chegar([a, b, c]);
  const [d] = await e.cards(1, { etapa: "design", tela: true, estado: "grill" });
  await e.m.esteira.iniciar(await e.m.ler(d), "design", { dono: d.despacho });
  await ate(() => e.espera(d) === "vez");
  assert.deepEqual(fotos, []);
  await e.acabar(a);
  await ate(() => fotos.length === 1);
  await ate(() => e.testando[0] === b.numero);
  assert.deepEqual(fotos, [[]], "a foto saiu antes de quem esperava");
  await ate(async () => (await e.m.ler(d)).estado === "spec-para-aprovar");
  assert.equal(e.vez.situacao(d.numero), null);
  await e.fim(a, b, c, d);
});

comBanco("without the turn (tests, an old caller) the pipeline works as before", async (t, banco) => {
  const m = montar(t, banco, { etapas: { review: false, seguranca: false } }), c = await m.card();
  await m.rodada(T0); await m.rodada(T0 + MIN);
  await ate(async () => (await m.ler(c)).estado === "pr-pronta");
  assert.deepEqual((await eventos(banco, c.numero)).filter((e) => e.tipo === ESPEROU || e.tipo === SAIU), []);
});

// Who takes one of the computer's slots. 16 GB: 4 cards.
const GB16 = { ...FOLGA, total: 16 * GB }, live = (e, cs) => cs.map((c) => e.m.esteira.vivo(c.numero));
// The fake git is one for all cards: without this, the commit of one would undo the checks of another.
const SAME_COMMIT = { cabecaDoCard: async () => "a000001" };

comBanco("a card at the server's tests, or waiting for them, gives its slot to another", async (t, banco) => {
  const devs = new Map();
  const e = comVez(t, banco, { recursos: async () => GB16, rodar: { dev: async (o) => { const p = devs.get(o.card.numero); if (p) await p.p; return fala("feito\nCommit: Add x"); } } });
  const testing = await e.cards(4), writing = await e.cards(5);
  for (const c of writing) devs.set(c.numero, portao());
  await e.chegar(testing);
  for (let i = 4; i < 9; i++) await e.m.esteira.tique(T0 + i * MIN);
  assert.deepEqual(live(e, writing), [true, true, true, true, false], "four with a claude open, besides the four at the tests");
  assert.equal((await e.m.ler(writing[4])).motivo, ESPERA.lugar);
  for (const p of devs.values()) p.abrir();
  await e.fim(...testing, ...writing);
});

comBanco("live cards stop at twice the computer's number, so tests do not pile up", async (t, banco) => {
  const e = comVez(t, banco, { recursos: async () => GB16 }), cs = await e.cards(9);
  await e.chegar(cs.slice(0, 8));
  await e.m.esteira.tique(T0 + 9 * MIN);
  assert.deepEqual(live(e, cs), [...Array(8).fill(true), false]);
  assert.equal((await e.m.ler(cs[8])).motivo, ESPERA.lugar);
  await e.fim(...cs);
});

comBanco("tests pass with every slot taken: the card waits in the queue for its review, and Dev does not run again", async (t, banco) => {
  const devs = new Map();
  const e = comVez(t, banco, { ciclo: SAME_COMMIT, etapas: { qa: false, seguranca: false }, recursos: async () => GB16, rodar: { dev: async (o) => { const p = devs.get(o.card.numero); if (p) await p.p; return fala("feito\nCommit: Add x"); } } });
  const [a] = await e.cards(1), writing = await e.cards(4);
  for (const c of writing) devs.set(c.numero, portao());
  await e.chegar([a]);
  for (let i = 1; i < 5; i++) await e.m.esteira.tique(T0 + i * MIN);
  await ate(() => e.m.chamadas.length === 5); // the four have their claude open
  assert.deepEqual(live(e, writing), [true, true, true, true]);
  await e.acabar(a);
  await ate(async () => { const c = await e.m.ler(a); return c.estado === "na-fila" && c.etapa === "review"; });
  await e.m.esteira.tique(T0 + 6 * MIN);
  assert.equal((await e.m.ler(a)).motivo, ESPERA.lugar);
  devs.get(writing[0].numero).abrir();
  await ate(() => e.vez.situacao(writing[0].numero) !== null);
  await e.m.esteira.tique(T0 + 8 * MIN);
  await ate(async () => (await e.m.ler(a)).estado === "pr-pronta");
  assert.deepEqual(e.m.chamadas.filter((c) => c.card.numero === a.numero).map((c) => c.etapa), ["dev", "review"]);
  for (const p of devs.values()) p.abrir();
  await e.fim(...writing);
});

comBanco("QA gets the turn and the slot together, and no new card starts before it", async (t, banco) => {
  const qas = new Map(), devs = new Map();
  const e = comVez(t, banco, { ciclo: SAME_COMMIT, etapas: { review: false, seguranca: false }, recursos: async () => GB16, vagas: criarVagas({ maximo: 6 }), rodar: {
    qa: async (o) => { const p = portao(); qas.set(o.card.numero, p); await p.p; return QA_OK(o); },
    dev: async (o) => { const p = devs.get(o.card.numero); if (p) await p.p; return fala("feito\nCommit: Add x"); },
  } });
  const [q1, q2] = await e.cards(2, { etapa: "qa" }), writing = await e.cards(5);
  for (const c of writing) devs.set(c.numero, portao());
  await e.chegar([q1, q2]);
  await ate(() => qas.has(q1.numero));
  // q1 has a claude open, and q2 can only start when q1 returns the turn, with its place: three writers fit.
  for (let i = 2; i < 7; i++) await e.m.esteira.tique(T0 + i * MIN);
  assert.deepEqual(live(e, writing), [true, true, true, false, false]);
  qas.get(q1.numero).abrir();
  await ate(() => qas.has(q2.numero));
  assert.deepEqual(e.vez.situacao(q2.numero), { com: true });
  assert.deepEqual(live(e, writing), [true, true, true, false, false]);
  qas.get(q2.numero).abrir();
  for (const p of devs.values()) p.abrir();
  await e.fim(...writing);
  await e.m.esteira.ocioso();
});

// Pipelines where each QA and each marked Dev only ends when the test says.
function held(t, banco, extra = {}) {
  const qas = new Map(), devs = new Map();
  const e = comVez(t, banco, { ciclo: { ...SAME_COMMIT, ...extra.ciclo }, etapas: { review: false, seguranca: false }, recursos: async () => GB16, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "ciclo" && k !== "rodar")), rodar: {
    qa: async (o, n) => { const p = portao(); qas.set(o.card.numero, p); await p.p; return extra.qa ? extra.qa(o, n) : QA_OK(o); },
    dev: async (o) => { const p = devs.get(o.card.numero); if (p) await p.p; return fala("feito\nCommit: Add x"); }, ...extra.rodar,
  } });
  e.qas = qas;
  e.writers = async (n) => { const cs = await e.cards(n); for (const c of cs) devs.set(c.numero, portao()); return cs; };
  e.finish = (c) => devs.get(c.numero).abrir();
  e.close = async (...cs) => { for (const p of [...qas.values(), ...devs.values()]) p.abrir(); await e.fim(...cs); };
  return e;
}

comBanco("a new card never starts before a QA that waits, even with the turn busy", async (t, banco) => {
  const e = held(t, banco), [t1] = await e.cards(1), writing = await e.writers(4);
  await e.chegar([t1]);
  for (let i = 1; i < 5; i++) await e.m.esteira.tique(T0 + i * MIN);
  await ate(() => e.m.chamadas.length === 5);
  assert.deepEqual(live(e, writing), [true, true, true, true]);
  // A QA enters the line with every place taken, and three more cards arrive after it.
  const [q] = await e.cards(1, { etapa: "qa" }), late = await e.writers(3);
  e.finish(writing[0]);
  await ate(() => e.espera(writing[0]) === "vez");
  let minute = 6;
  const ticks = async (n) => { for (let i = 0; i < n; i++) await e.m.esteira.tique(T0 + minute++ * MIN); };
  await ticks(2);
  assert.equal(e.espera(q), "vez", "it waits without a place of its own");
  e.finish(writing[1]);
  await ate(() => e.espera(writing[1]) === "vez");
  await ticks(3);
  assert.deepEqual(live(e, late), [true, false, false], "two places are free: one for a new card, one kept for QA");
  await e.acabar(t1);
  // The writer that was already in line tests first; then QA, in the place kept for it.
  await e.acabar(writing[0]);
  await ate(() => e.qas.has(q.numero));
  assert.deepEqual(live(e, late), [true, false, false]);
  await e.close(t1, q, ...writing, ...late);
});

comBanco("QA without a place waits for one, and leaves the turn to a session that can use it", async (t, banco) => {
  const e = held(t, banco), release = await e.vez.pedir(99999), [q] = await e.cards(1, { etapa: "qa" });
  await e.chegar([q]);
  // Every place is taken: the last card is opened directly, as no new card would take the place kept for QA.
  const writing = await e.writers(5);
  for (const c of writing.slice(0, 3)) { await e.m.esteira.tique(T0 + (1 + writing.indexOf(c)) * MIN); }
  await ate(() => e.m.chamadas.length === 3);
  await e.m.esteira.iniciar(await e.m.ler(writing[3]), "dev", { dono: writing[3].despacho });
  await ate(() => e.m.chamadas.length === 4);
  release();
  assert.equal(e.espera(q), "lugar");
  const session = await e.vez.pedir(writing[1].numero);
  assert.equal(e.espera(q), "vez");
  session();
  assert.equal(e.espera(q), "lugar");
  await e.m.esteira.tique(T0 + 7 * MIN);
  assert.deepEqual([e.qas.size, e.m.esteira.vivo(writing[4].numero)], [0, false]);
  e.finish(writing[0]);
  await ate(() => e.qas.has(q.numero));
  assert.deepEqual([e.vez.situacao(q.numero), e.espera(writing[0]), e.m.esteira.vivo(writing[4].numero)], [{ com: true }, "vez", false]);
  await e.close(q, ...writing);
});

comBanco("a card whose tests ended does not take a place back: another one that reopens its own stage goes on", async (t, banco) => {
  const pr = portao(); let opening = false;
  const e = held(t, banco, { vezes: 2, ciclo: { entregarCard: async () => { opening = true; await pr.p; return { pr: "https://github.com/acme/x/pull/1" }; } }, qa: (o, n) => (n > 1 ? QA_OK(o) : undefined) });
  const [x] = await e.cards(1, { etapa: "qa" }), [a] = await e.cards(1, { nivel: "rapida" }), writing = await e.writers(3);
  await e.chegar([x]); await ate(() => e.qas.has(x.numero));
  await e.chegar([a], 1);
  for (let i = 2; i < 6; i++) await e.m.esteira.tique(T0 + i * MIN);
  assert.deepEqual(live(e, writing), [true, true, true]);
  await e.acabar(a); await ate(() => opening);
  // QA ended without its report: the server reopens it in the same place.
  const first = e.qas.get(x.numero); first.abrir();
  await ate(() => e.qas.get(x.numero) !== first);
  assert.deepEqual([(await e.m.ler(x)).estado, (await e.m.tipos(x, "travou")).length], ["fazendo", 0]);
  pr.abrir();
  await e.close(x, a, ...writing);
});

comBanco("QA only gets the turn with a claude slot free, and gets it as soon as the chat closes", async (t, banco) => {
  const vagas = criarVagas({ maximo: 6 }), e = held(t, banco, { vagas }), release = await e.vez.pedir(99999), [q] = await e.cards(1, { etapa: "qa" }), writing = await e.writers(2);
  await e.chegar([q]);
  await e.m.esteira.tique(T0 + MIN); await e.m.esteira.tique(T0 + 2 * MIN);
  await ate(() => e.m.chamadas.length === 2);
  const others = Array.from({ length: 4 }, () => vagas.tentar());
  release();
  assert.equal(e.espera(q), "lugar");
  const session = await e.vez.pedir(writing[0].numero); session();
  others[0]();
  await ate(() => e.qas.has(q.numero), 900);
  for (const f of others.slice(1)) f();
  await e.close(q, ...writing);
});

comBanco("with a QA waiting for the turn, the two sides of a review do not take the slots of the chat and the owner", async (t, banco) => {
  const vagas = criarVagas({ maximo: 6 }), sides = [], side = async () => { const p = portao(); sides.push(p); await p.p; return fala("## Findings\nNone.\n"); };
  const e = held(t, banco, { vagas, etapas: { qa: true, review: true, seguranca: true }, rodar: { review: side, seguranca: side } }), release = await e.vez.pedir(99999);
  const [q] = await e.cards(1, { etapa: "qa", nivel: "normal" });
  for (const tipo of ["review", "seguranca"]) await evento(banco, q.numero, tipo, { achados: [], commit: "a000001" });
  await e.chegar([q]);
  const writing = await e.writers(2), [r] = await e.cards(1, { etapa: "review", nivel: "cuidadosa" });
  await evento(banco, r.numero, "checagem", { ok: true, saida: "", assinatura: "", cabeca: "a000001", mudou: true });
  for (let i = 1; i < 5; i++) await e.m.esteira.tique(T0 + i * MIN);
  await ate(() => sides.length > 0);
  release();
  await ate(() => e.qas.has(q.numero));
  assert.deepEqual([sides.length, vagas.livres()], [1, 2]);
  const fim = setInterval(() => sides.forEach((p) => p.abrir()), 20);
  await e.close(q, r, ...writing); clearInterval(fim);
});

comBanco("a card back in the queue after its tests keeps its files: who waited for them does not go first", async (t, banco) => {
  const e = held(t, banco, { etapas: { qa: false, seguranca: false } }), [a] = await e.cards(1), writing = await e.writers(4);
  const [same] = await e.cards(1);
  writeFileSync(join(e.m.raiz, "estado", "esteira", String(same.numero), "spec.md"), e.m.arquivo(a, "spec.md"));
  await e.m.esteira.reordenar?.({ numero: same.numero, antes: a.numero }).catch(() => {});
  await e.chegar([a]);
  for (let i = 1; i < 5; i++) await e.m.esteira.tique(T0 + i * MIN);
  await ate(() => e.m.chamadas.length === 5);
  await banco.consultar("update esteira_cards set ordem = 0 where numero = $1", [same.numero]);
  await e.acabar(a);
  await ate(async () => { const c = await e.m.ler(a); return c.estado === "na-fila" && c.etapa === "review"; });
  e.finish(writing[0]);
  await ate(() => e.vez.situacao(writing[0].numero) !== null);
  await e.m.esteira.tique(T0 + 8 * MIN);
  assert.equal(e.m.esteira.vivo(same.numero), false);
  await ate(async () => (await e.m.ler(a)).estado === "pr-pronta");
  await e.close(same, ...writing);
});

// Every slot is taken, a QA waits only for one, and `first` closes a stage it has to reopen: QA takes the slot in between.
async function reopenWithoutSlot(t, banco, { etapa, extra }) {
  const vagas = criarVagas({ maximo: 6 }), e = held(t, banco, { vagas, vezes: 2, medida: { ...GB16 }, ...extra }), release = await e.vez.pedir(99999);
  const [first] = etapa === "qa" ? await e.cards(1, { etapa: "qa" }) : await e.writers(1);
  if (etapa === "qa") { await e.chegar([first]); await ate(() => e.qas.has(first.numero)); }
  else { await e.m.esteira.tique(T0); await ate(() => e.m.chamadas.length === 1); }
  const [q] = await e.cards(1, { etapa: "qa" }), other = etapa === "qa" ? null : await e.vez.pedir(99998);
  await e.m.esteira.tique(T0 + MIN); await ate(() => e.vez.situacao(q.numero) !== null);
  const chats = Array.from({ length: 5 }, () => vagas.tentar());
  release(); other?.();
  await ate(() => e.espera(q) === "lugar");
  return { e, first, q, chats };
}

for (const etapa of ["dev", "qa"]) comBanco(`${etapa} that has to reopen its session with every claude slot taken waits in the queue, and resumes with the same notice`, async (t, banco) => {
  let unchanged = true;
  const { e, first, q, chats } = await reopenWithoutSlot(t, banco, { etapa, extra: {
    ciclo: { commitarCard: async () => { const mudou = !unchanged; unchanged = false; return { mudou }; } }, qa: (o, n) => (n > 1 ? QA_OK(o) : undefined) } });
  if (etapa === "qa") e.qas.get(first.numero).abrir(); else e.finish(first);
  await ate(() => e.qas.has(q.numero));
  await ate(async () => (await e.m.ler(first)).estado !== "fazendo");
  const c = await e.m.ler(first);
  assert.deepEqual([c.estado, c.etapa, c.retomar], ["na-fila", etapa, true]);
  assert.equal((await e.m.tipos(first, "travou")).length, 0);
  for (const f of chats) f();
  for (let i = 2; i < 5; i++) await e.m.esteira.tique(T0 + i * MIN);
  const calls = () => e.m.chamadas.filter((o) => o.card.numero === first.numero && o.etapa === etapa);
  e.qas.get(q.numero).abrir();
  await ate(() => calls().length === 2);
  assert.match(calls()[1].texto, etapa === "qa" ? /a etapa ainda não fechou/ : /nenhum arquivo do código mudou/);
  await e.close(first, q);
});

comBanco("a card that cannot run now, for its account's limit, does not hold the files of its next check", async (t, banco) => {
  const e = held(t, banco, { etapas: { qa: false, seguranca: false } });
  const [a] = await e.cards(1, { etapa: "review", retomarEm: new Date(T0 + 3 * 24 * 60 * MIN), motivo: "limite da conta pessoal" }), [b] = await e.writers(1);
  writeFileSync(join(e.m.raiz, "estado", "esteira", String(b.numero), "spec.md"), e.m.arquivo(a, "spec.md"));
  await e.m.esteira.tique(T0);
  await ate(() => e.m.esteira.vivo(b.numero), 900);
  await e.close(a, b);
});

comBanco("a computer that takes 1 card, or was never measured: nothing runs beside it, not even while it tests", async (t, banco) => {
  for (const recursos of [async () => ({ ...FOLGA, total: 8 * GB }), async () => null]) {
    const e = comVez(t, banco, { recursos }), [a, b] = await e.cards(2);
    await e.chegar([a]);
    for (let i = 1; i < 4; i++) await e.m.esteira.tique(T0 + i * MIN);
    assert.deepEqual(live(e, [a, b]), [true, false]);
    await e.acabar(a);
    await ate(async () => (await e.m.ler(a)).estado === "pr-pronta" && !e.m.esteira.vivo(a.numero));
    await e.chegar([b], 5);
    await e.fim(b);
  }
});

comBanco("the handwritten cap counts who waits too", async (t, banco) => {
  for (const [processos, expected] of [[1, [true, false, false]], [2, [true, true, false]]]) {
    const e = comVez(t, banco, { freios: { processos } }), cs = await e.cards(3);
    await e.chegar(cs.slice(0, processos));
    for (let i = 3; i < 6; i++) await e.m.esteira.tique(T0 + i * MIN);
    assert.deepEqual(live(e, cs), expected, String(processos));
    await e.fim(...cs);
  }
});
