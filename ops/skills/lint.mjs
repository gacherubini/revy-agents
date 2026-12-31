#!/usr/bin/env node
// Brain workspace lint. Read only, only the Node standard library.
//
// Usage:
//   node ops/skills/lint.mjs          readable output (the workspace comes from BRAIN_WORKSPACE, otherwise the engine folder)
//   node ops/skills/lint.mjs --json   structured output
//
// Exits with code 1 when there is an error, so cron knows without reading the text.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { lerIntegracoesAtivas } from "../connections/integrations.mjs";
import { scriptsFromHeader, validateCases } from "./scripts.mjs";
import { sectionBody, EMPTY_MARKER, skillProblems } from "./skills.mjs";
import { lerContas } from "../claude-code/accounts.mjs";
import { moduloLigado } from "../common/client.mjs";
import { disabledModule, isEngineSkillName, skillOrigin, hasOnlyWorkspaceFiles, WORKSPACE_ONLY_FILES } from "./engine-skills.mjs";
import { raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { lerFato } from "../company/facts.mjs";
import { COM_INDICE, DATADO, citadosNoIndice, itensDoIndice } from "../company/indexes.mjs";
import { pathToFileURL } from "node:url";

const ROOT = raizDoWorkspace();
const IGNORED = new Set([".git", "node_modules", ".superpowers", ".claude", "site", "privado", "fila"]);
const FOLDERS = [...COM_INDICE, "Skills"];
// AGENTS.md plus what it tells to read. The skeleton is about 6 KB; the rest is slack
// for MEMORY.md to grow before lint asks for a fact to become a rule or go to the client.
// 8.5 KB since 2026-12-02: at 8 KB the entry reached 8185 bytes and the prospecting tool did not fit in TOOLS.md.
export const MAX_ENTRY_BYTES = 8.5 * 1024;

const DATED_FACT = /^- \d{4}-\d{2}-\d{2}: \S/;

function read(path) {
  return readFileSync(path, "utf8");
}

function isFolder(path) {
  return existsSync(path) && statSync(path).isDirectory();
}

function* markdownFiles(root, folder = root) {
  for (const name of readdirSync(folder).sort()) {
    if (IGNORED.has(name)) continue;
    const path = join(folder, name);
    if (lstatSync(path).isSymbolicLink()) continue; // skill externa linkada, fora do brain
    if (isFolder(path)) yield* markdownFiles(root, path);
    else if (name.endsWith(".md")) yield path;
  }
}

function* subfolders(folder) {
  yield folder;
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name);
    if (!name.startsWith(".") && isFolder(path)) yield* subfolders(path);
  }
}

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const c = line.match(/^([a-z_-]+):\s*(.*)$/i);
    if (c) fields[c[1]] = c[2].trim();
  }
  return fields;
}

