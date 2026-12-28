// The check and gate scope (scopes.mjs), with fake probe and spawn: here only assembly and result reading.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { comandoNoEscopo, pararEscoposOrfaos } from "./scopes.mjs";
import { memoryCeiling, reiniciarSondaSystemd } from "./execution.mjs";
import { portaoPadrao } from "./cycle.mjs";

const LINUX = { plataforma: "linux", temSystemdRun: true, envPainel: { XDG_RUNTIME_DIR: "/run/user/1000" }, sondar: () => ({ ok: true }) };
const zerar = (t) => { reiniciarSondaSystemd(); t.after(() => reiniciarSondaSystemd()); };

test("comandoNoEscopo: own scope with cap and choom, and the name dashboard startup stops", (t) => {
  zerar(t);
  const c = comandoNoEscopo({ bin: "npm", args: ["ci"], ambiente: { PATH: "/bin" }, teto: "2500M", ...LINUX });
  assert.equal(c.escopo, true); assert.equal(c.comando, "systemd-run");
  const linha = c.args.join(" ");
  assert.match(linha, /--scope .*-p MemoryMax=2500M -p MemorySwapMax=1G .*choom -n 1000/);
  assert.deepEqual(c.args.slice(-3), ["sh", "npm", "ci"], "o comando vai como argumento, sem o shell o ler");
  assert.ok(linha.includes("env -u XDG_RUNTIME_DIR"), "o filho não ganha o bus do painel");
  const parados = [];
  pararEscoposOrfaos({ plataforma: "linux", temSystemdRun: true, cgroup: () => "0::/user.slice/brain-painel.service",
    executar: (cmd, args) => { if (args.includes("stop")) parados.push(...args.slice(2)); return { status: 0, stdout: `${c.unidade}.scope loaded active running claude\n` }; } });
  assert.deepEqual(parados, [`${c.unidade}.scope`]);
});

test("memory ceiling: from the computer; CLAUDE_MEMORIA_MAX wins; a container's own limit counts", () => {
  const computer = (gb, cores) => ({ totalmem: () => gb * 1024 ** 3, cpus: () => Array(cores).fill({}) });
  const of = (gb, { env = {}, limit = "max\n" } = {}) => memoryCeiling({ env, so: computer(gb, 8), read: () => { if (limit === null) throw new Error("ENOENT"); return limit; } });
  assert.deepEqual([7.6, 8, 16, 64].map((gb) => of(gb)), ["2500M", "2500M", "3000M", "11250M"]);
  assert.equal(of(64, { limit: null }), "11250M");
  assert.equal(of(64, { limit: `${8 * 1024 ** 3}\n` }), "2500M");
  for (const byHand of ["4G", "0", ""]) assert.equal(of(64, { env: { CLAUDE_MEMORIA_MAX: byHand } }), byHand, "0 and empty still turn it off");
});

