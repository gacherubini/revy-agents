#!/usr/bin/env node
// Blind comparison, for the owner: node ops/evals/user/blind.mjs <base> <new>
// Writes cego.html (a single file, A/B drawn) and cego-chave.json in estado/evals-usuario/. The key is not printed.
// Then: blind.mjs --conferir "1:A,5:B,9:E" shows who won.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../../common/roots.mjs";
import { USER_CASES } from "./cases.mjs";
import { readRound } from "./compare.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Only the `cego` cases. In each, the first conversation of each round; `draw() < 0.5` puts the base in A.
export function buildBlind(base, newRound, draw = Math.random) {
  const chave = [];
  const blocks = [];
  for (const testCase of USER_CASES.filter((c) => c.cego)) {
    const pick = (r) => r.resultados.filter((x) => x.numero === testCase.numero).sort((a, b) => a.rodada - b.rodada)[0];
    const [rb, rn] = [pick(base), pick(newRound)];
    if (!rb || !rn) continue;
    const baseIsA = draw() < 0.5;
    const [a, b] = baseIsA ? [rb, rn] : [rn, rb];
    chave.push({ numero: testCase.numero, A: baseIsA ? base.rotulo : newRound.rotulo, B: baseIsA ? newRound.rotulo : base.rotulo });
    blocks.push(`<section><h2>${chave.length}. ${esc(testCase.pergunta)}</h2>
<div class="par"><article><h3>A</h3><pre>${esc(a.texto)}</pre></article><article><h3>B</h3><pre>${esc(b.texto)}</pre></article></div>
<p class="op"><label><input type="radio" name="c${testCase.numero}" value="A"> A é melhor</label> <label><input type="radio" name="c${testCase.numero}" value="B"> B é melhor</label> <label><input type="radio" name="c${testCase.numero}" value="E"> Empate</label></p></section>`);
  }
  const numbers = chave.map((c) => c.numero);
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Qual resposta é melhor?</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:1000px;margin:2rem auto;padding:0 1rem}.par{display:grid;grid-template-columns:1fr 1fr;gap:1rem}article{border:1px solid #ccc;border-radius:8px;padding:.5rem 1rem}pre{white-space:pre-wrap;font:inherit}.op label{margin-right:1.5rem}button{font:inherit;padding:.5rem 1rem}</style>
<h1>Qual resposta é melhor?</h1><p>Leia as duas e marque. A ordem foi sorteada.</p>
${blocks.join("\n")}
<p><button id="copiar">Copiar minhas escolhas</button> <output id="saida"></output></p>
<script>const nums=${JSON.stringify(numbers)};document.getElementById("copiar").onclick=async()=>{const e=nums.map((n)=>{const m=document.querySelector('input[name="c'+n+'"]:checked');return m?n+":"+m.value:null}).filter(Boolean).join(",");try{await navigator.clipboard.writeText(e)}catch{}document.getElementById("saida").textContent=e||"nada marcado ainda"};</script></html>`;
  return { html, chave };
}

// Choices "1:A,5:B,9:E" + the draw key = score per round.
export function scoreChoices(choices, key) {
  const score = { empate: 0 };
  for (const pair of String(choices).split(",").map((s) => s.trim()).filter(Boolean)) {
    const [n, v] = pair.split(":");
    const item = key.chave.find((c) => String(c.numero) === n);
    if (!item || !["A", "B", "E"].includes(v)) throw new Error(`escolha inválida: ${pair}`);
    if (v === "E") score.empate++;
    else { const r = item[v]; score[r] = (score[r] ?? 0) + 1; }
  }
  return score;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const folder = join(raizDoMotor(), "estado", "evals-usuario");
  const args = process.argv.slice(2);
  if (args[0] === "--conferir") {
    const key = JSON.parse(readFileSync(join(folder, "cego-chave.json"), "utf8"));
    console.log(scoreChoices(args[1] ?? "", key));
  } else if (args.length === 2) {
    const base = readRound(args[0]), newRound = readRound(args[1]);
    const { html, chave } = buildBlind(base, newRound);
    writeFileSync(join(folder, "cego.html"), html);
    writeFileSync(join(folder, "cego-chave.json"), JSON.stringify({ chave }));
    console.log(`Gravei ${join(folder, "cego.html")} (${chave.length} casos). Abra, marque e use "Copiar minhas escolhas".`);
  } else { console.error('uso: blind.mjs <base> <nova>  |  blind.mjs --conferir "1:A,5:B"'); process.exit(2); }
}
