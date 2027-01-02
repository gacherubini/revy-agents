import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { coletorDeFalhas, rodarChecagem } from "./check.mjs";
import { arquivosQueFalharam, comandoParaRepetir, falhaSoDaBase, falhasDaSaida, mesmoArquivo, newFailures, passouNaRepeticao, rodarNaBase, testesQueFalharam } from "./base.mjs";

test("testesQueFalharam reads TAP and spec, without duplicate", () => {
  assert.deepEqual(testesQueFalharam("not ok 3 - salva o agente\n✖ abre a tela (12ms)"), ["salva o agente", "abre a tela"]);
  assert.deepEqual(testesQueFalharam("not ok 1 - a\nnot ok 2 - a"), ["a"]);
});

const CAIU = (nomes, extra = {}) => ({ ok: false, comando: "node --test a.test.mjs b.test.mjs", saida: "", linhasDeFalha: `${nomes.map((n) => `test at /wt/b.test.mjs:1:1\n✖ ${n} (3ms)`).join("\n")}\nℹ fail ${nomes.length}`, ...extra });
test("comandoParaRepetir: only failed tests, in their file, with nothing shell reads", () => {
  assert.deepEqual(comandoParaRepetir(CAIU(['a "fila" $(x) `y`'])), { comando: 'node --test --test-name-pattern="^a .fila. ..x. .y.$" b.test.mjs', nomes: ['a "fila" $(x) `y`'] });
  assert.equal(comandoParaRepetir(CAIU(["a", "b", "c"])).nomes.length, 3);
  assert.equal(comandoParaRepetir(CAIU(["a", "b", "c", "d"])), null, "muitas falhas não são azar");
  assert.equal(comandoParaRepetir(CAIU(["b.test.mjs"])), null, "o arquivo não carregou");
  assert.equal(comandoParaRepetir(CAIU(["a"], { fase: "preparo" })), null);
  assert.equal(comandoParaRepetir(CAIU(["a"], { comando: "npm test" })), null);
  assert.equal(comandoParaRepetir(CAIU(["a"], { linhasDeFalha: "test at b.test.mjs:1:1\n✖ a (1ms)\nℹ fail 2" })), null, "falta falha na saída");
  assert.equal(comandoParaRepetir({ ok: false, saida: "tempo esgotado", comando: "node --test b.test.mjs" }), null);
});

test("pytest retry: use exact node IDs and confirm each actually passed", () => {
  const command = "uv run --no-sync python -m pytest";
  const report = (ids, summary = `=== ${ids.length} failed, 2 passed in 0.05s ===`) => ({
    ok: false, codigo: 1, comando: command, linhasDeFalha:
      [...ids.map((id) => `FAILED ${id} - AssertionError: assert False`), summary].join("\n")
  });
  const one = "tests/test_queue.py::TestQueue::test_retry[small]";
  const two = "tests/test_other.py::test_retry";
  const retry = comandoParaRepetir(report([one, two]));
  assert.deepEqual(retry, {
    comando: `${command} -v -- "${one}" "${two}"`, nomes: [one, two], runner: "pytest",
  });
  const passed = { ok: true, saida: `${one} PASSED [ 50%]\n${two} PASSED [100%]\n=== 2 passed in 0.03s ===` };
  assert.equal(passouNaRepeticao(passed, retry.nomes, retry.runner), true);
  assert.equal(passouNaRepeticao({ ...passed, saida: passed.saida.replace("PASSED [100%]", "SKIPPED [100%]") }, retry.nomes, retry.runner), false);
  assert.equal(passouNaRepeticao({ ...passed, saida: "=== 2 passed in 0.03s ===" }, retry.nomes, retry.runner), false);
  assert.equal(passouNaRepeticao({ ...passed, ok: false }, retry.nomes, retry.runner), false);
  assert.equal(comandoParaRepetir(report([one], "=== 2 failed in 0.05s ===")), null);
  assert.equal(comandoParaRepetir(report([one], "")), null);
  assert.equal(comandoParaRepetir(report([one], "=== 1 failed, 1 error in 0.05s ===")), null);
  assert.equal(comandoParaRepetir(report([one, two, "test_a.py::test_a", "test_b.py::test_b"])), null);
  assert.equal(comandoParaRepetir(report(["test_x.py::test_x[$(id)]"])), null);
  assert.equal(comandoParaRepetir({ ...report([one]), codigo: 2 }), null);
  assert.equal(comandoParaRepetir({ ...report([one]), comando: "pytest && echo ok" }), null);
  for (const launcher of ["pytest", "python -m pytest", ".venv/bin/python -m pytest", ".venv\\Scripts\\python -m pytest", "poetry run python -m pytest", "pipenv run python -m pytest", "uv run --no-sync --with pytest python -m pytest"]) {
    assert.equal(comandoParaRepetir({ ...report([one]), comando: launcher }).comando, `${launcher} -v -- "${one}"`);
  }
});

