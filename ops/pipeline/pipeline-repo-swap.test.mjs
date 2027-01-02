// A task changes repository before its code starts: same number, request and conversation, and the plan is made again in the new one.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eventos, mudar } from "./cards.mjs";
import { criarConfirmacoes } from "./confirmations.mjs";
import { anexosDoCard, pastaDeTrabalho } from "./folder.mjs";
import { PARADO_PELO_DONO, PERGUNTA_DO_REPO } from "./pipeline.mjs";
import { progressoDoCard } from "./progress.mjs";
import { holdForTasks, endWait } from "./task-waits.mjs";
import { S, SPEC, ate, comBanco, fala, montar, nunca, portao } from "../tests/pipeline-fixture.mjs";

const OLD = "acme/painel", NEW = "acme/minha-loja";
const marker = (o = {}) => `<!-- esteira ${JSON.stringify({ tipo: "feature", tamanho: "medio", tela: false, nivel: "normal", ...o })} -->\n`;
const folder = (m, c) => pastaDeTrabalho(m.raiz, c.numero);
const plan = (o, more) => { const d = o.extraDirs[0]; writeFileSync(join(d, "decisoes.md"), `# Plan for ${o.card.repo}\n\n${marker(more)}`); writeFileSync(join(d, "spec.md"), `${SPEC}\n${o.card.repo}\n`); return fala("ok"); };

