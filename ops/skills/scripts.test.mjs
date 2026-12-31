// scripts.test.mjs: merge of scripts, scripts-cabecalho, scripts-sim, scripts-backup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { level3Env, nodeArgs, runCases, runScript, skillScript, scriptsFromHeader } from "./scripts.mjs";

// ---- scripts ----
function rootWith(decl, code, skill = "demo", action = "a") {
  const root = mkdtempSync(join(tmpdir(), "raiz-"));
  mkdirSync(join(root, "Skills", skill, "scripts"), { recursive: true });
  writeFileSync(join(root, "Skills", skill, "SKILL.md"), `---\nname: ${skill}\nscripts: ${JSON.stringify(decl)}\n---\n`);
  writeFileSync(join(root, "Skills", skill, "scripts", `${action}.mjs`), `const { entrada, ponte, responder } = await import(process.argv[2]);\n${code}\n`);
  return root;
}
const run = (root, extra = {}) => runScript(root, { skill: "demo", acao: "a", entrada: { x: 2 }, tempoMs: 10_000, ...extra });
const n1 = [{ acao: "a", nivel: 1 }];

test("level 1: happy path", async () => {
  const r = await run(rootWith(n1, "const e = await entrada(); responder({ dobro: e.x * 2 });"));
  assert.equal(r.ok, true);
  assert.deepEqual(r.saida, { dobro: 4 });
});

test("skillScript validates names, skill, action and file", () => {
  const root = rootWith(n1, "");
  assert.equal(skillScript(root, "demo", "a").nivel, 1);
  assert.throws(() => skillScript(root, "../x", "a"), /skill inválido/);
  assert.throws(() => skillScript(root, "demo", "../a"), /ação inválido/);
  assert.throws(() => skillScript(root, "nada", "a"), /Skill inexistente/);
  assert.throws(() => skillScript(root, "demo", "b"), /não declara/);
  const withoutScript = rootWith([{ acao: "b", nivel: 1 }], "");
  assert.throws(() => skillScript(withoutScript, "demo", "b"), /ausente/);
});

test("arguments: levels 1 and 2 isolated, level 3 without permission", () => {
  const def = { arquivo: "/s/Skills/d/scripts/a.mjs", nivel: 1 };
  const a = nodeArgs(def, { tmp: "/t", ponte: "/o/p.mjs" });
  assert.ok(a.includes("--permission") && a.includes("--allow-fs-read=/s/Skills/d") && a.includes("--allow-fs-read=/o/p.mjs") && a.includes("--allow-fs-write=/t"));
  assert.ok(!a.some((x) => /child-process|worker|addons/.test(x)));
  assert.ok(!nodeArgs({ ...def, nivel: 3 }, { tmp: "/t", ponte: "/o/p.mjs" }).includes("--permission"));
});

test("level 1 does not read file outside folder", async () => {
  for (const target of [join(process.cwd(), "package.json"), "/etc/hosts"]) {
    const r = await run(rootWith(n1, `const fs = await import("node:fs"); await entrada(); responder({ t: fs.readFileSync(${JSON.stringify(target)}, "utf8").length });`));
    assert.equal(r.ok, false, target);
    assert.match(r.erro, /código/);
  }
});

test("level 1 creates no child process", async () => {
  const r = await run(rootWith(n1, `const cp = await import("node:child_process"); await entrada(); responder({ o: cp.execSync("echo oi").toString() });`));
  assert.equal(r.ok, false);
});

test("timeout kills script", async () => {
  const r = await run(rootWith(n1, "await entrada(); setInterval(() => {}, 1000);"), { tempoMs: 500 });
  assert.equal(r.ok, false);
  assert.equal(r.erro, "tempo esgotado");
});

test("non-JSON output", async () => {
  const r = await run(rootWith(n1, `await entrada(); console.log("oi");`));
  assert.deepEqual([r.ok, r.erro], [false, "saída não é JSON"]);
});