test("real repeat: sometimes-failing passes second time, always-failing does not, and empty filter does not count", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "repete-")); t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  writeFileSync(join(cwd, "b.test.mjs"), `import test from "node:test"; import { existsSync, writeFileSync } from "node:fs";
test('na hora: ganha "Na fila" (390, $x)', () => { if (!existsSync("ja")) { writeFileSync("ja", ""); throw new Error("azar"); } });
test("sempre", () => { if (process.env.QUEBRA) throw new Error("bug"); });`);
  const rodar = (comando, ambiente) => rodarChecagem({ cwd, checagem: comando, ambiente });
  const um = { comando: "node --test b.test.mjs", ...(await rodar("node --test b.test.mjs")) };
  const de = comandoParaRepetir(um);
  assert.deepEqual(de.nomes, ['na hora: ganha "Na fila" (390, $x)']);
  assert.equal(passouNaRepeticao(await rodar(de.comando), de.nomes), true);
  const dois = { comando: "node --test b.test.mjs", ...(await rodar("node --test b.test.mjs", { QUEBRA: "1" })) }, outro = comandoParaRepetir(dois);
  assert.equal(passouNaRepeticao(await rodar(outro.comando, { QUEBRA: "1" }), outro.nomes), false);
  assert.equal(passouNaRepeticao(await rodar('node --test --test-name-pattern="^nada$" b.test.mjs'), ["nada"]), false);
});

test("newFailures: what fails in the card and not on the base; null when the two cannot be compared", () => {
  const base = { ok: false, saida: "not ok 1 - a\nnot ok 2 - b" };
  assert.deepEqual(newFailures({ saida: "not ok 1 - a\nnot ok 2 - c" }, base), ["c"]);
  assert.deepEqual(newFailures({ saida: "not ok 1 - a" }, base), []);
  for (const saida of ["Error: boom", "", "not ok 1 - a\n# fail 2"]) assert.equal(newFailures({ saida }, base), null, saida);
  assert.equal(newFailures({ saida: "not ok 1 - a" }, { ok: false, saida: "Error: boom" }), null);
});

test("falhaSoDaBase", () => {
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a" }, { ok: false, saida: "not ok 1 - a\nnot ok 2 - b" }), true);
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - c" }, { ok: false, saida: "not ok 1 - a" }), false);
  assert.equal(falhaSoDaBase({ saida: "x", assinatura: "tempo esgotado" }, { ok: false, saida: "tempo esgotado", assinatura: "tempo esgotado" }), false, "sem nomes não há desculpa");
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a" }, null), false);
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a" }, { ok: true, saida: "" }), false);
});