// The Grill plans by the card's repository. `denied`: repositories GitHub refuses.
function mount(t, banco, { rodar = {}, ciclo = {}, denied = [], ...extra } = {}) {
  const released = [], synced = [];
  const m = montar(t, banco, { chat: true, etapas: { produto: false, design: false, review: false, qa: false, seguranca: false }, rodar: { grill: (o) => plan(o), dev: nunca, ...rodar },
    ciclo: { alcancaRepo: async (slug) => (denied.includes(slug) ? { ok: false, dica: "sem acesso" } : { ok: true, slug, permissao: "WRITE", arquivado: false }), releaseRepo: async (o) => { released.push(o.conversa); }, ...ciclo },
    sincronizar: async (o) => { synced.push(...o.apenas); return { status: "feito" }; }, ...extra });
  for (const [name, repo] of [["painel", OLD], ["loja", NEW]]) { mkdirSync(join(m.raiz, "Projects", name), { recursive: true }); writeFileSync(join(m.raiz, "Projects", name, "INSTRUCOES.md"), `# ${name}\n\nRepo: ${repo}\n`); }
  m.ask = (more = {}) => m.esteira.criarCard({ pessoa: "ana", agente: "dev", repo: OLD, pedido: "arruma o rodapé", origem: S(1), exigePlano: true, ...more });
  m.planned = async (more) => { const c = await m.ask(more); await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar"); await m.esteira.ocioso(); return m.ler(c); };
  m.swap = (c, repo = NEW, more = {}) => m.esteira.swapRepo({ numero: c.numero, repo, ...more });
  m.published = (c, project) => { try { return readdirSync(join(m.raiz, "Projects", project, "esteira")).filter((n) => n.startsWith(`${c.numero}-`)); } catch { return []; } };
  return Object.assign(m, { released, synced });
}
const swaps = async (m, c) => (await m.tipos(c, "repo-swapped"));
const refused = (p, pattern, status = 409) => assert.rejects(p, (e) => e.status === status && pattern.test(e.message));

for (const approved of [false, true]) {
  comBanco(`plan ${approved ? "approved, still in the queue" : "ready"}: the same task starts over in the new repository, and nothing of the old plan is left`, async (t, banco) => {
    const file = join(mkdtempSync(join(tmpdir(), "swap-")), "tela.png"); writeFileSync(file, "png");
    const m = mount(t, banco), c = await m.planned({ anexos: [file] }), d = folder(m, c);
    writeFileSync(join(d, "design.html"), "<p>old</p>"); writeFileSync(join(d, "design-volta-0.html"), "<p>older</p>"); mkdirSync(join(d, "telas")); writeFileSync(join(d, "telas", "a.png"), "x");
    assert.equal(m.published(c, "painel").length, 1);
    const conf = criarConfirmacoes({ raiz: m.raiz, banco, duvidaDe: async () => null, escrever: async () => { throw new Error("the old request must not be fulfilled"); } });
    const old = await conf.propor({ pessoa: "ana", agente: "dev", conversa: S(1), acao: "mudar", card: c.numero, dados: { texto: "faz azul", etapa: "produto" } });
    if (approved) await m.esteira.aprovar(c.numero);

    const bar = async (card) => progressoDoCard({ card, eventos: await eventos(banco, c.numero), ligadas: { grill: true, dev: true } }), was = (await bar(await m.ler(c))).pct;
    const now = await m.swap(c), { pct, frase } = await bar(now);
    assert.deepEqual([was > 0, pct >= was, frase], [true, true, "Entendendo o pedido"]);
    assert.deepEqual([now.numero, now.repo, now.projeto, now.pedido, now.titulo, now.conversa, now.origem, now.conta, now.modelo, now.esforco], [c.numero, NEW, "loja", c.pedido, c.titulo, c.conversa, c.origem, c.conta, c.modelo, c.esforco]);
    assert.deepEqual([now.estado, now.etapa, now.sessao, now.tipo, now.tamanho, now.tela, now.nivel, now.branch, now.exigePlano], ["grill", "grill", null, null, null, null, null, null, true]);
    assert.deepEqual(m.released, [c.conversa]);
    await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar"); await m.esteira.ocioso();
    assert.deepEqual(m.chamadas.map((x) => [x.etapa, x.card.repo, x.primeira]), [["grill", OLD, true], ["grill", NEW, true]]);
    assert.notEqual(m.chamadas[1].sessao, m.chamadas[0].sessao);
    assert.match(m.arquivo(c, "decisoes.md"), /Plan for acme\/minha-loja/);
    assert.deepEqual(readdirSync(d).sort(), ["anexos", "decisoes.md", "spec.md", ...(existsSync(join(d, "skills-do-motor")) ? ["skills-do-motor"] : [])].sort());
    assert.equal(anexosDoCard(m.raiz, c.numero).length, 1);
    assert.deepEqual([m.published(c, "painel"), m.published(c, "loja").length], [[], 1]);
    assert.ok(m.synced.some((p) => p.startsWith("Projects/painel/esteira/") && p.endsWith("/")), "the removal is committed too");

    await refused(conf.decidir({ pessoa: "ana", id: old.id, sim: true, conversa: S(1) }), /mudou/);
    await m.rodada();
    assert.equal(m.etapas().includes("dev"), false, "the old yes does not count");
    await m.esteira.aprovar(c.numero); await m.esteira.tique();
    await ate(() => m.etapas().includes("dev"));
    assert.equal(m.chamadas.at(-1).card.repo, NEW);
    await m.esteira.cancelar(c.numero);
  });
}

comBanco("the first stage hears that the repository changed and everything the owner wrote; the diary and the conversation say it too", async (t, banco) => {
  const asked = portao();
  const m = mount(t, banco, { rodar: { grill: async (o, n) => { if (n > 1) return plan(o); await o.aoPergunta({ id: "q1", perguntas: [{ question: "Qual cor?", options: [{ label: "Azul" }] }] }); asked.abrir(); await o.aoPergunta({ id: "q2", perguntas: [{ question: "Qual fonte?", options: [] }] }); return nunca(); } } });
  const c = await m.ask();
  await ate(async () => (await m.tipos(c, "pergunta")).length === 1);
  await m.esteira.responder({ numero: c.numero, id: "q1", respostas: { "Qual cor?": "Azul" } }); await asked.p;
  await m.esteira.mensagem({ numero: c.numero, texto: "sem mexer no cabeçalho" });
  await ate(async () => (await m.tipos(c, "pergunta")).length === 2);
  const before = Date.now();
  await m.swap(c);
  await ate(() => m.chamadas.length === 2); const text = m.chamadas[1].texto;
  for (const x of [OLD, NEW, "Azul", "sem mexer no cabeçalho", "arruma o rodapé"]) assert.ok(text.includes(x), x);
  assert.equal(text.includes("Qual fonte?"), false, "a question nobody answered is not something they wrote");
  const e = (await eventos(banco, c.numero)).filter((x) => x.tipo === "repo-swapped");
  assert.deepEqual(e.map((x) => x.dados), [{ from: OLD, to: NEW }]);
  assert.ok(Math.abs(new Date(e[0].quando) - before) < 60_000);
  assert.ok(m.conversa.some((x) => x.role === "assistant" && x.texto.includes(OLD) && x.texto.includes(NEW)));
  await refused(m.esteira.responder({ numero: c.numero, id: "q2", respostas: { "Qual fonte?": "Arial" } }), /já foi respondida/);
  await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar");
});

comBanco("a running stage is cut and waited for: what it writes while it closes does not get into the task", async (t, banco) => {
  let n = 0;
  const claudeCode = { rodarEtapa: async (o) => {
    m.chamadas.push(o);
    if (++n > 1) return plan(o);
    writeFileSync(join(o.extraDirs[0], "decisoes.md"), "half");
    await new Promise((ok) => { o.sinal.addEventListener("abort", ok, { once: true }); });
    await new Promise((ok) => { setTimeout(ok, 250); });
    plan(o); writeFileSync(join(o.extraDirs[0], "late.md"), "x");
    throw Object.assign(new Error("cancelado"), { cancelado: true });
  } };
  const m = mount(t, banco, { claudeCode }), c = await m.ask();
  await ate(() => n === 1);
  await m.swap(c);
  await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar");
  assert.match(m.arquivo(c, "decisoes.md"), /minha-loja/);
  assert.equal(existsSync(join(folder(m, c), "late.md")), false);
  assert.deepEqual((await m.tipos(c, "travou")), []);
});

comBanco("a stage that closes at the same moment does not publish the old plan nor move the task", async (t, banco) => {
  const busy = portao(), sent = portao(); let first = true;
  // Held after the Grill closed its plan and before that plan goes to the brain.
  const slow = { ...banco, consultar: async (sql, values) => { if (first && /insert into esteira_eventos/.test(sql) && values?.[1] === "nivel") { first = false; sent.abrir(); await busy.p; } return banco.consultar(sql, values); } };
  const m = mount(t, slow, { rodar: { grill: (o) => plan(o, { porque: "toca em pouco" }) } });
  const c = await m.ask(); await sent.p;
  setTimeout(busy.abrir, 500);
  await m.swap(c);
  await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar" && m.chamadas.length === 2); await m.esteira.ocioso();
  assert.deepEqual([(await m.ler(c)).repo, m.published(c, "painel"), m.published(c, "loja").length], [NEW, [], 1]);
});

comBanco("paused stays paused; one waiting for another task keeps waiting; stuck starts over; each begins in the new repository", async (t, banco) => {
  const m = mount(t, banco);
  const begins = async (c) => { await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar"); await m.esteira.ocioso(); assert.deepEqual([m.chamadas.at(-1).card.repo, m.chamadas.at(-1).primeira], [NEW, true]); };
  const paused = await m.planned(); await mudar(banco, paused.numero, { estado: "travou", etapa: "grill", motivo: PARADO_PELO_DONO, retomar: true });
  let c = await m.swap(paused); await m.rodada();
  assert.deepEqual([c.estado, c.motivo, c.repo, m.chamadas.length], ["travou", PARADO_PELO_DONO, NEW, 1]);
  await m.esteira.retomar({ numero: c.numero }); await begins(c);
  assert.match(m.chamadas.at(-1).texto, /acme\/painel/);

  const waits = await m.planned(), n = m.chamadas.length; await holdForTasks(banco, waits, [paused.numero]);
  const held = await m.ler(waits); c = await m.swap(waits); await m.rodada();
  assert.deepEqual([c.estado, c.etapa, c.motivo, String(c.retomarEm), c.repo, m.chamadas.length], ["na-fila", "grill", held.motivo, String(held.retomarEm), NEW, n]);
  await endWait(banco, c); await m.rodada(); await begins(c);

  const stuck = await m.planned(); await mudar(banco, stuck.numero, { estado: "travou", etapa: "grill", motivo: "caiu" });
  await m.swap(stuck); await begins(stuck);
});

comBanco("without a slot the change is done, and the first stage opens when there is one", async (t, banco) => {
  const open = portao();
  const m = mount(t, banco, { rodar: { grill: async (o) => { if (o.card.pedido.includes("outra")) await open.p; return plan(o); } } });
  const c = await m.planned(), other = await m.ask({ pedido: "outra coisa" });
  await ate(() => m.chamadas.length === 2);
  const now = await m.swap(c); await m.esteira.tique();
  assert.deepEqual([now.repo, (await m.ler(c)).estado, m.chamadas.length], [NEW, "grill", 2]);
  open.abrir();
  await ate(async () => (await m.ler(c)).estado === "spec-para-aprovar" && (await m.ler(other)).estado === "spec-para-aprovar");
  assert.equal(m.chamadas.at(-1).card.repo, NEW);
});

comBanco("the mode: the team's is chosen again, the owner's stays, and quick chosen on screen goes on without the approval", async (t, banco) => {
  const m = mount(t, banco, { rodar: { grill: (o, n) => plan(o, n % 2 ? { nivel: "cuidadosa" } : { nivel: "normal" }) } });
  const done = async (c) => { await ate(async () => ["spec-para-aprovar", "na-fila", "fazendo"].includes((await m.ler(c)).estado)); await m.esteira.ocioso(); return m.ler(c); };
  const team = await m.planned(); assert.equal(team.nivel, "cuidadosa");
  await m.swap(team); assert.equal((await done(team)).nivel, "normal");

  const asked = await m.planned({ nivel: "cuidadosa" }); await m.esteira.aprovar(asked.numero);
  await m.swap(asked); const again = await done(asked);
  assert.deepEqual([again.nivel, again.estado, again.exigePlano], ["cuidadosa", "spec-para-aprovar", true]);
  const picked = await m.planned(); await m.esteira.trocarNivel({ numero: picked.numero, nivel: "rapida" });
  let c = await m.swap(picked); assert.deepEqual([c.nivel, c.exigePlano], ["rapida", false]);
  assert.equal((await done(picked)).etapa, "dev");

  // Approved, then quick: no new approval is asked, and what was approved was the old project's instructions.
  await m.esteira.cancelar(picked.numero);
  const both = await m.planned(); await m.esteira.aprovar(both.numero); await m.esteira.trocarNivel({ numero: both.numero, nivel: "rapida" });
  await m.swap(both); await done(both); await m.esteira.tique();
  await ate(() => m.chamadas.some((x) => x.etapa === "dev" && x.card.numero === both.numero && x.card.repo === NEW));
  const dev = m.chamadas.findLast((x) => x.card.numero === both.numero).texto;
  assert.deepEqual([dev.includes(join("Projects", "loja", "INSTRUCOES.md")), dev.includes("instrucoes-aprovadas.md")], [true, false]);
});

comBanco("refused, and the task stays exactly as it was", async (t, banco) => {
  const m = mount(t, banco, { denied: ["acme/secreto"] }), c = await m.planned(), d = folder(m, c);
  const same = async (card, run) => { const [a, ea, fa] = [await m.ler(card), (await eventos(banco, card.numero)).length, readdirSync(folder(m, card))]; await run(); assert.deepEqual([await m.ler(card), (await eventos(banco, card.numero)).length, readdirSync(folder(m, card))], [a, ea, fa]); };
  await same(c, () => refused(m.swap(c, "acme/secreto"), /sem acesso/, 400));
  await same(c, () => refused(m.swap(c, "minha loja"), /dono\/nome/, 400));
  await same(c, () => refused(m.swap(c, "Acme/Painel"), /já está no repo/));
  await same(c, () => refused(m.swap(c, NEW, { pessoa: "bia" }), /não encontrado/, 404));
  const noRepo = await m.ask({ repo: null, pedido: "arruma isso" });
  await same(noRepo, () => refused(m.swap(noRepo), /Responda/));
  assert.equal((await m.tipos(noRepo, "pergunta"))[0].perguntas[0].question, PERGUNTA_DO_REPO);
  const issue = await m.planned({ origem: null, marca: { issue: `${OLD}#4` } });
  await same(issue, () => refused(m.swap(issue), /issue/));
  for (const estado of ["feito", "cancelado"]) { const over = await m.planned(); await mudar(banco, over.numero, { estado }); await same(over, () => refused(m.swap(over), /já terminou/)); }
  assert.deepEqual([m.released, existsSync(join(d, "spec.md"))], [[], true]);
});

comBanco("once the code started it is refused, also paused or with a PR; a worktree git does not let go of refuses too", async (t, banco) => {
  const m = mount(t, banco), c = await m.planned();
  await m.esteira.aprovar(c.numero); await m.esteira.tique(); await ate(async () => (await m.tipos(c, "etapa")).some((e) => e.etapa === "dev"));
  await refused(m.swap(c), /já começou/);
  await m.esteira.parar(c.numero); await m.esteira.ocioso();
  await refused(m.swap(c), /já começou/);
  await mudar(banco, c.numero, { estado: "pr-pronta", pr: "https://github.com/acme/painel/pull/1" });
  await refused(m.swap(c), /já começou/);
  assert.deepEqual([(await m.ler(c)).repo, await swaps(m, c), existsSync(join(folder(m, c), "spec.md"))], [OLD, [], true]);

  const held = mount(t, banco, { ciclo: { releaseRepo: async () => { throw new Error("git"); } } }), x = await held.planned();
  await assert.rejects(held.swap(x));
  const after = await held.ler(x);
  assert.deepEqual([after.repo, after.estado, existsSync(join(folder(held, x), "spec.md"))], [OLD, "spec-para-aprovar", true]);
  await held.esteira.aprovar(x.numero);
});

comBanco("approve and change together: one wins, and the Dev never starts with the old plan in the new repository", async (t, banco) => {
  const m = mount(t, banco);
  for (const order of [["aprovar", "swap"], ["swap", "aprovar"], ["swap", "swap"]]) {
    const c = await m.planned(), from = m.chamadas.length;
    const act = { aprovar: () => m.esteira.aprovar(c.numero), swap: () => m.swap(c) };
    const r = await Promise.allSettled(order.map((n) => act[n]()));
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1, String(order));
    assert.equal(r.find((x) => x.status === "rejected").reason.status, 409);
    const swapped = (await m.ler(c)).repo === NEW;
    assert.equal((await swaps(m, c)).length, swapped ? 1 : 0);
    await m.esteira.tique();
    await ate(async () => (await m.ler(c)).estado === (swapped ? "spec-para-aprovar" : "fazendo"));
    const opened = m.chamadas.slice(from).filter((x) => x.card.numero === c.numero);
    await ate(() => opened.length || m.chamadas.length > from);
    assert.deepEqual(m.chamadas.slice(from).map((x) => [x.etapa, x.card.repo]), [swapped ? ["grill", NEW] : ["dev", OLD]]);
    await m.esteira.cancelar(c.numero); await m.esteira.ocioso();
  }
});