// First column of a markdown table, only what is in backticks.
function tableIds(text) {
  const ids = new Map();
  text.split(/\r?\n/).forEach((line, i) => {
    const m = line.match(/^\s*\|\s*`([^`]+)`\s*\|/);
    if (m) ids.set(m[1], i + 1);
  });
  return ids;
}

// `motor`: a cited path that only exists in the code (ops/, site/) also counts.
export function lint(raiz = ROOT, { motor = raizDoMotor() } = {}) {
  const categorias = [];
  const rel = (path) => path.slice(raiz.length + 1).replaceAll("\\", "/");
  const category = (id, titulo, nivel = "erro") => {
    const c = { id, titulo, nivel, achados: [] };
    categorias.push(c);
    return (mensagem, arquivo = null, linha = null, extra = {}) => c.achados.push({ arquivo, linha, mensagem, ...extra });
  };

  // 1. Paths cited in backticks that do not exist
  const reportPath = category("caminhos", "Caminhos citados que não existem");
  const isPath = (token) =>
    /\.(md|mjs|py|json|sh|ps1)$/.test(token) ? token.includes("/") : FOLDERS.some((p) => token === `${p}/`);
  // A dated note, docs/historico.md and the diary are records of the day: they cite the path of then and are not rewritten.
  const isRecord = (r) => DATADO.test(r.split("/").pop()) || r === "docs/historico.md" || r === "docs/superpowers/diario.md";
  for (const file of markdownFiles(raiz)) {
    if (isRecord(rel(file))) continue;
    read(file).split(/\r?\n/).forEach((line, i) => {
      for (const [, raw] of line.matchAll(/`([^`\n]+)`/g)) {
        const token = raw.trim();
        // estado/ is runtime state, outside git by design: only exists where the brain runs (the Claude Code worktree does not have it).
        if (/[<>*| ]/.test(token) || /^(\.|~|https?:)/.test(token) || token.startsWith("estado/") || token.includes("AAAA") || !isPath(token)) continue;
        // `references/...` in Passos is checked in the quality category, with the skill message.
        if (/^Skills\/[^/]+\/SKILL\.md$/.test(rel(file)) && token.startsWith("references/")) continue;
        if (!existsSync(join(raiz, token)) && !existsSync(join(motor, token))) reportPath(`\`${token}\` não existe`, rel(file), i + 1);
      }
    });
  }


  // 1b. Composio tool names the account does not have: the agent called and heard "does not exist".
  // Name = 3+ uppercase parts with the prefix of a connected app (GMAIL_, GITHUB_...), with or without `composio...__` in front.
  // Excluded are the variables of the engine and workspace .env.example. Without config/integracoes.json, nothing to check.
  const reportToolName = category("tools", "Ferramentas citadas que não existem");
  const known = (() => {
    try {
      // Active list (config + discovered catalog); if the file does not validate, falls back to the raw, tolerant read of before.
      let c;
      try { c = lerIntegracoesAtivas(raiz).composio; } catch { c = JSON.parse(read(join(raiz, "config", "integracoes.json"))).composio; }
      if (!c) return null;
      const toolkits = c.toolkits && typeof c.toolkits === "object" ? c.toolkits : {};
      const tools = new Set([...Object.values(toolkits).flat(), ...(Array.isArray(c.tools) ? c.tools : [])].filter((t) => typeof t === "string"));
      return { tools, prefixos: Object.keys(toolkits).map((a) => `${a.toUpperCase()}_`) };
    } catch { return null; }
  })();
  if (known) {
    const variables = new Set();
    for (const base of new Set([raiz, motor])) {
      try { for (const l of read(join(base, ".env.example")).split(/\r?\n/)) { const m = l.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/); if (m) variables.add(m[1]); } } catch { /* without .env.example */ }
    }
    const targets = [join(raiz, "TOOLS.md")];
    try { for (const n of readdirSync(join(raiz, "Skills")).sort()) targets.push(join(raiz, "Skills", n, "SKILL.md")); } catch { /* without Skills */ }
    for (const file of targets) {
      if (!existsSync(file)) continue;
      read(file).split(/\r?\n/).forEach((line, i) => {
        for (const [, raw] of line.matchAll(/`([^`\n]+)`/g)) {
          const name = raw.replace(/^composio[A-Za-z0-9_-]*__/, "");
          if (!/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){2,}$/.test(name) || variables.has(name)) continue;
          if (!known.prefixos.some((p) => name.startsWith(p)) || known.tools.has(name)) continue;
          reportToolName(`\`${name}\` não é uma ferramenta da Composio deste workspace (config/integracoes.json)`, rel(file), i + 1);
        }
      });
    }
  }

  // 2. Indexes: every folder has `_indice.md`, one line per item. `semIndice` and `foraDoIndice` say the path of what the server can put in
  // the index by itself (ops/company/indexes.mjs).
  const reportIndex = category("indices", "Índices desatualizados");
  for (const topFolder of COM_INDICE) {
    if (!isFolder(join(raiz, topFolder))) {
      reportIndex(`pasta \`${topFolder}/\` não existe`, topFolder);
      continue;
    }
    for (const folder of subfolders(join(raiz, topFolder))) {
      const file = join(folder, "_indice.md");
      if (!existsSync(file)) {
        reportIndex("pasta sem `_indice.md`", rel(folder), null, { semIndice: rel(folder) });
        continue;
      }
      const cited = citadosNoIndice(read(file));
      for (const name of itensDoIndice(folder)) {
        if (!cited.has(name)) reportIndex(`\`${name}\` existe mas não está no índice`, rel(file), null, { foraDoIndice: `${rel(folder)}/${name}` });
      }
      for (const [name, line] of cited) {
        if (!existsSync(join(folder, name))) reportIndex(`\`${name}\` citado no índice mas não existe`, rel(file), line);
      }
    }
  }

  // 3. Skills/ and the SKILLS.md index
  const reportSkill = category("skills", "Skills fora de padrão");
  const reportEmpty = category("aprendizados", "Aprendizados vazios", "info");
  const reportTool = category("tools", "Tools declaradas que não existem no TOOLS.md");
  const skillsFolder = join(raiz, "Skills");
  // A symlink in Skills/ points to an external Claude Code skill (the owner's skill kit), not an agent skill.
  const names = isFolder(skillsFolder) ? readdirSync(skillsFolder).filter((n) => isFolder(join(skillsFolder, n)) && !lstatSync(join(skillsFolder, n)).isSymbolicLink()).sort() : [];
  const listed = existsSync(join(raiz, "SKILLS.md")) ? tableIds(read(join(raiz, "SKILLS.md"))) : new Map();
  const tools = existsSync(join(raiz, "TOOLS.md")) ? tableIds(read(join(raiz, "TOOLS.md"))) : new Map();
  const indexLines = existsSync(join(raiz, "SKILLS.md")) ? read(join(raiz, "SKILLS.md")).split(/\r?\n/) : [];
  for (const [name, line] of listed) {
    if ((!names.includes(name) || hasOnlyWorkspaceFiles(raiz, name)) && skillOrigin(raiz, name) !== "motor") {
      const moduleName = disabledModule(raiz, name);
      if (moduleName) reportSkill(`\`${name}\` listada no SKILLS.md, mas a skill do motor está desligada (modulos.${moduleName})`, "SKILLS.md", line);
      else reportSkill(`\`${name}\` listada no SKILLS.md mas não existe em Skills/`, "SKILLS.md", line);
    }
    const cols = (indexLines[line - 1] ?? "").split("|").map((s) => s.trim());
    if (!cols[2]) reportSkill(`\`${name}\` sem "Quando usar" no SKILLS.md`, "SKILLS.md", line);
  }
  for (const name of names) {
    const file = join(skillsFolder, name, "SKILL.md");
    if (!existsSync(file)) {
      if (isEngineSkillName(name) && readdirSync(join(skillsFolder, name)).every((item) => WORKSPACE_ONLY_FILES.includes(item))) continue;
      reportSkill(`\`Skills/${name}/\` sem SKILL.md`, `Skills/${name}`);
      continue;
    }
    if (!listed.has(name)) reportSkill(`\`${name}\` existe em Skills/ mas não está no SKILLS.md`, rel(file));
    const text = read(file);
    const fm = frontmatter(text);
    if (!fm) {
      reportSkill("frontmatter não abre o arquivo (precisa começar com `---`)", rel(file), 1);
      continue;
    }
    for (const t of (fm.tools ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!tools.has(t)) reportTool(`\`${t}\` não consta no TOOLS.md`, rel(file));
    }
    const body = (sectionBody(text, "Aprendizados") ?? "").trim();
    if (!body || EMPTY_MARKER.test(body)) reportEmpty("Aprendizados vazio", rel(file));
  }

  // 3a. Quality contract: the contract is the single source; lint only adds
  // what depends on disk (tools, references/ and the SKILL.md size).
  const reportQuality = category("skills-qualidade", "Skills fora do contrato de qualidade");
  const reportQualityInfo = category("skills-qualidade-info", "Avisos de qualidade das skills", "info");
  for (const nome of names) {
    const file = join(skillsFolder, nome, "SKILL.md");
    if (!existsSync(file)) continue;
    const text = read(file);
    const fm = frontmatter(text);
    if (!fm) continue;

    const casesFile = join(skillsFolder, nome, "casos.json");
    let casos = null;
    if (existsSync(casesFile)) {
      try {
        casos = JSON.parse(read(casesFile));
      } catch (e) {
        reportQuality(`casos.json inválido: ${e.message}`, rel(casesFile));
      }
    }
    // Only with accounts connected: off, the field sits in the file and is worth nothing.
    const contract = skillProblems({ nome, conteudo: text, casos, ...(moduloLigado("contasClaude", raiz) && { contas: lerContas(raiz) }) });
    for (const error of contract.erros) reportQuality(error, /^(caso|casos|nenhum caso)/.test(error) ? rel(casesFile) : rel(file));
    // The size warning belongs to lint, which knows whether `references/` exists; the contract's would repeat.
    for (const warning of contract.avisos.filter((a) => !/150 linhas/.test(a))) reportQualityInfo(warning, /^(caso|casos|nenhum caso)/.test(warning) ? rel(casesFile) : rel(file));

    const steps = text.match(/^## Passos\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m);
    for (const [, ref] of (steps?.[1] ?? "").matchAll(/`(references\/[^`\s]*)`/g)) {
      if (!existsSync(join(skillsFolder, nome, ref))) reportQuality(`\`${ref}\` citado no Passos não existe`, rel(file));
    }

    if (text.split(/\r?\n/).length > 150 && !isFolder(join(skillsFolder, nome, "references"))) {
      reportQualityInfo(`SKILL.md com mais de 150 linhas sem \`references/\``, rel(file));
    }
  }

  // 3b. Scripts declared in the header: each with .mjs and a valid .casos.json; nothing loose in scripts/
  const reportScript = category("scripts", "Scripts de skill fora do contrato");
  for (const name of names) {
    const file = join(skillsFolder, name, "SKILL.md");
    if (!existsSync(file)) continue;
    let declared = [];
    try { declared = scriptsFromHeader(read(file)); } catch (e) { reportScript(e.message, rel(file)); }
    const folder = join(skillsFolder, name, "scripts");
    for (const { acao } of declared) {
      for (const f of [`${acao}.mjs`, `${acao}.casos.json`]) {
        if (!existsSync(join(folder, f))) reportScript(`script declarado sem \`${f}\``, rel(file));
      }
      const cases = join(folder, `${acao}.casos.json`);
      if (existsSync(cases)) {
        try { validateCases(read(cases)); } catch (e) { reportScript(`\`${acao}.casos.json\` inválido: ${e.message}`, rel(cases)); }
      }
    }
    if (!isFolder(folder)) continue;
    const declaredNames = new Set(declared.map((d) => `${d.acao}.mjs`));
    for (const f of readdirSync(folder).sort()) {
      if (f.endsWith(".test.mjs")) reportScript(`\`${f}\` em scripts/: o teste de script agora é \`<acao>.casos.json\``, rel(join(folder, f)));
      else if (f.endsWith(".mjs") && !declaredNames.has(f)) reportScript(`\`${f}\` em scripts/ sem declaração no cabeçalho`, rel(join(folder, f)));
    }
  }

  // 4. Memory: one fact per line, with date
  const reportMemory = category("memoria", "Fatos sem data na memória");
  for (const file of markdownFiles(raiz)) {
    const r = rel(file);
    if (r !== "MEMORY.md" && !/^Spaces\/.+\/MEMORY\.md$/.test(r)) continue;
    read(file).split(/\r?\n/).forEach((line, i) => {
      if (line.startsWith("- ") && !DATED_FACT.test(line) && !(lerFato(line)?.texto)) {
        reportMemory("fato sem data (formato: `- AAAA-MM-DD: fato` ou `- AAAA-MM-DD [tipo · ...]: fato`)", r, i + 1);
      }
    });
  }

  // 5. Entry: CLAUDE.md → AGENTS.md → what it tells to read
  const reportEntry = category("entrada", "Arquivos de entrada");
  let entradaBytes = 0;
  const claudeFile = join(raiz, "CLAUDE.md");
  const claudeLines = existsSync(claudeFile) ? read(claudeFile).split(/\r?\n/).filter((l) => l.trim()) : [];
  if (claudeLines.length !== 1 || !claudeLines[0].includes("AGENTS.md")) {
    reportEntry("CLAUDE.md precisa ter uma linha só, apontando para AGENTS.md", "CLAUDE.md");
  }
  const agentsFile = join(raiz, "AGENTS.md");
  if (!existsSync(agentsFile)) {
    reportEntry("AGENTS.md não existe", "AGENTS.md");
  } else {
    const text = read(agentsFile);
    entradaBytes = Buffer.byteLength(text);
    text.split(/\r?\n/).forEach((line, i) => {
      const m = line.match(/^\s*\d+\.\s+`([A-Z_]+\.md)`/);
      if (!m) return;
      const target = join(raiz, m[1]);
      if (existsSync(target)) entradaBytes += statSync(target).size;
      else reportEntry(`\`${m[1]}\` está na ordem de leitura mas não existe`, "AGENTS.md", i + 1);
    });
    if (entradaBytes > MAX_ENTRY_BYTES) {
      const kb = (n) => (n / 1024).toFixed(1);
      reportEntry(`AGENTS.md e o que ele manda ler somam ${kb(entradaBytes)} KB (limite ${kb(MAX_ENTRY_BYTES)} KB)`, "AGENTS.md");
    }
  }

  const countFindings = (level) => categorias.filter((c) => (c.nivel === "erro") === level).reduce((n, c) => n + c.achados.length, 0);
  return { raiz, categorias, entradaBytes, contagem: { erros: countFindings(true), infos: countFindings(false) } };
}

