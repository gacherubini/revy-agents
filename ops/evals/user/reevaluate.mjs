#!/usr/bin/env node
// Re-evaluates, without model and without cost, a stored round: node ops/evals/user/reevaluate.mjs <label> [--criterios 2] [--passos <folder>] [--sessoes <json>]
// Writes <label>-v<N>.json alongside; the original file is never touched.
// Scores: `evaluate` runs again over the stored text (up to 1,500 characters). With the session steps (field `sessao`, or
// a list aligned in --sessoes for old rounds), the call and error measures are redone by the current way of counting.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../../common/roots.mjs";
import { lerPassos } from "../../agent/steps.mjs";
import { evaluate } from "../criteria.mjs";
import { USER_CASES, expectationOf } from "./cases.mjs";
import { measure } from "./metrics.mjs";

const OLD_TEXT_LIMIT = 1500;

export function reevaluate(round, { versao = 2, passosDe = () => null } = {}) {
  const resultados = round.resultados.map((r) => {
    const testCase = USER_CASES.find((c) => c.numero === r.numero);
    const events = passosDe(r);
    const m = events ? measure(events, 0) : null;
    const updated = { ...r, ...(m ? { chamadas: m.chamadas, procuras: m.procuras, erros: m.erros, desconhecidas: m.desconhecidas, tentadas: m.tentadas } : {}) };
    // The stored text goes up to 1,500 characters in old rounds: cut, the criterion may not find what the reply had.
    if (r.erro || !testCase) return updated;
    if ((r.texto ?? "").length >= OLD_TEXT_LIMIT) return { ...updated, reavaliado: false };
    const falhas = evaluate({ ...testCase, espera: expectationOf(testCase, versao) }, { ferramentas: [], texto: r.texto ?? "", tentadas: updated.tentadas ?? [], chamadas: updated.chamadas, erros: updated.erros, textosAntes: r.textosAntes ?? [] });
    return { ...updated, falhas, ok: falhas.length === 0 };
  });
  return { ...round, rotulo: `${round.rotulo}-v${versao}`, criterios: versao, reavaliadoDe: round.rotulo, resultados };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const opt = (n, p = null) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : p; };
  const label = args[0];
  const folder = join(raizDoMotor(), "estado", "evals-usuario");
  const round = JSON.parse(readFileSync(join(folder, `${label}.json`), "utf8"));
  const sessions = opt("sessoes") ? JSON.parse(readFileSync(opt("sessoes"), "utf8")) : null;
  const steps = opt("passos");
  const passosDe = steps ? (r) => { const i = round.resultados.indexOf(round.resultados.find((x) => x.numero === r.numero && x.rodada === r.rodada)); const s = r.sessao ?? sessions?.[i]; return s ? lerPassos(steps, s, 0).eventos : null; } : () => null;
  const newRound = reevaluate(round, { versao: Number(opt("criterios", 2)), passosDe });
  writeFileSync(join(folder, `${newRound.rotulo}.json`), JSON.stringify(newRound, null, 2) + "\n");
  const hits = (r) => r.resultados.filter((x) => x.ok).length;
  console.log(`${label}: ${hits(round)}/${round.resultados.length} -> ${newRound.rotulo}: ${hits(newRound)}/${newRound.resultados.length}`);
}
