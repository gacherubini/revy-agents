// Check against the base: a test that already fails on main does not send the card back to Dev.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { criarTemporaria } from "../common/temporary.mjs";
import { falhaDaLinha, pytestFailureSummary, withoutColors } from "./toolchains.mjs";

const git = promisify(execFile);
const cache = new Map();
const TEMPO_ESGOTADO = "tempo esgotado";
// The check did not finish (the time cap, or the system killed it for memory): partial output proves nothing.
const naoTerminou = (r) => r?.assinatura === TEMPO_ESGOTADO || r?.semMemoria === true;
export const TETO_DA_BASE_MS = 10 * 60_000;
const TETO_DO_FETCH_MS = 60_000;
const ARQUIVO_DE_TESTE = /\.test\.[cm]?js$/;
// Per-test-file results kept at most: each one carries up to 8 kB of output.
const MAX_NO_CACHE = 300;

// The same test file seen from two folders (the card worktree and the base one): equal relative path, one ending in the
// other (absolute and relative) or, both absolute, equal folder and name.
const barras = (f) => String(f).replace(/\\/g, "/");
export function mesmoArquivo(a, b) {
  if (!a || !b) return true;
  const x = barras(a), y = barras(b);
  if (x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`)) return true;
  const fim = (f) => f.split("/").slice(-2).join("/");
  return fim(x) === fim(y);
}

// Failures from `node --test` output: `{ arquivo, nome }`. TAP: `not ok N - name`, with the file of the top-level `# Subtest: <file>`
// when there is one; spec: `✖ name (12ms)`, with the file of the summary line `test at <file>:l:c`. No duplicates.
// pytest, go, cargo, vitest and jest: falhaDaLinha (toolchains.mjs).
function falhasBrutas(saida) {
  const itens = [];
  let arquivo = null;
  for (const linha of String(saida ?? "").split(/\r?\n/)) {
    const sub = /^# Subtest: (\S+\.[cm]?js)\s*$/.exec(linha);
    if (sub) { arquivo = sub[1]; continue; }
    const em = /^test at (.+?):\d+:\d+\s*$/.exec(linha.trim());
    if (em) { arquivo = em[1]; continue; }
    const t = linha.trim();
    const m = /^not ok \d+ - (.+)$/.exec(t) ?? /^✖ (.+?)(?: \(\d+(?:\.\d+)?m?s\))?$/.exec(t);
    const nome = m?.[1]?.trim();
    if (nome && !/^failing tests:?$/.test(nome)) itens.push({ arquivo, nome });
    const outra = nome ? null : falhaDaLinha(t);
    if (outra?.nome) itens.push(outra);
  }
  const comArquivo = new Set(itens.filter((i) => i.arquivo).map((i) => i.nome));
  const vistos = new Set();
  return itens.filter((i) => {
    if (!i.arquivo && comArquivo.has(i.nome)) return false;
    const k = `${i.arquivo ?? ""}|${i.nome}`;
    return vistos.has(k) ? false : (vistos.add(k), true);
  });
}
// Without the whole-file line (TAP's `not ok 1 - a.test.mjs`) when there is a test failure inside it: it only repeats the
// inner ones. A file that fails with no test inside (did not load) stays.
export function falhasDaSaida(saida) {
  const itens = falhasBrutas(saida);
  return itens.filter((i) => !ARQUIVO_DE_TESTE.test(i.nome) || !itens.some((o) => o !== i && !ARQUIVO_DE_TESTE.test(o.nome) && o.arquivo && mesmoArquivo(o.arquivo, i.nome)));
}

export function testesQueFalharam(saida) {
  return [...new Set(falhasDaSaida(saida).map((i) => i.nome))];
}

// How many failures the output itself says there are: node's summary, or the `[1/3]` after each failure of Vitest.
const resumoDeFalhas = (saida) => {
  const texto = withoutColors(saida);
  const m = /^(?:#|ℹ) fail (\d+)\s*$/m.exec(texto) ?? /^⎯+\[\d+\/(\d+)\]⎯+\s*$/m.exec(texto);
  return m ? Number(m[1]) : null;
};

// The base failed and everything that failed in the card already failed in it, by test name (and file, when both sides say it). Only
// counts with test names: without them, a preparation failure, crash, incomplete output or "time out" is not excused (a base that
// hits the cap does not even get here: becomes null). `linhasDeFalha`: the failure lines of the whole output (`saida` keeps only the end).
export const falhaSoDaBase = (card, base) => newFailures(card, base)?.length === 0;
// The names of the tests that fail in the card and not in the base; null when the two cannot be compared.
export function newFailures(card, base) {
  if (!base || base.ok !== false) return null;
  if (naoTerminou(card) || card?.fase === "preparo" || base.fase === "preparo") return null;
  const doTexto = (r) => r?.linhasDeFalha ?? r?.saida;
  const doCard = falhasDaSaida(doTexto(card));
  const daBase = falhasDaSaida(doTexto(base));
  if (!doCard.length || !daBase.length) return null;
  if (doCard.some((i) => ARQUIVO_DE_TESTE.test(i.nome)) || String(doTexto(card)).split(/\r?\n/).some((l) => falhaDaLinha(l)?.inteiro)) return null; // the whole file broke
  const n = resumoDeFalhas(doTexto(card));
  if (n != null && n > falhasBrutas(doTexto(card)).length) return null;
  return [...new Set(doCard.filter((c) => !daBase.some((b) => b.nome === c.nome && mesmoArquivo(b.arquivo, c.arquivo))).map((c) => c.nome))];
}

// The command's test files in which the card had a failure, as the command writes them. Empty: the command is not `node --test`
// with files, or no failure says the file.
export function arquivosQueFalharam(saida, comando) {
  const doComando = String(comando ?? "").split(/\s+/).filter((p) => ARQUIVO_DE_TESTE.test(p));
  if (!/^node --test\b/.test(String(comando ?? "").trim()) || !doComando.length) return [];
  const falhas = falhasDaSaida(saida);
  return doComando.filter((a) => falhas.some((f) => (f.arquivo && mesmoArquivo(f.arquivo, a)) || (ARQUIVO_DE_TESTE.test(f.nome) && mesmoArquivo(f.nome, a))));
}

// A test that fails now and then: few tests fell (up to MAX_PARA_REPETIR), all with name and file. Returns the command that runs only
// them, or null when the failure is something else (a file that does not load, crash, many failures, incomplete output): that one is not repeated.
// The name goes into the filter with letters, numbers and spaces; the rest becomes `.`, which matches any character and tells the shell nothing.
export const MAX_PARA_REPETIR = 3;
// Only known, single pytest invocations: never turn arbitrary output into new shell syntax.
const PYTEST_COMMAND = /^(?:(?:uv run --no-sync(?: --with pytest)?|poetry run|pipenv run) )?(?:(?:python(?:3(?:\.\d+)?)?|\.venv\/bin\/python|\.venv\\Scripts\\python(?:\.exe)?) -m )?pytest$/;
// A conservative node-id grammar works on both shells with no expansion, option injection or ambiguous IDs.
// Other IDs (including parameter IDs with spaces or shell characters) are intentionally not retried.
const PYTEST_ID = /^[A-Za-z0-9_.][A-Za-z0-9_./-]*\.py(?:::[A-Za-z0-9_.-]+)+(?:\[[A-Za-z0-9_.,:+/-]+\])?$/;
function pytestRetry(r, text) {
  if (!PYTEST_COMMAND.test(String(r.comando ?? "").trim())) return null;
  if (r.codigo != null && r.codigo !== 1) return null;
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim());
  const summaries = lines.map(pytestFailureSummary).filter(Boolean);
  if (summaries.length !== 1 || summaries[0].errors || !summaries[0].failed || summaries[0].failed > MAX_PARA_REPETIR) return null;
  if (lines.some((line) => falhaDaLinha(line)?.inteiro)) return null;
  const ids = lines.filter((line) => line.startsWith("FAILED ")).map((line) => line.slice(7).split(" - ")[0]);
  if (ids.length !== summaries[0].failed || new Set(ids).size !== ids.length || ids.some((id) => !PYTEST_ID.test(id))) return null;
  return { comando: `${r.comando.trim()} -v -- ${ids.map((id) => `"${id}"`).join(" ")}`, nomes: ids, runner: "pytest" };
}
// Jest's default reporter writes to stderr, so use the combined tail instead of the stdout-only collector.
const JEST_COMMAND = /^(?:(?:npx --no-install|pnpm exec|yarn run|bunx --no-install) )?jest$/;
function jestRetry(r) {
  if (r.codigo != null && r.codigo !== 1) return null;
  const lines = String(r.saida ?? "").split(/\r?\n/).map((line) => line.trim());
  const suite = lines.filter((line) => /^FAIL /.test(line));
  // Only a single failed suite with a safe relative path. A missing header means the output was cut.
  const file = suite.length === 1 && /^FAIL ((?:\.\/)?[A-Za-z0-9_][A-Za-z0-9_./-]*\.[cm]?[jt]sx?)(?: \([\d.]+ s\))?$/.exec(suite[0])?.[1];
  if (!file || file.split("/").includes("..") || lines.some((line) => falhaDaLinha(line)?.inteiro)) return null;
  const suites = lines.filter((line) => /^Test Suites:/.test(line));
  const tests = lines.filter((line) => /^Tests:/.test(line));
  if (suites.length !== 1 || !/^Test Suites: 1 failed,.*\d+ total$/.test(suites[0])) return null;
  const count = tests.length === 1 && /^Tests:\s+(\d+) failed,.*\d+ total$/.exec(tests[0])?.[1];
  if (!count || Number(count) > MAX_PARA_REPETIR || !lines.some((line) => /^Ran all test suites\./.test(line))) return null;
  const names = lines.filter((line) => line.startsWith("● ")).map((line) => line.slice(2).replaceAll(" › ", " "));
  // Only literal names that can be placed in a shell argument and exact regexp without escaping.
  if (names.length !== Number(count) || new Set(names).size !== names.length || names.some((name) => !/^[\p{L}\p{N} _-]+$/u.test(name))) return null;
  const pattern = names.map((name) => `^${name}$`).join("|");
  return { comando: `${r.comando.trim()} --runInBand --json --testNamePattern="${pattern}" --runTestsByPath "${file}"`, nomes: names, runner: "jest" };
}
// `go test` with one package that failed: its failed tests, `FAIL`, `FAIL<tab>package<tab>time`, and the `FAIL` that ends the run.
// A panic, os.Exit or time out leaves out that first `FAIL`: the tests after it never ran, so running the failed ones again proves nothing.
const GO_COMMAND = /^go test \.\/\.\.\.$/;
function goRetry(r) {
  if (r.codigo != null && r.codigo !== 1) return null;
  const lines = String(r.linhasDeFalha ?? "").split(/\r?\n/);
  const packages = lines.filter((line) => line.includes("FAIL\t"));
  const name = packages.length === 1 && /^FAIL\t([A-Za-z0-9_][A-Za-z0-9_.~+/-]*)\t[\d.]+s$/.exec(packages[0])?.[1];
  if (!name || lines[lines.indexOf(packages[0]) - 1] !== "FAIL" || lines.at(-1) !== "FAIL") return null;
  const failed = [...new Set(lines.map((line) => falhaDaLinha(line)?.nome).filter(Boolean))];
  // A failed subtest fails the tests around it: only the innermost count. The filter takes the outer test, which runs all its subtests.
  const names = failed.filter((test) => !failed.some((other) => other.startsWith(`${test}/`)));
  const tests = [...new Set(names.map((test) => test.split("/")[0]))];
  if (!names.length || names.length > MAX_PARA_REPETIR || tests.some((test) => !/^(?:Test|Fuzz|Example)[\p{L}\p{N}_]*$/u.test(test))) return null;
  // Without -count=1 a pass from Go's cache would count.
  return { comando: `go test -v -count=1 -run "^(${tests.join("|")})$" ${name}`, nomes: names, runner: "go" };
}
// Vitest writes the failures to stderr, so use the combined tail, as for Jest.
const VITEST_COMMAND = /^(?:(?:npx --no-install|pnpm exec|yarn run|bunx --no-install) )?vitest run$/;
function vitestRetry(r) {
  if (r.codigo != null && r.codigo !== 1) return null;
  const lines = withoutColors(r.saida).split(/\r?\n/).map((line) => line.trim());
  const found = (pattern) => lines.map((line) => pattern.exec(line)).filter(Boolean);
  // The total in the summary. A run that stops at the first failure (`bail`) counts tests and files there that never ran, and the
  // rest of a file that ran at the same time as skipped. A test skipped on purpose looks the same, so that run is not repeated either.
  const total = (label) => {
    const rows = found(new RegExp(`^${label}\\s+(\\d+) failed(.*) \\((\\d+)\\)$`));
    const [, failed, others, all] = rows.length === 1 ? rows[0] : [];
    if (/ skipped/.test(others)) return null;
    return Number(failed) + [...String(others).matchAll(/\d+/g)].reduce((sum, n) => sum + Number(n), 0) === Number(all) ? Number(failed) : null;
  };
  const count = total("Tests"), header = found(/^⎯+ Failed Tests (\d+) ⎯+$/), dividers = found(/^⎯+\[\d+\/(\d+)\]⎯+$/);
  if (!count || count > MAX_PARA_REPETIR || total("Test Files") !== 1 || header.length !== 1 || Number(header[0][1]) !== count) return null;
  // A hook or a file that failed is in the same numbering. An error outside the tests has a row of its own in the summary.
  if (!dividers.length || dividers.some((m) => Number(m[1]) !== count) || found(/^(?:Type )?Errors\s+\d+ error/).length) return null;
  const failures = lines.filter((line) => /^FAIL\s/.test(line)).map(falhaDaLinha);
  const file = failures[0]?.arquivo;
  if (failures.length !== count || failures.some((f) => !f?.nome || f.arquivo !== file)) return null;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(file) || file.split("/").includes("..")) return null;
  const names = [...new Set(failures.map((f) => f.nome))];
  if (names.length !== count) return null;
  // Vitest 5 joins the titles with ` > ` for the filter, the versions before it with a space.
  const pattern = names.map((name) => `^${name.split(" > ").map((title) => title.replace(/[^\p{L}\p{N} ]/gu, ".")).join(" (> )?")}$`).join("|");
  return { comando: `${r.comando.trim()} --reporter=verbose --hideSkippedTests -t "${pattern}" "${file}"`, nomes: names.map((name) => `${file} > ${name}`), runner: "vitest" };
}
export function comandoParaRepetir(r) {
  if (r?.ok !== false || r.fase === "preparo" || r.interrompida || naoTerminou(r)) return null;
  const texto = r.linhasDeFalha ?? r.saida;
  if (PYTEST_COMMAND.test(String(r.comando ?? "").trim())) return pytestRetry(r, texto);
  if (JEST_COMMAND.test(String(r.comando ?? "").trim())) return jestRetry(r);
  if (GO_COMMAND.test(String(r.comando ?? "").trim())) return goRetry(r);
  if (VITEST_COMMAND.test(String(r.comando ?? "").trim())) return vitestRetry(r);
  const falhas = falhasDaSaida(texto);
  if (!falhas.length || falhas.length > MAX_PARA_REPETIR || falhas.some((f) => !f.arquivo || ARQUIVO_DE_TESTE.test(f.nome))) return null;
  const n = resumoDeFalhas(texto);
  if (n == null || n > falhasBrutas(texto).length) return null;
  const arquivos = arquivosQueFalharam(texto, r.comando);
  if (!falhas.every((f) => arquivos.some((a) => mesmoArquivo(f.arquivo, a)))) return null;
  const nomes = [...new Set(falhas.map((f) => f.nome))];
  const filtro = nomes.map((nome) => `^${nome.replace(/[^\p{L}\p{N} ]/gu, ".")}$`).join("|");
  return { comando: `node --test --test-name-pattern="${filtro}" ${arquivos.join(" ")}`, nomes };
}
// Passed on the retry: green and with each test that had fallen in the output, as passed. A filter that finds no test also
// exits green (node counts the file), and that is not proof.
export function passouNaRepeticao(r, nomes, runner) {
  if (r?.ok !== true || !nomes?.length) return false;
  const passaram = new Set();
  if (runner === "jest") {
    // A green empty filter, skipped test, or incomplete JSON report is not a successful retry.
    for (const line of String(r.saida ?? "").split(/\r?\n/)) {
      if (!line.trim().startsWith("{")) continue;
      try {
        const report = JSON.parse(line);
        if (report.success !== true || report.numFailedTests !== 0 || report.numPassedTests !== nomes.length || report.testResults?.length !== 1) continue;
        const passed = report.testResults[0].assertionResults.filter((test) => test.status === "passed").map((test) => test.fullName);
        return passed.length === nomes.length && nomes.every((name) => passed.includes(name));
      } catch { /* not a complete Jest JSON report */ }
    }
    return false;
  }
  if (runner === "pytest") {
    for (const line of String(r.saida ?? "").split(/\r?\n/)) {
      const match = /^(.+?) PASSED(?:\s+\[\s*\d+%\])?\s*$/.exec(line.trim());
      if (match) passaram.add(match[1]);
    }
    return nomes.every((name) => passaram.has(name));
  }
  if (runner === "vitest") {
    for (const line of withoutColors(r.saida).split(/\r?\n/)) {
      const match = /^✓ (.+?)(?: \d+ms)?(?: \(retry x\d+\))?$/.exec(line.trim());
      if (match) passaram.add(match[1]);
    }
    return nomes.every((name) => passaram.has(name));
  }
  if (runner === "go") {
    for (const line of String(r.saida ?? "").split(/\r?\n/)) {
      const match = /--- PASS: (\S+) \([\d.]+s\)$/.exec(line);
      if (match) passaram.add(match[1]);
    }
    return nomes.every((name) => passaram.has(name));
  }
  for (const linha of String(r.saida ?? "").split(/\r?\n/)) {
    const m = /^ok \d+ - (.+)$/.exec(linha.trim()) ?? /^✔ (.+?)(?: \(\d+(?:\.\d+)?m?s\))?$/.exec(linha.trim());
    if (m) passaram.add(m[1].trim());
  }
  return nomes.every((n) => passaram.has(n));
}

// Removes from the command the `*.test.mjs` that do not exist in the base (the card's new test). With no test file left, null:
// `node --test` without an argument would run the whole suite.
function comandoDaBase(comando, pasta) {
  const partes = String(comando).split(/(\s+)/);
  const tinha = partes.some((p) => ARQUIVO_DE_TESTE.test(p));
  const ficou = partes.filter((p) => !ARQUIVO_DE_TESTE.test(p) || existsSync(join(pasta, p)));
  if (tinha && !ficou.some((p) => ARQUIVO_DE_TESTE.test(p))) return null;
  return ficou.join("").replace(/\s+$/, "");
}

// The run is shared between cards: it takes its own signal (`sinal`), which only aborts when no card is waiting any more (esperar).
async function montarEMedir({ repoDir, sha, comando, preparo, rodar, sinal, tempoMs }) {
  const temporaria = criarTemporaria();
  try {
    const pasta = join(temporaria.pasta, "wt");
    await git("git", ["worktree", "add", "--detach", pasta, sha], { cwd: repoDir });
    const da = comandoDaBase(comando, pasta);
    if (da == null || sinal?.aborted) return null;
    const r = await rodar({ cwd: pasta, preparo, checagem: da, tempoMs, sinal });
    if (sinal?.aborted) return null; // stopped: not a result, does not go into the cache
    if (naoTerminou(r)) return null; // no result, no excuse
    return { ok: r.ok, saida: r.saida, assinatura: r.assinatura, fase: r.fase, ...(r.linhasDeFalha && { linhasDeFalha: r.linhasDeFalha }) };
  } catch {
    return null;
  } finally {
    await tirarWorktree(repoDir, temporaria);
  }
}

async function tirarWorktree(repoDir, { pasta, apagar }) {
  if (pasta) await git("git", ["worktree", "remove", "--force", join(pasta, "wt")], { cwd: repoDir }).catch(() => {});
  await apagar();
}

// Each test file alone on the base, one after another, in a single worktree; preparation runs once. Returns, per file, the
// result, `{ ausente: true }` (the file does not exist in the base) or nothing (did not run: error, cap, preparation broke before it).
async function medirArquivos({ repoDir, sha, prefixo, arquivos, preparo, rodar, sinal, tempoMs: limitMs }) {
  const medidos = new Map();
  const temporaria = criarTemporaria();
  try {
    const pasta = join(temporaria.pasta, "wt");
    await git("git", ["worktree", "add", "--detach", pasta, sha], { cwd: repoDir });
    const fim = Date.now() + limitMs;
    let preparado = !preparo;
    for (const arquivo of arquivos) {
      if (!existsSync(join(pasta, arquivo))) { medidos.set(arquivo, { ausente: true }); continue; }
      const tempoMs = fim - Date.now();
      if (tempoMs <= 0 || sinal?.aborted) break;
      const r = await rodar({ cwd: pasta, preparo: preparado ? "" : preparo, checagem: `${prefixo} ${arquivo}`, tempoMs, sinal });
      if (sinal?.aborted || naoTerminou(r)) break;
      medidos.set(arquivo, { ok: r.ok, saida: r.saida, fase: r.fase, ...(r.linhasDeFalha && { linhasDeFalha: r.linhasDeFalha }) });
      if (r.fase === "preparo") break;
      preparado = true;
    }
  } catch { /* what did not measure stays without a result */ }
  finally { await tirarWorktree(repoDir, temporaria); }
  return medidos;
}

// The per-file results become a single one, like that of the whole command. Any without a result, or none existing in the base: null.
function juntar(resultados) {
  if (resultados.some((r) => r == null)) return null;
  const presentes = resultados.filter((r) => !r.ausente);
  if (!presentes.length) return null;
  const texto = (r) => r.linhasDeFalha ?? r.saida ?? "";
  return {
    ok: presentes.every((r) => r.ok),
    saida: presentes.map((r) => r.saida ?? "").join("\n"),
    linhasDeFalha: presentes.map(texto).join("\n"),
    fase: presentes.some((r) => r.fase === "preparo") ? "preparo" : "checagem",
  };
}

// Each shared run (the cache promise) -> { parar, esperando }: how many cards with a signal still wait for it. Whoever waits
// without a signal counts forever. The last one to give up (Stop, cancel) aborts the run: the test tree dies and the base
// worktree goes (21 Dec 2026: the base went on for 20 min, 600 MB, after nobody wanted the result any more).
const execucoes = new WeakMap();
function compartilhar(fazer) {
  const parar = new AbortController();
  const p = fazer(parar.signal);
  execucoes.set(p, { parar, esperando: 0 });
  return p;
}
function esperar(promessas, sinal) {
  const regs = [...new Set(promessas.map((p) => execucoes.get(p)).filter(Boolean))];
  for (const r of regs) r.esperando += 1;
  if (!sinal) return;
  const desistir = () => {
    for (const r of regs) {
      if (--r.esperando > 0) continue;
      r.parar.abort();
      // Leave the cache right away: whoever fails just after runs the base again, instead of getting the null of the one stopping.
      for (const [chave, p] of cache) if (execucoes.get(p) === r) cache.delete(chave);
    }
  };
  if (sinal.aborted) desistir(); else sinal.addEventListener("abort", desistir, { once: true });
}

const guardar = (chave, p) => {
  cache.set(chave, p);
  // A null result (cancelled, overran) does not stay; the oldest goes when the cache fills.
  p.then((r) => { if (r == null) cache.delete(chave); }, () => cache.delete(chave));
  while (cache.size > MAX_NO_CACHE) cache.delete(cache.keys().next().value);
};

// `buscar`: does `git fetch origin <branch>` of the `ref` (origin/<default branch>) first (60 s cap, respects `sinal`). `arquivos`: the test files in which the
// card failed (arquivosQueFalharam); with them, in a `node --test`, the base runs only those, one at a time, and keeps each one's result
// per base commit while the process lives: the same old failure does not run again every loop. `tempoMs`: the cap of the run; it is part of what makes
// two runs equal, so a card with a longer one never gets the null of a shorter one.
export async function rodarNaBase({ repoDir, ref, comando, preparo, sinal, rodar, buscar = false, arquivos = [], tempoMs = TETO_DA_BASE_MS }) {
  let sha;
  try {
    if (buscar) await git("git", ["fetch", "origin", ref.replace(/^origin\//, "")], { cwd: repoDir, timeout: TETO_DO_FETCH_MS, ...(sinal && { signal: sinal }) }).catch(() => {});
    sha = (await git("git", ["rev-parse", ref], { cwd: repoDir })).stdout.trim();
  } catch { return null; }
  if (sinal?.aborted) return null;
  // Two equal failures at the same time wait for the same run.
  let execucao;
  const prefixo = String(comando).split(/\s+/).filter((p) => !ARQUIVO_DE_TESTE.test(p)).join(" ");
  if (arquivos.length && /^node --test\b/.test(prefixo)) {
    const chaveDe = (a) => `${sha}|${tempoMs}|${preparo ?? ""}|${prefixo}|${a}`;
    const faltam = arquivos.filter((a) => !cache.has(chaveDe(a)));
    if (faltam.length) {
      const parar = new AbortController();
      const lote = medirArquivos({ repoDir, sha, prefixo, arquivos: faltam, preparo, rodar, sinal: parar.signal, tempoMs });
      const reg = { parar, esperando: 0 };
      for (const a of faltam) { const p = lote.then((m) => m.get(a) ?? null); execucoes.set(p, reg); guardar(chaveDe(a), p); }
    }
    const daqui = arquivos.map((a) => cache.get(chaveDe(a)) ?? null);
    esperar(daqui.filter(Boolean), sinal);
    execucao = Promise.all(daqui).then(juntar, () => null);
  } else {
    const chave = `${sha}|${tempoMs}|${comando}`;
    if (!cache.has(chave)) guardar(chave, compartilhar((s) => montarEMedir({ repoDir, sha, comando, preparo, rodar, sinal: s, tempoMs })));
    execucao = cache.get(chave);
    esperar([execucao], sinal);
  }
  // Each card waits with its own signal: cancelling releases only it; the run goes on for whoever still waits.
  if (!sinal) return execucao;
  let aoAbortar;
  const cancelado = new Promise((fim) => { aoAbortar = () => fim(null); sinal.addEventListener("abort", aoAbortar, { once: true }); });
  try { return await Promise.race([execucao, cancelado]); } finally { sinal.removeEventListener("abort", aoAbortar); }
}
