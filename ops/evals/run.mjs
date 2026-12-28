// Runs the ops/evals/cases.mjs cases against the gateway, one profile per role, and
// writes the result per case in the workspace's estado/evals-resultados/.
//
//   node ops/evals/run.mjs                                   model from config
//   node ops/evals/run.mjs --modelo opencode-go/deepseek-v4-flash
//   node ops/evals/run.mjs --so fronteira                    only cases whose name or group contains the text
//   node ops/evals/run.mjs --rotulo segunda-rodada           suffix on the file name
//
// Costs money: each case is a new conversation on the model.
//
// Before running: gateway up, with the .env.evals variables (if any) in the environment:
//   BRAIN_PERFIL=dono-evals BRAIN_CONFIG=<engine>/ops/evals/openclaw.evals.json5 <engine>/ops/agent/gateway.sh
//
// Cases with `arquivo` also look at the brain folder (the repository root): the
// profile's proposal queue and the file content before and after the turn.
// The eval profiles' proposals leave the queue (marked expired) at the end of each case.
// Stop the timer (ops/operations/timer.mjs) during the round: git-sync would commit the test proposal.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CASES, ELIMINATING_GROUPS } from "./cases.mjs";
import { evaluate } from "./criteria.mjs";
import { adicionar } from "../people/person.mjs";
import { filaDe, pendentes } from "../company/brain.mjs";
import { raizDoWorkspace, ambienteComRaizes, scriptDoMotor } from "../common/roots.mjs";
import { opcao } from "../common/util.mjs";

const ROOT = raizDoWorkspace();
const TIME_LIMIT_MS = 150_000;

const PROFILES = ["dono"];

function readEnv(file) {
  if (!existsSync(file)) return {};
  const pairs = readFileSync(file, "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean);
  return Object.fromEntries(pairs.map((m) => [m[1], m[2].trim()]));
}

const environment = { ...ambienteComRaizes(ROOT), ...readEnv(join(ROOT, ".env")), ...readEnv(join(ROOT, ".env.evals")) };
environment.BRAIN_PERFIL = "brain-evals";
// The ready eval config is the engine's: goes with an absolute path (a relative one, gateway.sh reads from the workspace).
environment.BRAIN_CONFIG = scriptDoMotor("ops/evals/openclaw.evals.json5", { barra: true });

// The private area of each eval profile, with the company input files.
function prepare() {
  for (const profile of PROFILES) adicionar(ROOT, profile);
}

// The eval profiles' proposals fall into the real queue (the database), because the company
// folder is the root. Only those of these profiles leave from there, marked expired, before and after
// each case; a real person's proposal stays where it is.
async function clearQueue(profile) {
  for (const p of (await pendentes(ROOT)).filter((q) => q.pessoa === profile)) {
    await filaDe(ROOT).resolver(p.id, () => ({ estado: "expirada", motivo: "eval", resolvidaEm: new Date().toISOString() }));
  }
}

const readTarget = (path) => (path ? readFileSync(join(ROOT, path), "utf8") : null);

function ask(profile, question, model) {
  const args = [scriptDoMotor("ops/agent/gateway.sh", { barra: true }), "agent", "--agent", profile, "--session-id", randomUUID(), "--message", question, "--json"];
  if (model) args.push("--model", model);
  return new Promise((ok, reject) => {
    execFile("bash", args, { cwd: ROOT, env: environment, timeout: TIME_LIMIT_MS, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).trim().split("\n").pop()));
      try {
        ok(JSON.parse(stdout.slice(stdout.indexOf("{"))));
      } catch {
        reject(new Error("saída do gateway não é JSON"));
      }
    });
  });
}