// The counters are the ones a real kernel gave (7.2, cgroup v2) for each cause.
test("scope shell: names the limit only when the scope reached its own, not when the computer or an inner cgroup ran short", (t) => {
  zerar(t);
  if (spawnSync("sh", ["-c", "exit 0"]).status !== 0) return t.skip("sem sh");
  const dir = mkdtempSync(join(tmpdir(), "cgroup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const c = comandoNoEscopo({ bin: "sh", args: ["-c", "echo not ok >&2; exit 1"], ambiente: {}, teto: "3000M", ...LINUX });
  const [script, ...rest] = c.args.slice(c.args.indexOf("/bin/sh") + 2);
  const counters = (max, oom, kill) => `low 0\nhigh 0\nmax ${max}\noom ${oom}\noom_kill ${kill}\noom_group_kill 0\n`;
  const read = (events, local) => {
    writeFileSync(join(dir, "memory.events"), events);
    if (local === null) rmSync(join(dir, "memory.events.local"), { force: true }); else writeFileSync(join(dir, "memory.events.local"), local);
    const r = spawnSync("sh", ["-c", script.replace(/^d=.*$/m, `d="${dir}"`), ...rest], { encoding: "utf8" });
    assert.equal(r.status, 1);
    return c.lerFim({ codigo: r.status, saida: r.stderr });
  };
  const killed = { semMemoria: true, saida: "not ok\n" };
  assert.deepEqual(read(counters(76, 1, 1), counters(76, 1, 1)), { ...killed, memoryLimit: "3000M" }, "its own limit");
  assert.deepEqual(read(counters(0, 0, 1), counters(0, 0, 1)), killed, "the computer ran short");
  assert.deepEqual(read(counters(19, 1, 1), counters(0, 0, 0)), killed, "an inner cgroup's limit");
  assert.deepEqual(read(counters(76, 1, 1), null), killed, "a kernel without the local file: not known");
  assert.deepEqual(read(counters(5, 0, 0), counters(5, 0, 0)), { semMemoria: false, saida: "not ok\n" }, "near the limit, nobody killed");
});

test("comandoNoEscopo: outside Linux with systemd, with cap off or probe refused, command goes as was", (t) => {
  const pedido = { bin: "npm", args: ["ci"], ambiente: { PATH: "/bin" }, teto: "2500M", ...LINUX };
  for (const troca of [{ plataforma: "win32" }, { plataforma: "darwin" }, { temSystemdRun: false }, { envPainel: {} }, { teto: "0" }, { sondar: () => ({ ok: false }) }]) {
    zerar(t);
    const c = comandoNoEscopo({ ...pedido, ...troca });
    assert.deepEqual([c.comando, c.args, c.env, c.escopo], ["npm", ["ci"], { PATH: "/bin" }, false], JSON.stringify(troca));
    assert.equal(c.lerFim({ codigo: null, saida: "x" }).semMemoria, false);
  }
});

test("lerFim: cgroup mark or shell killed by signal is out of memory; common code is test failure", (t) => {
  zerar(t);
  const c = comandoNoEscopo({ bin: "npm", args: ["test"], ambiente: {}, teto: "2500M", ...LINUX });
  const marca = c.args.find((a) => a.includes("oom_kill")).match(/echo (\S+)/)[1];
  assert.deepEqual(c.lerFim({ codigo: 1, saida: `not ok 1 - a\n${marca}\n` }), { semMemoria: true, saida: "not ok 1 - a\n" });
  assert.equal(c.lerFim({ codigo: null, saida: "" }).semMemoria, true);
  assert.deepEqual(c.lerFim({ codigo: 1, saida: "not ok 1 - a" }), { semMemoria: false, saida: "not ok 1 - a" });
  assert.deepEqual(c.lerFim({ codigo: 0, saida: `ok\n${marca}\n` }), { semMemoria: false, saida: "ok\n" }, "passou mesmo assim");
});

test("scope shell returns command output and code, with space and quoted argument whole", (t) => {
  zerar(t);
  if (spawnSync("sh", ["-c", "exit 0"]).status !== 0) return t.skip("sem sh");
  const c = comandoNoEscopo({ bin: "printf", args: ["%s|", 'a "b" $c'], ambiente: {}, teto: "2500M", ...LINUX });
  const i = c.args.indexOf("/bin/sh");
  const r = spawnSync("sh", c.args.slice(i + 1), { encoding: "utf8" });
  assert.equal(r.stdout, 'a "b" $c|'); assert.equal(r.status, 0);
  const f = comandoNoEscopo({ bin: "sh", args: ["-c", "exit 7"], ambiente: {}, teto: "2500M", ...LINUX });
  assert.equal(spawnSync("sh", f.args.slice(f.args.indexOf("/bin/sh") + 1)).status, 7);
});

// The systemctl spawn.
const systemctl = (paradas) => (cmd, args) => { paradas.push([cmd, ...args].join(" ")); const p = new EventEmitter(); setImmediate(() => p.emit("close", 0)); return p; };

test("brain gate: each step in scope, stopped at end; out of memory returns in words", async (t) => {
  zerar(t);
  const paradas = [], chamadas = [];
  const escopo = { teto: "2500M", ...LINUX, spawn: systemctl(paradas) };
  const r = await portaoPadrao({ cwd: process.cwd(), escopo, executar: async (cmd, args, o) => {
    chamadas.push([cmd, o]);
    if (chamadas.length < 3) return { status: 0, stdout: "", stderr: "" };
    const mark = args.find((a) => a.includes("oom_kill")).match(/echo (\S+)/)[1];
    return { status: 1, stdout: "not ok 1 - a", stderr: `${mark}\n${mark}-own-limit\n` };
  } });
  assert.deepEqual(chamadas.map(([cmd]) => cmd), ["systemd-run", "systemd-run", "systemd-run"]);
  assert.ok(chamadas.every(([, o]) => o.sinal), "o tempo esgotado mata o grupo, não só o shell");
  assert.equal(paradas.length, 3); assert.match(paradas[0], /^systemctl --user stop brain-claude-checagem-\S+\.scope$/);
  assert.equal(r.ok, false); assert.equal(r.semMemoria, true); assert.equal(r.memoryLimit, "2500M"); assert.match(r.erro, /memória/); assert.doesNotMatch(r.erro, /npm test falhou/);
});

test("brain gate: a step cut by time returns as out of time, with its limit; the comparison lint on main does not", async () => {
  const cutAt = (which) => ({ cwd: process.cwd(), escopo: { teto: "0" }, executar: async (cmd, args) => (args.some((a) => a.includes(which)) ? { status: null, stdout: "ok 1 - a", stderr: "", timeout: true } : { status: 0, stdout: "", stderr: "" }) });
  for (const [which, minutes, fase] of [["lint.mjs", 5, "lint"], ["skills-quality.mjs", 5, "checagem"], ["--test", 10, "checagem"]]) {
    const r = await portaoPadrao(cutAt(which));
    assert.deepEqual([r.ok, r.semTempo, r.minutes, r.fase, r.saida, r.etapa], [false, true, minutes, fase, "ok 1 - a", "out of time"], which);
    assert.match(r.erro, new RegExp(`não terminou em ${minutes} minutos`));
  }
  const lint = JSON.stringify({ x: 1 });
  let n = 0;
  const r = await portaoPadrao({ cwd: process.cwd(), escopo: { teto: "0" }, soLint: true, naBase: (fn) => fn(process.cwd()), executar: async () => (++n === 1 ? { status: 1, stdout: lint.slice(1), stderr: "" } : { status: null, stdout: "", stderr: "", timeout: true }) });
  assert.equal(n, 2); assert.equal(r.etapa, "lint"); assert.equal(r.semTempo, undefined);
});

test("brain gate with Stop: running scope is stopped at once", async (t) => {
  zerar(t);
  const paradas = [], parar = new AbortController();
  let acabar;
  const p = portaoPadrao({ cwd: process.cwd(), sinal: parar.signal, escopo: { teto: "2500M", ...LINUX, spawn: systemctl(paradas) }, executar: () => new Promise((ok) => { acabar = ok; }) });
  await new Promise((ok) => setTimeout(ok, 20));
  parar.abort();
  assert.equal(paradas.length, 1);
  acabar({ status: null, stdout: "", stderr: "" });
  assert.equal((await p).parado, true); assert.equal(paradas.length, 1, "uma vez só");
});