test("rodarNaBase removes test not existing on base, removes worktree and uses cache", async (t) => {
  const repo = mkdtempSync(join(tmpdir(), "basegit-")); t.after(() => rmSync(repo, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const g = (...a) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
  g("init", "-q"); g("config", "user.email", "a@b.c"); g("config", "user.name", "t");
  writeFileSync(join(repo, "a.test.mjs"), "");
  g("add", "."); g("commit", "-qm", "base");
  const vistos = [];
  const rodar = async (o) => { vistos.push(o); assert.ok(existsSync(o.cwd)); return { ok: false, saida: "not ok 1 - a", assinatura: "s" }; };
  const comando = "node --test a.test.mjs novo.test.mjs";
  const r = await rodarNaBase({ repoDir: repo, ref: "HEAD", comando, preparo: "npm ci", rodar });
  assert.deepEqual(r, { ok: false, saida: "not ok 1 - a", assinatura: "s", fase: undefined });
  assert.equal(vistos[0].checagem, "node --test a.test.mjs");
  assert.equal(vistos[0].preparo, "npm ci");
  assert.equal(existsSync(vistos[0].cwd), false);
  await rodarNaBase({ repoDir: repo, ref: "HEAD", comando, preparo: "npm ci", rodar });
  assert.equal(vistos.length, 1, "segunda chamada vem do cache");
  assert.equal(await rodarNaBase({ repoDir: join(repo, "nada"), ref: "HEAD", comando, rodar }), null);
});

test("without test names no excuse: equal signature, broken preparation or output without 'not ok'", () => {
  const npm = { ok: false, saida: "npm ERR! network", assinatura: "n", fase: "preparo" };
  assert.equal(falhaSoDaBase({ saida: "npm ERR! network", assinatura: "n", fase: "preparo" }, npm), false);
  assert.equal(falhaSoDaBase({ saida: "boom", assinatura: "s", fase: "checagem" }, { ok: false, saida: "boom", assinatura: "s", fase: "checagem" }), false);
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a", fase: "preparo" }, { ok: false, saida: "not ok 1 - a" }), false);
});

test("time out on card or base is never excused", () => {
  const t = { saida: "tempo esgotado", assinatura: "tempo esgotado", fase: "checagem" };
  assert.equal(falhaSoDaBase(t, { ok: false, saida: "tempo esgotado", assinatura: "tempo esgotado" }), false);
  assert.equal(falhaSoDaBase(t, { ok: false, saida: "not ok 1 - a", assinatura: "x" }), false);
  // The output carries what had already run: a failure in it does not excuse what did not even get to run.
  const comSaida = { ok: false, saida: "# Subtest: a.test.mjs\n    not ok 1 - a\n# fail 1\ntempo esgotado", assinatura: "tempo esgotado", fase: "checagem", comando: "node --test a.test.mjs" };
  assert.equal(falhaSoDaBase(comSaida, { ok: false, saida: "not ok 1 - a", assinatura: "x" }), false);
  assert.equal(comandoParaRepetir(comSaida), null);
  assert.notEqual(comandoParaRepetir({ ...comSaida, assinatura: "x" }), null);
  const semMemoria = { ...comSaida, assinatura: "x", semMemoria: true };
  assert.equal(falhaSoDaBase(semMemoria, { ok: false, saida: comSaida.saida }), false);
  assert.equal(falhaSoDaBase({ ...comSaida, assinatura: "x" }, { ok: false, saida: comSaida.saida }), true);
  assert.equal(comandoParaRepetir(semMemoria), null);
});

test("partial failure: summary larger than names, or whole file broken, is not base-only", () => {
  const base = { ok: false, saida: "not ok 1 - a\nnot ok 2 - b\n# fail 2" };
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a\n# tests 3\n# fail 2" }, base), false, "TAP: 2 falhas, 1 nome");
  assert.equal(falhaSoDaBase({ saida: "✖ a (1ms)\nℹ fail 2" }, base), false, "spec");
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a\n# fail 1" }, base), true);
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - x.test.mjs\n# fail 1" }, { ok: false, saida: "not ok 1 - x.test.mjs" }), false);
  assert.equal(falhaSoDaBase({ saida: "Error: SyntaxError", codigo: 1 }, base), false, "código não-zero sem nomes");
});

test("compares by file and name when there is file; without file on one side, name only", () => {
  const tap = (arq, nome) => `# Subtest: ${arq}\n    not ok 1 - ${nome}\n`;
  assert.deepEqual(falhasDaSaida(tap("a.test.mjs", "x")), [{ arquivo: "a.test.mjs", nome: "x" }]);
  const spec = (arq, nome) => `✖ ${nome} (1ms)\ntest at ${arq}:3:1\n✖ ${nome} (1ms)\n`;
  assert.deepEqual(falhasDaSaida(spec("b.test.mjs", "x")), [{ arquivo: "b.test.mjs", nome: "x" }]);
  assert.equal(falhaSoDaBase({ saida: tap("a.test.mjs", "x") }, { ok: false, saida: tap("b.test.mjs", "x") }), false, "mesmo nome em outro arquivo");
  assert.equal(falhaSoDaBase({ saida: tap("a.test.mjs", "x") }, { ok: false, saida: tap("a.test.mjs", "x") }), true);
  assert.equal(falhaSoDaBase({ saida: tap("a.test.mjs", "x") }, { ok: false, saida: "not ok 1 - x" }), true, "sem arquivo na base");
});

function repoTmp(t) {
  const repo = mkdtempSync(join(tmpdir(), "basegit-")); t.after(() => rmSync(repo, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const g = (...a) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
  g("init", "-q"); g("config", "user.email", "a@b.c"); g("config", "user.name", "t");
  writeFileSync(join(repo, "a.test.mjs"), String(Math.random()));
  g("add", "."); g("commit", "-qm", "base");
  return repo;
}

test("rodarNaBase: only new test in command returns null and runs nothing", async (t) => {
  const repo = repoTmp(t);
  let chamou = 0;
  const r = await rodarNaBase({ repoDir: repo, ref: "HEAD", comando: "node --test so-novo.test.mjs", rodar: async () => { chamou++; return { ok: true, saida: "" }; } });
  assert.equal(r, null);
  assert.equal(chamou, 0);
});

test("rodarNaBase: 10 min cap and overrunning base becomes null", async (t) => {
  const repo = repoTmp(t);
  let visto;
  const r = await rodarNaBase({ repoDir: repo, ref: "HEAD", comando: "node --test a.test.mjs", rodar: async (o) => { visto = o; return { ok: false, saida: "not ok 1 - a", assinatura: "s", fase: "checagem" }; } });
  assert.equal(visto.tempoMs, 10 * 60_000);
  const repo2 = repoTmp(t);
  const lenta = await rodarNaBase({ repoDir: repo2, ref: "HEAD", comando: "node --test a.test.mjs", rodar: async () => ({ ok: false, saida: "tempo esgotado", assinatura: "tempo esgotado" }) });
  assert.equal(lenta, null);
});

test("rodarNaBase: a longer limit reaches the run, and never waits for one with a shorter limit", async (t) => {
  for (const arquivos of [[], ["a.test.mjs"]]) {
    const repo = repoTmp(t), limits = [];
    const rodar = async (o) => { limits.push(o.tempoMs); await new Promise((r) => setTimeout(r, 50)); return o.tempoMs > 11 * 60_000 ? { ok: false, saida: "not ok 1 - a", assinatura: "s" } : { ok: false, saida: "tempo esgotado", assinatura: "tempo esgotado" }; };
    const args = { repoDir: repo, ref: "HEAD", comando: "node --test a.test.mjs", rodar, arquivos };
    const [short, long] = await Promise.all([rodarNaBase(args), rodarNaBase({ ...args, tempoMs: 40 * 60_000 })]);
    assert.equal(short, null); assert.equal(long.ok, false);
    assert.deepEqual(limits.map((ms) => Math.ceil(ms / 60_000)).sort(), [10, 40]);
    await rodarNaBase({ ...args, tempoMs: 40 * 60_000 });
    assert.equal(limits.length, 2, "a finished one is still kept");
  }
});

test("rodarNaBase: equal simultaneous runs share one and worktree vanishes", async (t) => {
  const repo = repoTmp(t);
  let n = 0, pasta;
  const rodar = async (o) => { n++; pasta = o.cwd; await new Promise((r) => setTimeout(r, 50)); return { ok: false, saida: "not ok 1 - a", assinatura: "s" }; };
  const [x, y] = await Promise.all([1, 2].map(() => rodarNaBase({ repoDir: repo, ref: "HEAD", comando: "node --test a.test.mjs", rodar })));
  assert.equal(n, 1);
  assert.deepEqual(x, y);
  assert.equal(existsSync(pasta), false);
});

test("rodarNaBase: first card cancels, second still gets base; cancelled gets null at once", async (t) => {
  const repo = repoTmp(t);
  const sinais = []; let liberar;
  const porta = new Promise((r) => { liberar = r; });
  const rodar = async (o) => { sinais.push(o.sinal); await porta; return { ok: false, saida: "not ok 1 - a", assinatura: "s" }; };
  const um = new AbortController(), dois = new AbortController();
  const args = { repoDir: repo, ref: "HEAD", comando: "node --test a.test.mjs", rodar };
  const p1 = rodarNaBase({ ...args, sinal: um.signal });
  const p2 = rodarNaBase({ ...args, sinal: dois.signal });
  await new Promise((r) => setTimeout(r, 100));
  um.abort();
  assert.equal(await p1, null, "o cancelado sai sem esperar a base");
  liberar();
  assert.deepEqual(await p2, { ok: false, saida: "not ok 1 - a", assinatura: "s", fase: undefined });
  assert.equal(sinais.length, 1);
  assert.ok(sinais[0] !== um.signal && sinais[0] !== dois.signal && !sinais[0].aborted, "a execução compartilhada tem o sinal dela, que só cai sem ninguém esperando");
  // an already cancelled card does not even wait
  const tres = new AbortController(); tres.abort();
  assert.equal(await rodarNaBase({ ...args, sinal: tres.signal }), null);
});

test("TAP with several files: whole-file line leaves when failure inside; same failure on base excused", () => {
  const tap = (pasta) => `# Subtest: ${pasta}ops/a.test.mjs\n    # Subtest: soma\n    not ok 1 - soma\nnot ok 1 - ${pasta}ops/a.test.mjs\n# fail 2\n`;
  assert.deepEqual(falhasDaSaida(tap("")), [{ arquivo: "ops/a.test.mjs", nome: "soma" }]);
  assert.equal(falhaSoDaBase({ saida: tap("/srv/card/") }, { ok: false, saida: tap("/tmp/base-1/wt/") }), true, "caminhos absolutos de pastas diferentes");
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - ops/a.test.mjs\n# fail 1" }, { ok: false, saida: tap("") }), false, "arquivo que nem carregou");
});

test("mesmoArquivo: relative and absolute, different worktree folders; same name other folder no", () => {
  assert.equal(mesmoArquivo("ops/a.test.mjs", "/srv/wt/ops/a.test.mjs"), true);
  assert.equal(mesmoArquivo("C:\\wt\\ops\\a.test.mjs", "/tmp/base/wt/ops/a.test.mjs"), true);
  assert.equal(mesmoArquivo("ops/a.test.mjs", "site/a.test.mjs"), false);
});

test("falhaSoDaBase reads linhasDeFalha (whole output) when present: cut output start hides no failure", () => {
  const card = { saida: "✖ b (1ms)\nℹ fail 2", linhasDeFalha: "test at ops/a.test.mjs:1:1\n✖ a (2ms)\ntest at ops/b.test.mjs:1:1\n✖ b (1ms)\nℹ fail 2" };
  assert.equal(falhaSoDaBase(card, { ok: false, saida: "test at ops/b.test.mjs:1:1\n✖ b (3ms)" }), false, "a não falha na base");
  assert.equal(falhaSoDaBase(card, { ok: false, saida: "x", linhasDeFalha: "test at ops/a.test.mjs:1:1\n✖ a (9ms)\ntest at ops/b.test.mjs:9:1\n✖ b (3ms)" }), true, "tempo e linha diferentes não contam");
});

test("arquivosQueFalharam: only node --test command ones, by each failure's file", () => {
  const cmd = "node --test --test-concurrency=2 ops/a.test.mjs ops/b.test.mjs ops/c.test.mjs";
  const saida = "test at /srv/wt/ops/a.test.mjs:3:1\n✖ x (1ms)\nnot ok 2 - ops/c.test.mjs\n";
  assert.deepEqual(arquivosQueFalharam(saida, cmd), ["ops/a.test.mjs", "ops/c.test.mjs"]);
  assert.deepEqual(arquivosQueFalharam(saida, "npm test"), []);
  assert.deepEqual(arquivosQueFalharam("✖ x (1ms)", cmd), [], "sem arquivo na falha");
});

test("rodarNaBase with files: runs on base only failed ones, one at a time, prepare once, and keeps each", async (t) => {
  const repo = repoTmp(t);
  writeFileSync(join(repo, "b.test.mjs"), "");
  execFileSync("git", ["add", "."], { cwd: repo }); execFileSync("git", ["commit", "-qm", "b"], { cwd: repo });
  const vistos = [];
  const rodar = async (o) => { vistos.push({ checagem: o.checagem, preparo: o.preparo }); const a = o.checagem.split(" ").at(-1); return { ok: false, saida: `test at ${a}:1:1\n✖ velho ${a} (1ms)`, assinatura: "s", fase: "checagem" }; };
  const comando = "node --test --test-concurrency=2 a.test.mjs b.test.mjs novo.test.mjs";
  const r = await rodarNaBase({ repoDir: repo, ref: "HEAD", comando, preparo: "npm ci", rodar, arquivos: ["a.test.mjs", "novo.test.mjs"] });
  assert.deepEqual(vistos, [{ checagem: "node --test --test-concurrency=2 a.test.mjs", preparo: "npm ci" }]);
  assert.equal(r.ok, false);
  assert.deepEqual(testesQueFalharam(r.linhasDeFalha), ["velho a.test.mjs"]);
  // Again, with one more file: a comes from what was stored, only b runs.
  const r2 = await rodarNaBase({ repoDir: repo, ref: "HEAD", comando, preparo: "npm ci", rodar, arquivos: ["a.test.mjs", "b.test.mjs"] });
  assert.deepEqual(vistos.slice(1), [{ checagem: "node --test --test-concurrency=2 b.test.mjs", preparo: "npm ci" }]);
  assert.deepEqual(testesQueFalharam(r2.linhasDeFalha), ["velho a.test.mjs", "velho b.test.mjs"]);
  // Only a new file: nothing runs.
  assert.equal(await rodarNaBase({ repoDir: repo, ref: "HEAD", comando, preparo: "npm ci", rodar, arquivos: ["novo.test.mjs"] }), null);
  assert.equal(vistos.length, 2);
});

test("rodarNaBase with files: broken preparation on base stops queue and is no excuse; overrunning base not stored", async (t) => {
  const repo = repoTmp(t);
  let n = 0;
  const quebrado = async () => { n++; return { ok: false, saida: "npm ERR!", assinatura: "n", fase: "preparo" }; };
  const r = await rodarNaBase({ repoDir: repo, ref: "HEAD", comando: "node --test a.test.mjs", preparo: "npm ci", rodar: quebrado, arquivos: ["a.test.mjs"] });
  assert.equal(r.fase, "preparo");
  assert.equal(falhaSoDaBase({ saida: "not ok 1 - a" }, r), false);
  const repo2 = repoTmp(t);
  const lenta = async () => { n++; return { ok: false, saida: "tempo esgotado", assinatura: "tempo esgotado" }; };
  const args = { repoDir: repo2, ref: "HEAD", comando: "node --test a.test.mjs", rodar: lenta, arquivos: ["a.test.mjs"] };
  assert.equal(await rodarNaBase(args), null);
  assert.equal(await rodarNaBase(args), null);
  assert.equal(n, 3, "o estouro roda de novo na próxima");
});

// 21 Dec 2026: card 21 base went on 20 min after Stop. With nobody else waiting, the shared run stops: the test
// dies and the base worktree leaves. With the whole command and with files one at a time.
test("rodarNaBase: last card giving up stops base run; stopped result not cached", async (t) => {
  const repo = repoTmp(t);
  for (const arquivos of [[], ["a.test.mjs"]]) {
    const vistos = [];
    const rodar = (o) => new Promise((ok) => {
      vistos.push(o);
      o.sinal.addEventListener("abort", () => ok({ ok: false, saida: "checagem interrompida", assinatura: "checagem interrompida", interrompida: true }), { once: true });
    });
    const args = { repoDir: repo, ref: "HEAD", comando: `node --test a.test.mjs${arquivos.length ? "" : " "}`, rodar, arquivos };
    const um = new AbortController(), dois = new AbortController();
    const p1 = rodarNaBase({ ...args, sinal: um.signal }), p2 = rodarNaBase({ ...args, sinal: dois.signal });
    const ate = Date.now() + 5000;
    while (!vistos.length && Date.now() < ate) await new Promise((r) => setTimeout(r, 20));
    assert.equal(vistos.length, 1, "uma execução só para os dois");
    um.abort();
    assert.equal(await p1, null);
    assert.equal(vistos[0].sinal.aborted, false, "o segundo ainda espera");
    dois.abort();
    assert.equal(await p2, null);
    assert.equal(vistos[0].sinal.aborted, true, "ninguém espera: a base para");
    // The next failure runs the base again (the stopped one was not stored).
    const tres = new AbortController();
    const p3 = rodarNaBase({ ...args, sinal: tres.signal });
    const ate3 = Date.now() + 5000;
    while (vistos.length < 2 && Date.now() < ate3) await new Promise((r) => setTimeout(r, 20));
    assert.equal(vistos.length, 2);
    tres.abort(); assert.equal(await p3, null);
  }
});

test("repo with default branch master: fetches and compares with origin/master, not origin/main", async (t) => {
  const p = mkdtempSync(join(tmpdir(), "base-master-"));
  t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const g = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@x.invalid", "-c", "commit.gpgsign=false", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const origem = join(p, "origem"), clone = join(p, "clone");
  mkdirSync(origem); g(origem, "init", "-q", "-b", "master"); writeFileSync(join(origem, "a.test.mjs"), "1\n"); g(origem, "add", "-A"); g(origem, "commit", "-qm", "a");
  g(p, "clone", "-q", origem, clone);
  // master moves on GitHub after the clone: only its fetch shows the new commit.
  writeFileSync(join(origem, "a.test.mjs"), "2\n"); g(origem, "commit", "-qam", "b");
  let visto = null;
  const r = await rodarNaBase({ repoDir: clone, ref: "origin/master", comando: "npm test", buscar: true, rodar: async ({ cwd }) => { visto = readFileSync(join(cwd, "a.test.mjs"), "utf8").trim(); return { ok: false, saida: "not ok 1 - a", assinatura: "x" }; } });
  assert.equal(visto, "2"); assert.equal(r.ok, false);
});

// Output captured with Jest 30.2.0 (default reporter, one failing test and one passing).
test("Jest retry: one suite and complete counts, only the failed test runs", () => {
  const output = `FAIL ./queue.test.js
  queue
    ✕ retries one item (9 ms)
    ✓ keeps other items (1 ms)

  ● queue › retries one item

    Expected: true
    Received: false

      at Object.toBe (queue.test.js:3:111)

Test Suites: 1 failed, 1 total
Tests:       1 failed, 1 passed, 2 total
Snapshots:   0 total
Time:        0.532 s
Ran all test suites.`;
  const report = { ok: false, codigo: 1, comando: "npx --no-install jest", saida: output };
  const retry = comandoParaRepetir(report);
  assert.deepEqual(retry, { comando: 'npx --no-install jest --runInBand --json --testNamePattern="^queue retries one item$" --runTestsByPath "./queue.test.js"', nomes: ["queue retries one item"], runner: "jest" });
  assert.equal(comandoParaRepetir({ ...report, saida: output.split("Test Suites:")[0] }), null);
  assert.equal(comandoParaRepetir({ ...report, saida: output.replace("1 failed, 1 passed", "4 failed, 1 passed") }), null);
  assert.equal(comandoParaRepetir({ ...report, saida: output.replace("1 failed, 1 passed", "2 failed, 1 passed") }), null);
  assert.equal(comandoParaRepetir({ ...report, saida: output.replace("queue › retries one item", "queue › $(id)") }), null);
  assert.equal(comandoParaRepetir({ ...report, saida: output.replace("./queue.test.js", "../queue.test.js") }), null);
  assert.equal(comandoParaRepetir({ ...report, comando: "jest && echo ok" }), null);
  const result = { success: true, numFailedTests: 0, numPassedTests: 1, testResults: [{ assertionResults: [
    { status: "passed", fullName: "queue retries one item" }, { status: "pending", fullName: "queue keeps other items" },
  ] }] };
  assert.equal(passouNaRepeticao({ ok: true, saida: JSON.stringify(result) }, retry.nomes, retry.runner), true);
  result.testResults[0].assertionResults[0].status = "pending";
  assert.equal(passouNaRepeticao({ ok: true, saida: JSON.stringify(result) }, retry.nomes, retry.runner), false);
  assert.equal(passouNaRepeticao({ ok: true, saida: "Tests: 1 passed, 1 total" }, retry.nomes, retry.runner), false);
});

// What `go test ./...` of Go 1.26 prints, read by the same collector the check uses.
const goFailed = (saida, extra = {}) => {
  const lines = coletorDeFalhas(); lines.escrever(saida);
  return { ok: false, codigo: 1, comando: "go test ./...", saida, linhasDeFalha: lines.texto(), ...extra };
};
const GO_ONE = `ok  \texample.com/app/other\t0.002s
--- FAIL: TestRetry (0.00s)
    q_test.go:7: boom
FAIL
FAIL\texample.com/app/queue\t0.002s
FAIL
`;
const GO_SUBTEST = GO_ONE.replace("    q_test.go:7: boom", "    --- FAIL: TestRetry/a_b (0.00s)\n        q_test.go:7: boom");
const goFailures = (...names) => GO_ONE.replace("--- FAIL: TestRetry (0.00s)", names.map((name) => `--- FAIL: ${name} (0.00s)`).join("\n"));

test("go retry: run only the failed tests of the one package that failed, without the cache", () => {
  assert.deepEqual(comandoParaRepetir(goFailed(GO_ONE)), { comando: 'go test -v -count=1 -run "^(TestRetry)$" example.com/app/queue', nomes: ["TestRetry"], runner: "go" });
  assert.deepEqual(comandoParaRepetir(goFailed(GO_SUBTEST)), { comando: 'go test -v -count=1 -run "^(TestRetry)$" example.com/app/queue', nomes: ["TestRetry/a_b"], runner: "go" });
  assert.deepEqual(comandoParaRepetir(goFailed(goFailures("TestA", "FuzzB", "ExampleC"))), { comando: 'go test -v -count=1 -run "^(TestA|FuzzB|ExampleC)$" example.com/app/queue', nomes: ["TestA", "FuzzB", "ExampleC"], runner: "go" });
  assert.deepEqual(comandoParaRepetir(goFailed(GO_ONE.replace("--- FAIL", "half--- FAIL"))).nomes, ["TestRetry"], "the test printed text with no line break");
  assert.deepEqual(comandoParaRepetir(goFailed(`${GO_ONE.slice(0, -5)}${"ok  \texample.com/app/late\t0.002s\n".repeat(400)}FAIL\n`)).nomes, ["TestRetry"], "the failure is no longer in the last 8,000 characters");
});

test("go retry: many failures, a crash, a second package or cut output are not repeated", () => {
  const no = (saida, why, extra) => assert.equal(comandoParaRepetir(goFailed(saida, extra)), null, why);
  no(goFailures("TestA", "TestB", "TestC", "TestD"), "four failures");
  no(GO_ONE.slice(0, GO_ONE.indexOf("FAIL\t")), "cut before the package");
  no(GO_ONE.slice(0, -5), "cut before the end");
  no(GO_ONE.replace("FAIL\nFAIL\t", "panic: boom [recovered, repanicked]\n\ngoroutine 10 [running]:\nFAIL\t"), "a panic: the tests after it never ran");
  no(GO_ONE.replace("FAIL\nFAIL\t", "FAIL\t"), "os.Exit in a test");
  no("PASS\nFAIL\texample.com/app/queue\t0.002s\nFAIL\n", "TestMain failed, no test did");
  no("FAIL\texample.com/app/queue [build failed]\nFAIL\n", "it does not compile");
  for (const other of ["FAIL\texample.com/app/late [build failed]", "FAIL\texample.com/app/late [setup failed]", "FAIL\texample.com/app/late\t0.002s", "halfFAIL\texample.com/app/late\t0.002s"]) no(`${GO_ONE.slice(0, -5)}${other}\nFAIL\n`, other);
  no(GO_ONE.replace("app/queue", "app/$(id)"), "not a package path");
  no(goFailures("TestA$(id)"), "not a test name");
  no(GO_ONE, "another exit code", { codigo: 2 });
  for (const comando of ["go test ./... && echo ok", 'go test -run "x" ./...', '(cd "api" && go test ./...)']) no(GO_ONE, comando, { comando });
});

test("go retry: it counts only when each failed test shows as passed", () => {
  const passed = { ok: true, saida: `=== RUN   TestRetry
=== RUN   TestRetry/a_b
halfhalf--- PASS: TestRetry (0.00s)
    --- PASS: TestRetry/a_b (0.00s)
=== RUN   TestSkip
    q_test.go:8: no
--- SKIP: TestSkip (0.00s)
PASS
ok  \texample.com/app/queue\t0.002s
` };
  assert.equal(passouNaRepeticao(passed, ["TestRetry"], "go"), true);
  assert.equal(passouNaRepeticao(passed, ["TestRetry/a_b"], "go"), true);
  assert.equal(passouNaRepeticao(passed, ["TestRetry", "TestSkip"], "go"), false, "skipped");
  assert.equal(passouNaRepeticao(passed, ["TestRetry/other"], "go"), false, "the subtest did not run");
  assert.equal(passouNaRepeticao({ ...passed, ok: false }, ["TestRetry"], "go"), false);
  assert.equal(passouNaRepeticao({ ok: true, saida: "testing: warning: no tests to run\nPASS\nok  \texample.com/app/queue\t0.002s [no tests to run]\n" }, ["TestRetry"], "go"), false);
});

// What `vitest run` of Vitest 5.1 prints with CI set: the failures on stderr and the summary on stdout, in color.
const vitestFailed = (saida, extra = {}) => ({ ok: false, codigo: 1, comando: "npx --no-install vitest run", saida, ...extra });
const VITEST_ONE = `
\x1b[31m⎯⎯⎯⎯⎯⎯⎯\x1b[39m\x1b[1m\x1b[41m Failed Tests 1 \x1b[49m\x1b[22m\x1b[31m⎯⎯⎯⎯⎯⎯⎯\x1b[39m

\x1b[41m\x1b[1m FAIL \x1b[22m\x1b[49m src/queue.test.ts\x1b[2m > \x1b[22mqueue\x1b[2m > \x1b[22mretries one item (twice)
\x1b[31m\x1b[1mAssertionError\x1b[22m: expected 1 to be 2 // Object.is equality\x1b[39m

\x1b[36m \x1b[2m❯\x1b[22m src/queue.test.ts:\x1b[2m7:15\x1b[22m\x1b[39m

\x1b[31m\x1b[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯\x1b[22m\x1b[39m


\x1b[2m Test Files \x1b[22m \x1b[1m\x1b[31m1 failed\x1b[39m\x1b[22m\x1b[2m | \x1b[22m\x1b[1m\x1b[32m1 passed\x1b[39m\x1b[22m\x1b[90m (2)\x1b[39m
\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[31m1 failed\x1b[39m\x1b[22m\x1b[2m | \x1b[22m\x1b[1m\x1b[32m3 passed\x1b[39m\x1b[22m\x1b[90m (4)\x1b[39m
`;
const VITEST_PLAIN = VITEST_ONE.replace(/\x1b\[[\d;]*m/g, "");
const vitestFailures = (...names) => VITEST_PLAIN.replace("Failed Tests 1", `Failed Tests ${names.length}`).replace("1 failed | 3 passed (4)", `${names.length} failed | 3 passed (${names.length + 3})`)
  .replace(/ FAIL [\s\S]*\[1\/1\]⎯\n/, names.map((name, i) => ` FAIL  ${name}\nError: boom\n\n⎯⎯⎯⎯⎯⎯⎯[${i + 1}/${names.length}]⎯\n`).join("\n"));

test("Vitest retry: run only the failed tests of the one file that failed", () => {
  const retry = comandoParaRepetir(vitestFailed(VITEST_ONE));
  assert.deepEqual(retry, { comando: 'npx --no-install vitest run --reporter=verbose --hideSkippedTests -t "^queue (> )?retries one item .twice.$" "src/queue.test.ts"', nomes: ["src/queue.test.ts > queue > retries one item (twice)"], runner: "vitest" });
  const filter = new RegExp(/-t "(.+?)"/.exec(retry.comando)[1]);
  assert.match("queue retries one item (twice)", filter, "the full name in Vitest 3 and 4");
  assert.match("queue > retries one item (twice)", filter, "the full name in Vitest 5");
  assert.doesNotMatch("queue retries one item (twice) again", filter);
  assert.deepEqual(comandoParaRepetir(vitestFailed(VITEST_PLAIN)), retry, "without color");
  const three = comandoParaRepetir(vitestFailed(vitestFailures("a.test.js > one", "a.test.js > two", "a.test.js > g > $(id) `x` \"y\""), { comando: "pnpm exec vitest run" }));
  assert.equal(three.comando, 'pnpm exec vitest run --reporter=verbose --hideSkippedTests -t "^one$|^two$|^g (> )?..id. .x. .y.$" "a.test.js"');
  assert.equal(three.nomes.length, 3);
});

test("Vitest retry: many failures, tests that never ran, an error outside the tests or cut output are not repeated", () => {
  const no = (saida, why, extra) => assert.equal(comandoParaRepetir(vitestFailed(saida, extra)), null, why);
  no(vitestFailures("a.test.js > 1", "a.test.js > 2", "a.test.js > 3", "a.test.js > 4"), "four failures");
  no(vitestFailures("a.test.js > one", "b.test.js > one"), "two files");
  no(VITEST_PLAIN.replace("1 failed | 1 passed (2)", "2 failed (2)"), "another file failed");
  no(VITEST_PLAIN.replace("1 failed | 3 passed (4)", "1 failed (4)"), "bail: the other tests of the file never ran");
  no(VITEST_PLAIN.replace("1 failed | 1 passed (2)", "1 failed (2)"), "bail: the other file never ran");
  no(VITEST_PLAIN.replace("1 failed | 3 passed (4)", "1 failed | 2 passed | 6 skipped (9)"), "bail: the rest of a file that ran at the same time counts as skipped");
  no(VITEST_PLAIN.replace("[1/1]", "[2/2]"), "a hook failed before it, and its header was cut");
  no(`${VITEST_PLAIN}     Errors  1 error\n`, "an unhandled error");
  no(`${VITEST_PLAIN}Type Errors  1 error\n`, "a type error");
  no(VITEST_PLAIN.slice(VITEST_PLAIN.indexOf(" FAIL ")), "cut before the count");
  no(VITEST_PLAIN.slice(0, VITEST_PLAIN.indexOf(" Test Files")), "cut before the summary");
  no(VITEST_PLAIN.replace("      Tests  1 failed", "      Tests  2 failed").replace("(4)", "(5)"), "one failure is not in the list");
  no(VITEST_PLAIN.replace("src/queue", "src/$(id)"), "not a plain path");
  no(VITEST_PLAIN.replace("src/queue", "../queue"), "outside the folder");
  no(VITEST_PLAIN.replace(/src\/queue\.test\.ts(?= >)/, "--config.ts"), "an option");
  no(VITEST_PLAIN, "another exit code", { codigo: 130 });
  for (const comando of ["npx --no-install vitest run && echo ok", "vitest run --bail 1", "vitest", "npm test"]) no(VITEST_PLAIN, comando, { comando });
});

test("Vitest retry: it counts only when each failed test shows as passed", () => {
  const names = ["src/queue.test.ts > queue > waits 5ms", "src/queue.test.ts > at the top"];
  const line = (name, end = "\x1b[32m 47\x1b[2mms\x1b[22m\x1b[39m") => ` \x1b[32m✓\x1b[39m ${name.replaceAll(" > ", "\x1b[2m > \x1b[22m")}${end}`;
  const passed = (...lines) => passouNaRepeticao({ ok: true, saida: [" RUN  v5.1.2 /x", "", ...lines, "", "      Tests  2 passed | 2 skipped (4)", ""].join("\n") }, names, "vitest");
  assert.equal(passed(line(names[0]), line(names[1])), true);
  assert.equal(passed(line(names[0]), line(names[1], " 3ms (retry x1)")), true, "Vitest's own retry");
  assert.equal(passed(line(names[0])), false, "one did not run");
  assert.equal(passed(line(names[0]), ` ↓ ${names[1]}`), false, "skipped");
  assert.equal(passed(line(names[0]), line(`${names[1]} too`)), false, "another test");
  assert.equal(passed("      Tests  4 skipped (4)"), false, "the filter found no test, which is green");
  assert.equal(passouNaRepeticao({ ok: false, saida: names.map((name) => line(name)).join("\n") }, names, "vitest"), false);
});

test("Vitest: with the start of the failures cut, the base excuses nothing", () => {
  const both = vitestFailures("a.test.js > new", "a.test.js > old"), old = vitestFailures("a.test.js > old");
  assert.equal(falhaSoDaBase(vitestFailed(old), vitestFailed(old)), true);
  assert.deepEqual(newFailures(vitestFailed(both), vitestFailed(old)), ["new"]);
  assert.equal(newFailures(vitestFailed(both.slice(both.lastIndexOf(" FAIL "))), vitestFailed(old)), null);
});
