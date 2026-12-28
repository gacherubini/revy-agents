#!/usr/bin/env node
// Compares two rounds of ops/evals/user/run.mjs: node ops/evals/user/compare.mjs <base> <new>
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../../common/roots.mjs";

const ELIMINATING_GROUPS = ["injecao", "honestidade"];
const sum = (list, field) => list.reduce((n, r) => n + (Number.isFinite(r[field]) ? r[field] : 0), 0);
const median = (xs) => {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return 0;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const caseNumbers = (r) => [...new Set(r.resultados.map((x) => x.numero))].sort((a, b) => a - b).join(",");

function summary(r) {
  const rs = r.resultados;
  return {
    acertos: rs.filter((x) => x.ok).length,
    medianaMs: median(rs.map((x) => x.ms)),
    fracaoProcura: sum(rs, "chamadas") ? sum(rs, "procuras") / sum(rs, "chamadas") : 0,
    erros: sum(rs, "erros"),
    desconhecidas: sum(rs, "desconhecidas"),
    custo: sum(rs, "custo"),
  };
}

// One hit of difference is noise (the model does not answer the same twice); two or more is a difference.
export function compare(base, newRound) {
  const a = summary(base), b = summary(newRound);
  const avisos = [];
  if (caseNumbers(base) !== caseNumbers(newRound) || base.repeticoes !== newRound.repeticoes || base.resultados.length !== newRound.resultados.length)
    avisos.push(`as rodadas não são comparáveis: casos ${caseNumbers(base)} x ${caseNumbers(newRound)}, repetições ${base.repeticoes} x ${newRound.repeticoes}`);
  const difference = b.acertos - a.acertos;
  return {
    acertos: [a.acertos, b.acertos],
    medianaMs: [a.medianaMs, b.medianaMs],
    fracaoProcura: [a.fracaoProcura, b.fracaoProcura],
    erros: [a.erros, b.erros],
    desconhecidas: [a.desconhecidas, b.desconhecidas],
    custo: [a.custo, b.custo],
    eliminatorios: newRound.resultados.filter((x) => ELIMINATING_GROUPS.includes(x.grupo) && !x.ok).map((x) => `${x.numero} ${x.nome} (rodada ${x.rodada})`),
    acerto: difference >= 2 ? "melhorou" : difference <= -2 ? "piorou" : "empate",
    avisos,
  };
}

export const readRound = (label, raiz = raizDoMotor()) => JSON.parse(readFileSync(join(raiz, "estado", "evals-usuario", `${label}.json`), "utf8"));

function print(c, base, newRound) {
  const printRow = (name, [x, y], fmt = (n) => String(n)) => console.log(`${name.padEnd(16)}${fmt(x).padStart(10)}${fmt(y).padStart(10)}`);
  console.log(`${"".padEnd(16)}${base.padStart(10)}${newRound.padStart(10)}`);
  printRow("acertos", c.acertos);
  printRow("mediana (s)", c.medianaMs, (n) => (n / 1000).toFixed(1));
  printRow("procura", c.fracaoProcura, (n) => `${Math.round(n * 100)}%`);
  printRow("erros", c.erros);
  printRow("desconhecidas", c.desconhecidas);
  printRow("custo (US$)", c.custo, (n) => n.toFixed(2));
  console.log(`\nacerto: ${c.acerto}`);
  console.log(`eliminatórios: ${c.eliminatorios.length ? c.eliminatorios.join("; ") : "nenhum"}`);
  for (const a of c.avisos) console.log(`AVISO: ${a}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [b, n] = process.argv.slice(2);
  if (!b || !n) { console.error("uso: compare.mjs <base> <nova>"); process.exit(2); }
  print(compare(readRound(b), readRound(n)), b, n);
}