// The errors, without warnings, in one list. The `chave` finds the same error in another run: without the line number, which changes when someone writes
// above it, and without the entry size, which changes with each fact.
export const lintErrors = (r) => r.categorias.filter((c) => c.nivel === "erro").flatMap((c) => c.achados.map((a) => ({
  ...a, regra: c.id, chave: `${c.id}|${a.arquivo ?? ""}|${c.id === "entrada" ? a.mensagem.replace(/\d+(?:\.\d+)?/g, "#") : a.mensagem}`,
})));
/** The errors of `after` that were not in `before`. The same error twice in the file, where there was one before, counts as a new one. */
export function newErrors(after, before) {
  const remaining = new Map();
  for (const { chave } of before) remaining.set(chave, (remaining.get(chave) ?? 0) + 1);
  return after.filter(({ chave }) => { const n = remaining.get(chave) ?? 0; if (n) remaining.set(chave, n - 1); return !n; });
}

// The old names, for an installation from before the English folders: during the update its code still runs and finds this file
// at the same path (ops/operations/handover.mjs).
export {
  lintErrors as errosDo, newErrors as errosNovos,
};

function print(r) {
  console.log("=== lint do brain ===");
  for (const c of r.categorias) {
    if (!c.achados.length) continue;
    console.log(`\n[${c.nivel}] ${c.titulo} (${c.achados.length})`);
    for (const a of c.achados) {
      const where = a.arquivo ? `${a.arquivo}${a.linha ? `:${a.linha}` : ""}: ` : "";
      console.log(`  - ${where}${a.mensagem}`);
    }
  }
  console.log(`\n${"-".repeat(40)}`);
  console.log(`Entrada: ${(r.entradaBytes / 1024).toFixed(1)} KB de ${(MAX_ENTRY_BYTES / 1024).toFixed(1)} KB`);
  console.log(`Total: ${r.contagem.erros} erro(s) | ${r.contagem.infos} info`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const r = lint();
  if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else print(r);
  process.exitCode = r.contagem.erros ? 1 : 0; // no process.exit: it cuts the output still going through the pipe
}