test("secretless environment at level 1", async () => {
  process.env.SEGREDO_TESTE = "1";
  const r = await run(rootWith(n1, "await entrada(); responder(Object.keys(process.env));"));
  // Windows injects system variables into child (PATH, SYSTEMROOT...), but server environment does not pass.
  assert.ok(!r.saida.includes("SEGREDO_TESTE"));
  assert.ok(!r.saida.some((k) => /TOKEN|SECRET|API_KEY/.test(k)));
});

test("level 2: declared tool passes, undeclared gets error", async () => {
  const decl = [{ acao: "a", nivel: 2, tools: ["boa"] }];
  const code = `await entrada();
const a = await ponte("boa", { k: 1 });
let erro = null; try { await ponte("ruim", {}); } catch (e) { erro = e.message; }
responder({ a, erro });`;
  const calls = [];
  const r = await run(rootWith(decl, code), { ponte: async (tool, params) => { calls.push(tool); return { eco: params }; } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.saida.a, { eco: { k: 1 } });
  assert.match(r.saida.erro, /não declarada/);
  assert.deepEqual(calls, ["boa"]);
});

test("pasted text with U+2028 and U+2029 reaches script whole, on input and bridge", async () => {
  const text = "antes\u2028meio\u2029fim";
  const code = `const e = await entrada(); responder([e.x, await ponte("boa", {})]);`;
  const r = await run(rootWith([{ acao: "a", nivel: 2, tools: ["boa"] }], code), { entrada: { x: text }, ponte: async () => text });
  assert.deepEqual([r.ok, r.saida], [true, [text, text]], r.erro);
});

test("level 1: bridge refused", async () => {
  const calls = [];
  const r = await run(rootWith(n1, `await entrada(); try { await ponte("boa", {}); responder("passou"); } catch (e) { responder(e.message); }`), { ponte: async (t) => calls.push(t) });
  assert.match(r.saida, /não tem ponte/);
  assert.equal(calls.length, 0);
});

test("level 1: preload closes doors text scan does not see", async () => {
  const attempts = {
    rede: `globalThis["fe" + "tch"]`,
    interno: `(() => { try { return process.getBuiltinModule("node:" + "net"); } catch { return undefined; } })()`,
    argv: `(() => { try { process.argv[2] = "node:net"; } catch {} return process.argv[2].startsWith("file:") ? undefined : 1; })()`,
    codigo: `(() => { try { return [].constructor.constructor("return 1")(); } catch { return undefined; } })()`,
  };
  for (const [name, expr] of Object.entries(attempts)) {
    const r = await run(rootWith(n1, `await entrada(); responder({ v: typeof (${expr}) });`));
    assert.deepEqual(r.saida, { v: "undefined" }, name);
  }
});

test("runCases: level 1 points failing case and checks error by excerpt", async () => {
  const root = rootWith(n1, "const e = await entrada(); if (e.x < 0) throw new Error('negativo'); responder({ dobro: e.x * 2 });");
  const casos = [
    { nome: "certo", entrada: { x: 2 }, saida: { dobro: 4 } },
    { nome: "errado", entrada: { x: 3 }, saida: { dobro: 7 } },
    { nome: "falha", entrada: { x: -1 }, erro: "negativo" },
    { nome: "falha sem acontecer", entrada: { x: 1 }, erro: "negativo" },
  ];
  const r = await runCases(root, { skill: "demo", acao: "a", casos, tempoMs: 20_000 });
  assert.equal(r.ok, false);
  assert.match(r.saida, /errado: esperava \{"dobro":7\}, recebeu \{"dobro":6\}/);
  assert.match(r.saida, /falha sem acontecer: esperava erro/);
  assert.doesNotMatch(r.saida, /certo:|falha:/);
  assert.equal((await runCases(root, { skill: "demo", acao: "a", casos: "[]" })).ok, false);
});

test("runCases: level 2 uses case fake bridge and refuses other tools", async () => {
  const decl = [{ acao: "a", nivel: 2, tools: ["horas", "outra"] }];
  const code = `await entrada();
const h = await ponte("horas", {});
let erro = null; try { await ponte("outra", {}); } catch (e) { erro = e.message; }
responder({ h, recusou: !!erro });`;
  const root = rootWith(decl, code);
  const casos = [{ nome: "ponte", entrada: {}, ponte: { horas: { total: 8 } }, saida: { h: { total: 8 }, recusou: true } }];
  assert.deepEqual(await runCases(root, { skill: "demo", acao: "a", casos, tempoMs: 20_000 }), { ok: true, saida: "" });
});

test("runCases: with codigo, tests on copy and declares script", async () => {
  const root = mkdtempSync(join(tmpdir(), "raiz-"));
  mkdirSync(join(root, "Skills", "demo"), { recursive: true });
  writeFileSync(join(root, "Skills", "demo", "SKILL.md"), "---\nname: demo\n---\n");
  const codigo = "const { entrada, responder } = await import(process.argv[2]);\nresponder((await entrada()).x + 1);\n";
  const r = await runCases(root, { skill: "demo", acao: "a", nivel: 1, codigo, casos: [{ nome: "soma", entrada: { x: 1 }, saida: 2 }], tempoMs: 20_000 });
  assert.deepEqual(r, { ok: true, saida: "" });
  assert.equal(readFileSync(join(root, "Skills", "demo", "SKILL.md"), "utf8"), "---\nname: demo\n---\n");
});

test("level 3: receives only system environment and declared keys", () => {
  const env = { Path: "C:\bin", SystemRoot: "C:\Windows", RD_TOKEN: "x", OPENCODE_API_KEY: "y", COMPOSIO_API_KEY: "z" };
  assert.deepEqual(level3Env(["RD_TOKEN"], env), { Path: "C:\bin", SystemRoot: "C:\Windows", RD_TOKEN: "x" });
  assert.deepEqual(Object.keys(level3Env([], env)), ["Path", "SystemRoot"]);
});

// ---- scripts-cabecalho ----
const md = (line) => `---\nname: x\n${line}\n---\n# x\n`;

test("without scripts line returns empty list", () => {
  assert.deepEqual(scriptsFromHeader(md("tools: nenhuma")), []);
  assert.deepEqual(scriptsFromHeader("# sem frontmatter"), []);
});

test("reads and completes optional fields", () => {
  assert.deepEqual(scriptsFromHeader(md('scripts: [{"acao":"calcular","nivel":1},{"acao":"buscar","nivel":2,"tools":["brain_horas"]}]')), [
    { acao: "calcular", nivel: 1, dominios: [], tools: [], chaves: [], grava: [] },
    { acao: "buscar", nivel: 2, dominios: [], tools: ["brain_horas"], chaves: [], grava: [] },
  ]);
});

test("level 3 declares received keys, sorted and without repeat", () => {
  assert.deepEqual(scriptsFromHeader(md('scripts: [{"acao":"subir","nivel":3,"chaves":["RD_TOKEN","AWS_KEY","RD_TOKEN"]}]'))[0].chaves, ["AWS_KEY", "RD_TOKEN"]);
});

test("refuses what escapes contract", () => {
  for (const bad of [
    "scripts: calcular",
    "scripts: []",
    'scripts: [{"acao":"Calcular","nivel":1}]',
    'scripts: [{"acao":"a","nivel":4}]',
    'scripts: [{"acao":"a","nivel":1},{"acao":"a","nivel":2}]',
    'scripts: [{"acao":"a","nivel":1,"tools":["x"]}]',
    'scripts: [{"acao":"a","nivel":2,"shell":true}]',
    'scripts: [{"acao":"a","nivel":2,"chaves":["RD_TOKEN"]}]',
    'scripts: [{"acao":"a","nivel":3,"chaves":["rd-token"]}]',
  ]) assert.throws(() => scriptsFromHeader(md(bad)), undefined, bad);
});
