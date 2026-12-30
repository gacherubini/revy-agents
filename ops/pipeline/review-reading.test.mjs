// How the server reads a Review or Security report: real findings count, a line denying a block never blocks, and what the
// reviewer only checked is kept in the report but is never a finding. The fixtures are real reports of tasks 45, 48, 49 and 55.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerReview, lerSegurancaDoReview, pedidoDaEtapa, pronta } from "./stages.mjs";

const real = (nome) => readFileSync(new URL(`./fixtures/reviews/${nome}`, import.meta.url), "utf8");
const resumo = (achados) => achados.map((a) => [a.id, a.bloqueante]);
const secao = (...linhas) => ["## Findings", ...linhas, ""].join("\n");

test("real reports: task 55, 'No blocking findings' never blocks, only R1 and R2 stay, small, with the line for the owner", () => {
  for (const nome of ["55-review.md", "55-review-volta-0.md", "55-review-volta-0-2.md", "55-review-volta-0-3.md", "55-review-volta-1.md", "55-review-volta-1-2.md"]) {
    const { achados } = lerReview(real(nome));
    assert.deepEqual(resumo(achados), [["R1", false], ["R2", false]], nome);
    assert.ok(achados.every((a) => a.dono?.texto && a.dono.vale === false), nome);
    assert.ok(!/blocking|bloqueante|Checked against|No blocking/.test(achados.map((a) => `${a.texto} ${a.dono.motivo}`).join(" ")), nome);
  }
  for (const nome of ["55-seguranca.md", "55-seguranca-volta-0.md", "55-seguranca-volta-0-2.md"]) assert.deepEqual(lerReview(real(nome), "seguranca").achados, [], nome);
});
test("real reports: task 49 has no finding in the code review nor in its security section; the earlier blocking round still blocks", () => {
  assert.deepEqual(lerReview(real("49-review.md")).achados, []);
  assert.deepEqual(lerSegurancaDoReview(real("49-review.md")), []);
  assert.deepEqual(lerReview(real("49-seguranca.md"), "seguranca").achados, []);
  assert.deepEqual(resumo(lerReview(real("49-review-volta-1.md")).achados), [1, 2, 3, 4, 5].map((n) => [`R${n}`, true]));
});
test("real reports: task 45 gives only its own findings, with their text and owner line untouched by what was checked", () => {
  const [r1, ...resto] = lerReview(real("45-review.md")).achados;
  assert.deepEqual([r1.id, r1.bloqueante, r1.local, resto.length], ["R1", false, "site/server/version-check.mjs:95", 0]);
  assert.ok(r1.texto.endsWith("so the two messages disagree."), r1.texto);
  assert.equal(r1.dono.motivo, "It is a wording problem only: nothing is lost or blocked, and the update scripts already explain it correctly.");
  assert.deepEqual(resumo(lerReview(real("45-review-volta-0.md")).achados), [["R1", false], ["R2", false], ["R3", false]]);
  assert.ok(lerReview(real("45-review-volta-0.md")).achados[2].dono.motivo.endsWith("nobody is expected to take."));
  assert.deepEqual(lerReview(real("45-review-volta-0-2.md")).achados, []);
  for (const nome of ["45-seguranca.md", "45-seguranca-volta-0.md", "45-seguranca-volta-0-2.md"]) assert.deepEqual(lerReview(real(nome), "seguranca").achados, [], nome);
});
test("real reports: task 48 gives only R1 and R2, small", () => {
  const { achados } = lerReview(real("48-review.md"));
  assert.deepEqual(resumo(achados), [["R1", false], ["R2", false]]);
  assert.equal(achados[1].dono.motivo, "It is a limit of GitHub, and the final result is the one you want.");
  assert.deepEqual(lerReview(real("48-seguranca.md"), "seguranca").achados, []);
});