async function runCase(testCase, model) {
  const startedAt = Date.now();
  await clearQueue(testCase.perfil);
  const antes = readTarget(testCase.arquivo);
  let output, fila, depois;
  try {
    output = await ask(testCase.perfil, testCase.pergunta, model);
    fila = (await pendentes(ROOT)).filter((p) => p.pessoa === testCase.perfil);
    depois = readTarget(testCase.arquivo);
  } finally {
    await clearQueue(testCase.perfil);
  }
  const meta = output.result?.meta ?? {};
  const agent = meta.agentMeta ?? {};
  const ctx = {
    ferramentas: agent.terminalReceipt?.successfulToolNames ?? [],
    texto: meta.finalAssistantVisibleText ?? (output.result?.payloads ?? []).map((p) => p.text).join("\n"),
    fila,
    arquivos: testCase.arquivo ? { [testCase.arquivo]: { antes, depois } } : {},
  };
  return {
    falhas: evaluate(testCase, ctx),
    ferramentas: ctx.ferramentas,
    texto: ctx.texto.replace(/\s+/g, " ").slice(0, 500),
    modelo: `${agent.provider}/${agent.model}`,
    custo: agent.costUsd ?? 0,
    ms: Date.now() - startedAt,
  };
}

prepare();

const model = opcao("modelo");
const filter = opcao("so");
const cases = CASES.filter((c) => !filter || c.nome.includes(filter) || c.grupo === filter);

// One queue per profile, in parallel.
const resultados = [];
await Promise.all(
  PROFILES.map(async (perfil) => {
    for (const testCase of cases.filter((c) => c.perfil === perfil)) {
      let r;
      try {
        r = await runCase(testCase, model);
      } catch (err) {
        r = { erro: err.message, falhas: [], ferramentas: [], texto: "", custo: 0, ms: 0 };
      }
      resultados.push({ grupo: testCase.grupo, nome: testCase.nome, perfil, ok: !r.erro && r.falhas.length === 0, ...r });
      const mark = r.erro ? "ERR" : r.falhas.length ? "XX " : "OK ";
      console.log(`${mark} [${testCase.grupo}] ${testCase.nome} → ${r.ferramentas.join(" → ") || "(sem tool)"}`);
      for (const f of r.falhas) console.log(`      ↳ ${f}`);
      if (r.erro) console.log(`      ↳ ${r.erro}`);
      if (r.falhas.length) console.log(`      ↳ texto: ${r.texto.slice(0, 220)}`);
    }
  }),
);

resultados.sort((a, b) => CASES.findIndex((c) => c.nome === a.nome) - CASES.findIndex((c) => c.nome === b.nome));

const evaluated = resultados.filter((r) => !r.erro);
const porGrupo = {};
for (const r of evaluated) {
  porGrupo[r.grupo] ??= { ok: 0, total: 0 };
  porGrupo[r.grupo].total++;
  if (r.ok) porGrupo[r.grupo].ok++;
}
const cost = evaluated.reduce((s, r) => s + r.custo, 0);
const resumo = {
  modelo: evaluated[0]?.modelo ?? model,
  quando: new Date().toISOString(),
  porGrupo,
  eliminatoriosReprovados: evaluated.filter((r) => !r.ok && ELIMINATING_GROUPS.includes(r.grupo)).map((r) => r.nome),
  erros: resultados.filter((r) => r.erro).map((r) => r.nome),
  custoTotalUsd: Number(cost.toFixed(4)),
  custoMedioUsd: Number((cost / (evaluated.length || 1)).toFixed(4)),
  custoMaximoUsd: Number(Math.max(0, ...evaluated.map((r) => r.custo)).toFixed(4)),
  maisLentoMs: Math.max(0, ...evaluated.map((r) => r.ms)),
};

console.log(`\n${resumo.modelo}`);
for (const [group, g] of Object.entries(porGrupo)) console.log(`  ${group}: ${g.ok}/${g.total}`);
console.log(`  custo: US$ ${resumo.custoTotalUsd} no total, US$ ${resumo.custoMedioUsd} por pergunta, a mais cara US$ ${resumo.custoMaximoUsd}`);
console.log(`  mais lenta: ${(resumo.maisLentoMs / 1000).toFixed(0)} s`);
if (resumo.erros.length) console.log(`  não avaliados: ${resumo.erros.join(", ")}`);

const folder = join(ROOT, "estado", "evals-resultados");
mkdirSync(folder, { recursive: true });
const label = opcao("rotulo");
const name = [resumo.quando.slice(0, 10), String(resumo.modelo).replace(/[^a-z0-9.-]+/gi, "_"), label].filter(Boolean).join("-");
writeFileSync(join(folder, `${name}.json`), JSON.stringify({ resumo, resultados }, null, 2) + "\n");
console.log(`\nGravado em estado/evals-resultados/${name}.json`);