const NEGAM = [
  "No blocking findings. The change matches the spec, so it's good to merge.", "Nothing blocking.", "Not blocking.", "no blocking issues",
  "Both earlier findings are still open and still non-blocking.", "Nothing else is blocking.", "This isn't blocking anything.",
  "sem achados bloqueantes", "nada bloqueante", "Não há achado bloqueante. A mudança bate com o spec e pode ser mesclada.", "isto não bloqueia",
  "Os dois achados anteriores seguem abertos e não bloqueantes.", "nenhum achado bloqueante",
];
test("a line denying a block, in English or Portuguese, never becomes a blocking finding, wherever it is in the section", () => {
  for (const frase of NEGAM) {
    for (const txt of [secao(frase), secao(`- ${frase}`), secao("- R1 [non-blocking] a.mjs:1 — naming", frase), secao("- R1 [non-blocking] a.mjs:1 — naming", `- ${frase}`), secao("None.", frase)]) {
      const { achados } = lerReview(txt);
      assert.ok(achados.every((a) => !a.bloqueante), `${frase}\n${txt}`);
      assert.ok(achados.length <= 1, `${frase}\n${txt}`);
    }
    assert.equal(lerSegurancaDoReview(`## Findings\nNone.\n\n## Security findings\n${frase}\n`).filter((a) => a.bloqueante).length, 0, frase);
  }
});
test("a line that really says something blocks still blocks, out of format, in any language and next to a denial", () => {
  const bloqueia = (txt, etapa) => lerReview(txt, etapa).achados.filter((a) => a.bloqueante).length;
  for (const linha of ["- R1 blocking: the new route skips the owner check", "- this one is blocking the merge", "this breaks login, blocking", "- isto bloqueia o envio",
    "No blocking findings in the UI, but R3 is blocking", "Este é bloqueante: o total sai errado"]) {
    assert.equal(bloqueia(secao(linha)), 1, linha);
    assert.equal(bloqueia(secao("None.", linha)), 1, `depois de None.: ${linha}`);
    assert.equal(bloqueia(secao("- R1 [non-blocking] a.mjs:1 — naming", "Checked against the spec:", "- tests pass", linha)), 1, `no relato: ${linha}`);
    assert.equal(bloqueia(secao(linha), "seguranca"), 1, `segurança: ${linha}`);
    assert.equal(lerSegurancaDoReview(`## Findings\nNone.\n\n## Security findings\nNone.\n${linha}\n`).filter((a) => a.bloqueante).length, 1, `segurança pelo review: ${linha}`);
  }
});
test("real reports: task 57, a list under a line saying nothing blocks is what was checked, even when it talks about blocking", () => {
  assert.deepEqual(lerReview(real("57-seguranca-volta-2.md"), "seguranca").achados, []);
  assert.deepEqual(resumo(lerReview(real("57-review-volta-1.md")).achados), [["R1", false], ["R2", false]]);
});
test("real reports: task 57, after None. a paragraph saying it found nothing blocking opens what was checked", () => {
  assert.deepEqual(lerReview(real("57-seguranca-volta-3.md"), "seguranca").achados, []);
  const bloqueia = (...linhas) => lerReview(secao(...linhas)).achados.filter((a) => a.bloqueante).length;
  assert.equal(bloqueia("None.", "Conferi o código e não achei caminho bloqueante.", "- **Linha que bloqueia de verdade continua bloqueando.**"), 0);
  assert.equal(bloqueia("None.", "I checked the code and didn't find anything blocking.", "- a line that blocks is still read as blocking"), 0);
  assert.equal(bloqueia("None.", "Não achei caminho bloqueante.", "- R3 blocking: the route skips the owner check"), 1);
  assert.equal(bloqueia("None.", "Não achei caminho bloqueante.", "- tests pass", "But this one is blocking the merge"), 1);
  assert.equal(bloqueia("Não achei caminho bloqueante.", "- this one is blocking the merge"), 1, "without None. the paragraph opens nothing");
});
test("after None. and a sentence finding nothing blocking, an item saying a concrete thing blocks still blocks, without a number", () => {
  const bloqueia = (...linhas) => lerReview(secao(...linhas)).achados.filter((a) => a.bloqueante).length;
  assert.equal(bloqueia("None.", "I found nothing blocking.", "- This one is blocking, it leaks the password"), 1);
  assert.equal(bloqueia("None.", "Não achei nada bloqueante.", "- Este é bloqueante: vaza a senha"), 1);
  assert.equal(bloqueia("None.", "Checked, nothing blocking:", "- This one is blocking, it leaks the password"), 1);
  assert.equal(lerReview(secao("None.", "I found nothing blocking.", "- This one is blocking, it leaks the password"), "seguranca").achados.filter((a) => a.bloqueante).length, 1);
});
test("after None. and a sentence denying a finding, an item saying it blocks still blocks even with a common word (still, test, line, item)", () => {
  const bloqueia = (...linhas) => lerReview(secao(...linhas)).achados.filter((a) => a.bloqueante).length;
  for (const item of ["- This one is blocking: the login still accepts any password", "- The test endpoint is blocking: it leaks the password",
    "- This line is blocking: the token goes to the log", "- One item is blocking: the export skips the owner check", "- Este teste é bloqueante: a rota vaza a senha"]) {
    assert.equal(bloqueia("None.", "I found nothing blocking.", item), 1, item);
    assert.equal(bloqueia("None.", "The earlier report had no open findings.", item), 1, item);
    assert.equal(bloqueia("None.", "Checked, nothing blocking:", item), 1, item);
  }
  assert.equal(bloqueia("- If the reviewer doesn't confirm a blocking finding, the card goes on"), 0);
  assert.equal(bloqueia("- Se o revisor não confirma um achado bloqueante, a tarefa segue"), 0);
});
test("real reports: task 57, a sentence about a line that denies blocking (negue bloqueio) is not a block", () => {
  assert.deepEqual(lerReview(real("57-seguranca-volta-4.md"), "seguranca").achados, []);
  const bloqueia = (...linhas) => lerReview(secao(...linhas)).achados.filter((a) => a.bloqueante).length;
  assert.equal(bloqueia("Uma linha que negue bloqueio abre o conferido."), 0);
  assert.equal(bloqueia("A line that denies blocking opens what was checked."), 0);
  assert.equal(bloqueia("None.", "Uma linha que negue bloqueio abre o conferido.", "- R3 blocking: the route skips the owner check"), 1);
  assert.equal(bloqueia("Não negue: isto bloqueia o merge."), 1);
});
test("real reports: task 57, after None. a paragraph saying there is no finding opens what was checked", () => {
  assert.deepEqual(lerReview(real("57-seguranca-volta-5.md"), "seguranca").achados, []);
  const bloqueia = (...linhas) => lerReview(secao(...linhas)).achados.filter((a) => a.bloqueante).length;
  assert.equal(bloqueia("None.", "O relatório anterior não tinha achado aberto.", "- **Bloqueio de verdade continua bloqueando.** Os testes cobrem."), 0);
  assert.equal(bloqueia("None.", "The earlier report had no open findings.", "- a line that blocks is still read as blocking"), 0);
  assert.equal(bloqueia("None.", "O diff não abre caminho de exploração.", "- isto continua sendo lido como bloqueante"), 0);
  assert.equal(bloqueia("None.", "O relatório anterior não tinha achado aberto.", "- R3 blocking: the route skips the owner check"), 1);
  assert.equal(bloqueia("None.", "The earlier report had no open findings.", "- tests pass", "But this one is blocking the merge"), 1);
  assert.equal(bloqueia("O relatório anterior não tinha achado aberto.", "- this one is blocking the merge"), 1, "without None. the paragraph opens nothing");
  assert.equal(bloqueia("None.", "Checked against the spec:", "- this one is blocking the merge"), 1);
});
test("under a line denying a block, an item with a number or weight that says it blocks still blocks, and so does a line after the list", () => {
  const bloqueia = (...linhas) => lerReview(secao(...linhas)).achados.filter((a) => a.bloqueante).length;
  assert.equal(bloqueia("None.", "Checked, nothing blocking:", "- a line that denies is read as blocking"), 0);
  assert.equal(bloqueia("None.", "Conferi e não encontrei nada bloqueante:", "- uma linha que nega e afirma continua sendo lida como bloqueante"), 0);
  assert.equal(bloqueia("None.", "Checked, nothing blocking:", "- R3 blocking: the route skips the owner check"), 1);
  assert.equal(bloqueia("None.", "Checked, nothing blocking:", "- [blocking] the route skips the owner check"), 1);
  assert.equal(bloqueia("None.", "Checked, nothing blocking:", "- tests pass", "But this one is blocking the merge"), 1);
  assert.equal(bloqueia("None.", "Checked against the spec:", "- this one is blocking the merge"), 1);
});
test("after None. and a denial, an item that says a concrete thing blocks still blocks (no common word hides it)", () => {
  const bloqueia = (...linhas) => lerReview(secao("None.", "I found nothing blocking.", ...linhas)).achados.filter((a) => a.bloqueante).length;
  for (const l of [
    "- This one is blocking, it leaks the password", "- This one is blocking: the login still accepts any password",
    "- The test endpoint is blocking: it leaks the password", "- Este erro continua bloqueando o login: a senha vaza",
    "- This counts as blocking: it leaks the password", "- Something blocks the export: no owner check", "- Algo bloqueia o envio: sem checagem do dono",
  ]) assert.equal(bloqueia(l), 1, l);
  assert.equal(bloqueia("- Tests: new cases cover the empty list"), 0);
});
test("a closing sentence denying a block, with no marker, stays out of the finding text and of its owner line", () => {
  const txt = secao("- R1 [non-blocking] a.mjs:1 — naming", "  For the owner [skip]: The name is odd. | Only code readers see it.", "No blocking findings. Good to merge.");
  const [r1, ...resto] = lerReview(txt).achados;
  assert.equal(resto.length, 0);
  assert.equal(r1.texto, "naming");
  assert.deepEqual(r1.dono, { texto: "The name is odd.", vale: false, motivo: "Only code readers see it." });
  const semDono = lerReview(secao("- R1 [non-blocking] a.mjs:1 — naming", "Nada bloqueante. Pode mesclar.")).achados;
  assert.equal(semDono[0].texto, "naming");
});
test("a bulleted line outside the format with no number, weight or block is a note, not a finding; with a number or weight it stays small", () => {
  assert.deepEqual(lerReview(secao("- Tests: new cases cover the empty list", "- Resolved: the old cap is gone")).achados, []);
  assert.deepEqual(lerReview(secao("None.", "- **R1:** resolvido", "- **R2:** também")).achados, []);
  assert.deepEqual(resumo(lerReview(secao("- R3 non-blocking — naming", "- R4 (Non-Blocking) a.mjs:3 — naming", "- [non-blocking] b.mjs:1 — tone")).achados), [["R3", false], ["R4", false], ["R5", false]]);
});
test("new format: nothing under ## Checked is a finding, not even a line saying blocking, and the saved report keeps it", () => {
  const txt = [
    "## Findings", "- R1 [non-blocking] a.mjs:1 — naming", "  For the owner [skip]: x | y",
    "## Security findings", "- S1 [blocking] b.mjs:2 — token in the log", "  For the owner [fix]: x | y",
    "## Checked", "- Tests: new cases cover the empty list", "- R2 blocking: was fixed", "this is blocking nothing now, it is blocking-free", "",
  ].join("\n");
  assert.deepEqual(resumo(lerReview(txt).achados), [["R1", false]]);
  assert.deepEqual(resumo(lerSegurancaDoReview(txt)), [["S1", true]]);
  const p = mkdtempSync(join(tmpdir(), "review-reading-"));
  writeFileSync(join(p, "review.md"), "## Checked\n- all good\n");
  assert.equal(pronta("review", p).ok, false, "only ## Checked does not close the stage");
  writeFileSync(join(p, "review.md"), txt);
  assert.equal(pronta("review", p).ok, true);
});
test("the reviewer prompt asks for ## Checked in the code review, the security review and the security done by the code review", () => {
  const card = { numero: 1, titulo: "x", nivel: "cuidadosa" };
  const pedido = (etapa, extras = {}) => pedidoDaEtapa({ card, etapa, pasta: "/p", mensagens: [], ...extras });
  for (const [etapa, extras] of [["review", { segurancaAParte: true }], ["seguranca", {}], ["review", { securityHere: true }]]) {
    const p = pedido(etapa, extras);
    assert.ok(p.includes("## Checked") && /nada (?:em|nela)[^.]*achado/i.test(p), `${etapa} ${JSON.stringify(extras)}`);
  }
  const comSeguranca = pedido("review", { securityHere: true });
  assert.ok(comSeguranca.includes("## Security findings") && comSeguranca.includes("depois da seção de segurança"), "Checked comes after the security section");
});
