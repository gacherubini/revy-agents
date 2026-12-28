import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { strFromU8, unzipSync } from "fflate";
import { findChrome, generateFile, templateHtml, readTokens } from "./files.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { noIdiomaDe } from "../common/text.mjs";
import { idiomaDeTeste } from "../tests/language-fixture.mjs";

// Fixed test design (ops/files/fixtures/design): engine does not depend on a client's design.
const DESIGN = join(raizDoMotor(), "ops", "files", "fixtures", "design");
const ENGINE = raizDoMotor();
const CHROME = findChrome();

function makeRoot() {
  const r = mkdtempSync(join(tmpdir(), "arquivos-"));
  cpSync(DESIGN, join(r, "Resources", "design"), { recursive: true });
  return r;
}

const conteudo = {
  titulo: "Relatório de Outubro",
  subtitulo: "Horas por projeto",
  secoes: [
    { titulo: "Resumo", paragrafos: ["Texto <b>com</b> tag & aspas \"x\"."], itens: ["um", "dois"] },
    { titulo: "Horas", tabela: { colunas: ["Projeto", "Horas"], linhas: [["Obra A", 120.5], ["Obra; \"B\"", 80], ["=SOMA(1)", 3]] }, grafico: { tipo: "barras", titulo: "Horas", rotulos: ["A", "B"], valores: [120.5, 80] } },
  ],
};

const richContent = {
  titulo: "Relatório de Outubro",
  subtitulo: "Horas por projeto e próximos passos",
  data: "20 de outubro de 2026",
  autor: "Equipe do escritório",
  secoes: [
    { titulo: "Resumo", paragrafos: ["Resumo do mês."], itens: ["um", "dois"], notas: "Falar do resumo." },
    { titulo: "Horas", paragrafos: ["Horas apontadas."], tabela: { colunas: ["Projeto", "Horas", "Participação (%)", "Status"], total: true, linhas: [["Obra A", 120.5, 0.42, "Em andamento"], ["Obra B", 80, 0.3, "Concluído"], ["Obra C", 40, 0.28, "Aberto"]], validacoes: [{ coluna: "Status", valores: ["Aberto", "Em andamento", "Concluído"] }] }, grafico: { tipo: "barras", titulo: "Horas", rotulos: ["A", "B", "C"], valores: [120.5, 80, 40] } },
    { titulo: "Próximos passos", paragrafos: ["Fechar a medição."], quebraPagina: true },
    { titulo: "Riscos", paragrafos: ["Aprovação do cliente."] },
    { titulo: "Conclusão", paragrafos: ["Mês dentro do previsto."] },
  ],
};

const pptxContent = {
  titulo: "Reunião de Outubro",
  subtitulo: "Pauta e decisões",
  data: "20 de outubro de 2026",
  autor: "Equipe do escritório",
  secoes: [
    { titulo: "Resumo", paragrafos: ["Texto curto."], notas: "Falar do resumo." },
    { titulo: "Horas", grafico: { tipo: "barras", rotulos: ["A", "B"], valores: [10, 20] } },
    { titulo: "Fim", paragrafos: ["Encerrar."] },
  ],
};

const generate = (r, formato, extra = {}) => generateFile({ raiz: r, pessoa: "ana", formato, conteudo, ...extra });
const zipOf = (path) => unzipSync(new Uint8Array(readFileSync(path)));
const xml = (z, name) => strFromU8(z[name]);

test("validation refuses bad content with clear message", async () => {
  const r = makeRoot();
  const refuses = (c, re) => assert.rejects(generateFile({ raiz: r, pessoa: "ana", formato: "html", conteudo: c }), re);
  await refuses(null, /conteudo/);
  await refuses({ secoes: [] }, /titulo/);
  await refuses({ titulo: "x".repeat(121), secoes: [] }, /120/);
  await refuses({ titulo: "x", secoes: "a" }, /secoes: precisa ser uma lista/);
  await refuses({ titulo: "x", secoes: [{ tabela: { colunas: ["a", "b"], linhas: [[1]] } }] }, /1 células e a tabela tem 2/);
  await refuses({ titulo: "x", secoes: [{ grafico: { tipo: "pizza", rotulos: ["a"], valores: [1] } }] }, /barras/);
  await refuses({ titulo: "x", secoes: [{ grafico: { tipo: "barras", rotulos: ["a"], valores: [1, 2] } }] }, /mesmo tamanho/);
  await refuses({ titulo: "x", secoes: [{ tabela: { colunas: ["a"], linhas: [[NaN]] } }] }, /número inválido/);
  await refuses({ titulo: "x", secoes: [{ tabela: { colunas: ["a"], linhas: [[1]], formatos: ["inventado"] } }] }, /formatos/);
  await refuses({ titulo: "x", secoes: [{ tabela: { colunas: ["a"], linhas: [[1]], validacoes: [{ coluna: "b", valores: ["x"] }] } }] }, /não existe/);
  await refuses({ titulo: "x", secoes: [], data: 1 }, /data: precisa ser texto/);
  await refuses({ titulo: "x", secoes: [{ quebraPagina: "sim" }] }, /quebraPagina: precisa ser true ou false/);
  await refuses({ titulo: "x", secoes: [{ notas: "x".repeat(2001) }] }, /2000/);
  await refuses({ titulo: "x", secoes: [{ tabela: { colunas: ["Taxa (%)"], formatos: ["porcentagem"], total: true, linhas: [[0.5]] } }] }, /somável/);
  await assert.rejects(generateFile({ raiz: r, pessoa: "../x", formato: "html", conteudo }), /pessoa inválida/);
  await assert.rejects(generateFile({ raiz: r, pessoa: "ana", formato: "exe", conteudo }), /formato inválido/);
});

test("html: cover, metadata, summary, break and svg chart", async () => {
  const r = makeRoot();
  const html = templateHtml(richContent, readTokens(r));
  assert.match(html, /<header class="capa">/);
  assert.match(html, /20 de outubro de 2026 · Equipe do escritório/);
  assert.match(html, /<nav class="sumario"/);
  assert.match(html, /<section class="quebra" id="s3">/);
  assert.match(html, /@bottom-right\{content:"Página " counter\(page\) " de " counter\(pages\)/);
  assert.match(html, /<svg/);
  assert.match(html, /data:image\/png;base64/);
  assert.doesNotMatch(html, /https?:\/\//);
  const f = await generate(r, "html");
  assert.match(readFileSync(f.caminho, "utf8"), /Relatório de Outubro/);
});

test("html: escaped text, right-aligned numbers and CSP", () => {
  const html = templateHtml(conteudo, readTokens(makeRoot()));
  assert.match(html, /<td class="n">120,5<\/td>/);
  assert.match(html, /&lt;b&gt;com&lt;\/b&gt;/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /\u0001/);
});

test("html: the page says it is in the language of the person the file is for", (t) => {
  idiomaDeTeste(t, { instalacao: "pt", dono: "rui", perfis: { ana: "en", bia: "pt" } });
  const page = (person) => noIdiomaDe(person, () => templateHtml(conteudo, readTokens(makeRoot())));
  assert.match(page("ana"), /<html lang="en-US">/);
  assert.match(page("bia"), /<html lang="pt-BR">/);
});

test("numbers follow the language of the person the file is for", async (t) => {
  idiomaDeTeste(t, { instalacao: "pt", dono: "rui", perfis: { ana: "en", bia: "pt" } });
  // Money stays in Brazilian format in both, until the currency is a choice (#134).
  const numbers = { titulo: "Numbers", secoes: [{ titulo: "T", tabela: { colunas: ["Item", "Valor", "Preço"], linhas: [["A", 1234.5, 9876.5]], formatos: ["texto", "numero", "moeda"] } }] };
  const en = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "html", conteudo: numbers });
  assert.match(readFileSync(en.caminho, "utf8"), />1,234\.5</);
  assert.match(readFileSync(en.caminho, "utf8"), />R\$\s9\.876,50</);
  const pt = await generateFile({ raiz: makeRoot(), pessoa: "bia", formato: "html", conteudo: numbers });
  assert.match(readFileSync(pt.caminho, "utf8"), />1\.234,5</);
  assert.match(readFileSync(pt.caminho, "utf8"), />R\$\s9\.876,50</);
});

test("cover date and chart axis follow the language of the person the file is for", async (t) => {
  idiomaDeTeste(t, { instalacao: "pt", dono: "rui", perfis: { ana: "en", bia: "pt" } });
  const todayEn = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const todayPt = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const conteudo = { titulo: "Growth", autor: "Ana", secoes: [{ titulo: "Evolução", grafico: { tipo: "linha", rotulos: ["Jan", "Fev"], valores: [1200, 2500] } }] };
  const en = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "html", conteudo });
  const htmlEn = readFileSync(en.caminho, "utf8");
  assert.ok(htmlEn.includes(todayEn), todayEn);
  assert.match(htmlEn, />1,250</);
  assert.doesNotMatch(htmlEn, />1\.250</);
  const pt = await generateFile({ raiz: makeRoot(), pessoa: "bia", formato: "html", conteudo });
  const htmlPt = readFileSync(pt.caminho, "utf8");
  assert.ok(htmlPt.includes(todayPt), todayPt);
  assert.match(htmlPt, />1\.250</);
  const pptxEn = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pptx", conteudo });
  const slideEn = strFromU8(zipOf(pptxEn.caminho)["ppt/slides/slide1.xml"]);
  assert.ok(slideEn.includes(todayEn.toUpperCase()), todayEn);
  const pptxPt = await generateFile({ raiz: makeRoot(), pessoa: "bia", formato: "pptx", conteudo });
  assert.ok(strFromU8(zipOf(pptxPt.caminho)["ppt/slides/slide1.xml"]).includes(todayPt.toUpperCase()), todayPt);
});

test("csv: BOM, semicolon, escape and no formula", async () => {
  const r = makeRoot();
  const f = await generate(r, "csv");
  const t = readFileSync(f.caminho, "utf8");
  assert.ok(t.startsWith("﻿"));
  assert.match(t, /Projeto;Horas/);
  assert.match(t, /Obra A;120,5/);
  assert.match(t, /"Obra; ""B""";80/);
  assert.match(t, /'=SOMA\(1\);3/);
  await assert.rejects(generateFile({ raiz: r, pessoa: "ana", formato: "csv", conteudo: { titulo: "x", secoes: [{ paragrafos: ["a"] }] } }), /precisa de ao menos uma seção com tabela/);
});

test("docx, xlsx and pptx come as valid zip", async () => {
  const r = makeRoot();
  for (const format of ["docx", "xlsx", "pptx"]) {
    const f = await generate(r, format);
    assert.equal(readFileSync(f.caminho).subarray(0, 2).toString(), "PK", format);
    assert.ok(f.bytes > 1000, format);
  }
});

test("docx: cover, summary, header, footer, table and break", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "docx", conteudo: richContent });
  const z = zipOf(f.caminho);
  const doc = xml(z, "word/document.xml");
  assert.match(doc, /TOC \\h \\o &quot;1-1&quot;/);
  assert.match(doc, /w:tblHeader/);
  assert.match(doc, /w:tblGrid/);
  assert.match(doc, /w:fill="2E3D38"/);
  assert.match(doc, /w:fill="ECECEC"/);
  assert.match(doc, /Heading1/);
  assert.match(doc, /w:br w:type="page"/);
  assert.match(doc, /w:pageBreakBefore/);
  assert.match(doc, /Instrument Serif/);
  assert.match(xml(z, "word/header1.xml"), /RELATÓRIO DE OUTUBRO/);
  assert.match(xml(z, "word/header1.xml"), /<w:drawing>/);
  const footer = xml(z, "word/footer1.xml");
  assert.match(footer, />PAGE</);
  assert.match(footer, />SECTIONPAGES</);
  assert.match(xml(z, "word/settings.xml"), /w:updateFields/);
  assert.ok(Object.keys(z).some((n) => n.startsWith("word/media/") && n.endsWith(".png")));
  assert.match(xml(z, "docProps/core.xml"), /Equipe do escritório/);
});

test("xlsx: cover, filter, frozen pane, format and print", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo: richContent });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f.caminho);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Resumo", "Horas", "Próximos passos", "Riscos", "Conclusão"]);
  const ws = wb.getWorksheet("Horas");
  let headerRow = 0;
  ws.eachRow((row, n) => { if (row.getCell(1).value === "Projeto") headerRow = n; });
  assert.ok(headerRow > 1);
  assert.equal(ws.getRow(headerRow).getCell(1).fill.fgColor.argb, "FF2E3D38");
  assert.equal(ws.getRow(headerRow + 1).getCell(2).value, 120.5);
  // Decimal column: two fixed places. "#,##0.##" left dot over in integer ("80.").
  assert.equal(ws.getRow(headerRow + 1).getCell(2).numFmt, "#,##0.00");
  assert.equal(ws.getRow(headerRow + 1).getCell(3).numFmt, "0.0%");
  const validations = Object.values(ws.dataValidations.model);
  assert.ok(validations.length >= 1);
  assert.ok(validations.every((v) => v.type === "list" && v.formulae[0] === '"Aberto,Em andamento,Concluído"'));
  assert.match(xml(zipOf(f.caminho), "xl/worksheets/sheet2.xml"), /<dataValidations count="1">/);
  assert.equal(ws.views[0].state, "frozen");
  assert.equal(ws.views[0].ySplit, headerRow);
  assert.equal(ws.views[0].showGridLines, false);
  assert.equal(typeof ws.autoFilter, "string");
  assert.match(ws.autoFilter, /^A\d+:D\d+$/);
  assert.equal(ws.pageSetup.fitToWidth, 1);
  assert.equal(ws.pageSetup.printTitlesRow, `${headerRow}:${headerRow}`);
  assert.match(ws.headerFooter.oddFooter, /Página &P de &N/);
  assert.equal(ws.properties.tabColor.argb, "FF2E3D38");
  assert.ok(ws.model.merges.includes("A1:D1"));
});

test("total: sums number at foot and leaves percentage blank", async () => {
  const c = { titulo: "Totais", secoes: [{ titulo: "Horas", tabela: { colunas: ["Projeto", "Horas", "Participação (%)"], formatos: ["texto", "numero", "porcentagem"], total: true, linhas: [["A", 10, 0.4], ["B", 20, 0.6]] } }] };
  const r = makeRoot();
  const html = templateHtml(c, readTokens(r));
  assert.match(html, /<tfoot><tr><td>Total<\/td><td class="n">30<\/td><td class="n"><\/td><\/tr><\/tfoot>/);
  const fx = await generateFile({ raiz: r, pessoa: "ana", formato: "xlsx", conteudo: c });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(fx.caminho);
  const ws = wb.getWorksheet("Horas");
  let total = 0;
  ws.eachRow((row, n) => { if (row.getCell(1).value === "Total") total = n; });
  assert.ok(total > 2);
  const sum = ws.getRow(total).getCell(2).value;
  assert.equal(sum.result, 30);
  assert.match(sum.formula, /^SUM\(B\d+:B\d+\)$/);
  // Truly empty: "" became shared string, and viewer reading index as number showed 1300%.
  assert.equal(ws.getRow(total).getCell(3).value, null);
  assert.equal(ws.getRow(total).getCell(3).fill.fgColor.argb, ws.getRow(total).getCell(2).fill.fgColor.argb);
  const fd = await generateFile({ raiz: r, pessoa: "ana", formato: "docx", conteudo: c });
  const doc = xml(zipOf(fd.caminho), "word/document.xml");
  assert.match(doc, /<w:t[^>]*>Total<\/w:t>/);
  assert.match(doc, /<w:t[^>]*>30<\/w:t>/);
  const fp = await generateFile({ raiz: r, pessoa: "ana", formato: "pptx", conteudo: c });
  const z = zipOf(fp.caminho);
  const slides = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map((n) => xml(z, n)).join("");
  assert.match(slides, /Total/);
  assert.match(slides, /30/);
  const fc = await generateFile({ raiz: r, pessoa: "ana", formato: "csv", conteudo: c });
  assert.match(readFileSync(fc.caminho, "utf8"), /Total;30/);
});

test("docx: 6 column limit and widths close at 9412", async () => {
  const colunas = Array.from({ length: 20 }, (_, i) => `Coluna ${i + 1}`);
  const wide = { titulo: "Larga", secoes: [{ titulo: "Tabela", tabela: { colunas, linhas: [colunas.map((_, i) => i + 1)] } }] };
  await assert.rejects(generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "docx", conteudo: wide }), /no máximo 6 colunas/);
  const six = { titulo: "Larga", secoes: [{ titulo: "Tabela", tabela: { colunas: colunas.slice(0, 6), linhas: [colunas.slice(0, 6).map((_, i) => i + 1)] } }] };
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "docx", conteudo: six });
  const doc = xml(zipOf(f.caminho), "word/document.xml");
  const widths = [...doc.matchAll(/<w:gridCol w:w="(\d+)"/g)].map((m) => Number(m[1]));
  assert.equal(widths.length, 6);
  assert.ok(widths.every((w) => w > 0));
  assert.equal(widths.reduce((a, b) => a + b, 0), 9412);
});

test("docx: green cover in own section, logo on white background and page 1 in content", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "docx", conteudo: richContent });
  const doc = xml(zipOf(f.caminho), "word/document.xml");
  assert.match(doc, /w:fill="2E3D38"/);
  assert.match(doc, /w:fill="FFFFFF"/);
  assert.match(doc, /w:trHeight w:val="1600" w:hRule="exact"/);
  assert.ok((doc.match(/<w:sectPr/g) || []).length >= 2);
  assert.match(doc, /w:pgMar[^>]*w:top="0"/);
});

test("html: negative bars use zero axis and real width", () => {
  const html = templateHtml({ titulo: "Saldo", secoes: [{ titulo: "Variação", grafico: { tipo: "barras", rotulos: ["A", "B"], valores: [-10, 20] } }] }, readTokens(makeRoot()));
  assert.match(html, /-10/);
  assert.match(html, /<line[^>]*stroke="#7B7B7B"/);
  const widths = [...html.matchAll(/<rect[^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(widths.length >= 2 && widths.every((w) => w > 0));
});

test("xlsx: long cell gets row height", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo: { titulo: "Longo", secoes: [{ titulo: "Texto", tabela: { colunas: ["Item", "Detalhe"], linhas: [["A", "palavra ".repeat(20)]] } }] } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f.caminho);
  const ws = wb.getWorksheet("Texto");
  let headerRow = 0;
  ws.eachRow((row, n) => { if (row.getCell(1).value === "Item") headerRow = n; });
  assert.ok(headerRow > 0);
  assert.ok(ws.getRow(headerRow + 1).height > 19);
});

test("path, slug and no overwrite", async () => {
  const r = makeRoot();
  const a = await generate(r, "html", { nome: "Relatório Ótimo / 2026!" });
  const b = await generate(r, "html", { nome: "Relatório Ótimo / 2026!" });
  const c = await generate(r, "html");
  assert.match(a.relativo, /^arquivos\/\d{4}-\d{2}-\d{2}-relatorio-otimo-2026\.html$/);
  assert.match(b.relativo, /relatorio-otimo-2026-2\.html$/);
  assert.match(c.relativo, /relatorio-de-outubro\.html$/);
  assert.equal(a.caminho, join(r, "privado", "ana", a.relativo));
  assert.equal(a.formato, "html");
  assert.equal(readdirSync(join(r, "privado", "ana", "arquivos")).length, 3);
});

test("pdf: cover, summary, header and page number", { skip: !CHROME }, async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pdf", conteudo: richContent });
  assert.equal(readFileSync(f.caminho).subarray(0, 4).toString(), "%PDF");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: new Uint8Array(readFileSync(f.caminho)), useSystemFonts: true }).promise;
  assert.ok(pdf.numPages >= 3);
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    pages.push((await page.getTextContent()).items.map((it) => it.str).join(" "));
  }
  assert.match(pages[0], /Relatório de Outubro/);
  assert.match(pages[0], /20 de outubro de 2026 · Equipe do escritório/i);
  assert.doesNotMatch(pages[0], /Página 1 de/);
  assert.match(pages[1], /SUMÁRIO/);
  assert.match(pages[1], /Página 2 de \d+/);
  assert.match(pages[1], /RELATÓRIO DE OUTUBRO/);
});

test("gerar_arquivo tool by MCP returns MEDIA line", async () => {
  const r = makeRoot();
  mkdirSync(join(r, "fila"), { recursive: true });
  const p = spawn(process.execPath, [join(ENGINE, "ops", "company", "brain-mcp.mjs")], { env: { ...process.env, BRAIN_RAIZ: r, BRAIN_PESSOA: "ana" }, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const response = new Promise((resolve) => p.stdout.once("data", (d) => resolve(JSON.parse(String(d)))));
    p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "gerar_arquivo", arguments: { formato: "csv", conteudo } } }) + "\n");
    const { result } = await response;
    assert.equal(result.isError, false);
    const m = result.content[0].text.match(/^MEDIA:(.+)$/m);
    assert.ok(m && existsSync(m[1]) && m[1].startsWith(join(r, "privado", "ana", "arquivos")));
  } finally {
    p.kill();
  }
});

test("pptx: long table continues on other slides without losing rows", async () => {
  const linhas = Array.from({ length: 40 }, (_, i) => [`L${i + 1}`, i]);
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pptx", conteudo: { titulo: "T", secoes: [{ titulo: "Longa", tabela: { colunas: ["a", "b"], linhas } }] } });
  const z = zipOf(f.caminho);
  const slides = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const slidesXml = slides.map((n) => xml(z, n)).join("");
  assert.equal(slides.length, 1 + 3);
  assert.match(slidesXml, /Longa \(cont\.\)/);
  assert.match(slidesXml, /2E3D38/);
  for (const i of [1, 14, 15, 40]) assert.match(slidesXml, new RegExp(`<a:t>L${i}</a:t>`));
});

test("pptx: long cell increases slide count and numbering closes", async () => {
  const linhas = Array.from({ length: 12 }, (_, i) => [`L${i + 1}`, "texto ".repeat(24)]);
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pptx", conteudo: { titulo: "T", secoes: [{ titulo: "Longa", tabela: { colunas: ["Item", "Detalhe"], linhas } }] } });
  const z = zipOf(f.caminho);
  const slides = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  assert.ok(slides.length >= 3);
  const slidesXml = slides.map((n) => xml(z, n)).join("");
  assert.match(slidesXml, new RegExp(`/ ${String(slides.length).padStart(2, "0")}`));
  for (const i of [1, 12]) assert.match(slidesXml, new RegExp(`<a:t>L${i}</a:t>`));
});

test("html: title does not close style block", () => {
  const html = templateHtml({ titulo: "</style><script>x</script>", secoes: [] }, readTokens(makeRoot()));
  assert.doesNotMatch(html, /<\/style><script/i);
  assert.match(html, /\\3C \/style\\3E /i);
});

test("html: cover and header respond to phone", () => {
  const html = templateHtml(richContent, readTokens(makeRoot()));
  assert.match(html, /@media \(max-width:720px\)/);
  assert.match(html, /header \.topo\{flex-wrap:wrap/);
  assert.match(html, /header \.data\{white-space:normal/);
  assert.match(html, /header\.capa h1\{[^}]*max-width:none/);
});

test("pptx: cover, agenda, notes, footer and native chart", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pptx", conteudo: pptxContent });
  const z = zipOf(f.caminho);
  const slides = Object.keys(z).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  assert.equal(slides.length, 1 + 1 + 3);
  assert.match(xml(z, "ppt/slides/slide2.xml"), /Agenda/);
  assert.match(xml(z, "ppt/slides/slide3.xml"), /Instrument Serif/);
  assert.match(xml(z, "ppt/slides/slide3.xml"), /03 \/ 05/);
  const notes = Object.keys(z).filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n)).map((n) => xml(z, n)).join("");
  assert.match(notes, /Falar do resumo\./);
  assert.ok(Object.keys(z).some((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)));
  assert.match(xml(z, Object.keys(z).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n))), /barChart/);
});

test("html: svg line chart and cell formats", () => {
  const html = templateHtml({
    titulo: "Evolução",
    secoes: [{ titulo: "Meses", grafico: { tipo: "linha", rotulos: ["Jan", "Fev"], valores: [10, 25] }, tabela: { colunas: ["Item", "Valor", "Data"], linhas: [["A", 1234.5, "2026-10-20"]], formatos: ["texto", "moeda", "data"] } }],
  }, readTokens(makeRoot()));
  assert.match(html, /<polyline/);
  assert.match(html, /R\$\s*1\.234,50/);
  assert.match(html, /20\/10\/2026/);
});

test("pptx: line chart uses PowerPoint native chart", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pptx", conteudo: { titulo: "Linha", secoes: [{ titulo: "Evolução", grafico: { tipo: "linha", rotulos: ["Jan", "Fev"], valores: [10, 25] } }] } });
  const z = zipOf(f.caminho);
  const chart = Object.keys(z).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  assert.ok(chart);
  assert.match(xml(z, chart), /lineChart/);
});

test("pptx: chart label keeps decimals", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "pptx", conteudo: { titulo: "Horas", secoes: [{ titulo: "Gráfico", grafico: { tipo: "barras", rotulos: ["A"], valores: [168.5] } }] } });
  const z = zipOf(f.caminho);
  const chart = Object.keys(z).find((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n));
  assert.ok(chart);
  assert.match(xml(z, chart), /#,##0\.00/);
});

test("xlsx: integer-only column comes without decimals; bar chart in table order and with stored values", async () => {
  const conteudo = { titulo: "Horas", secoes: [{ titulo: "Equipe", tabela: { colunas: ["Pessoa", "Dias"], linhas: [["Ana", 4], ["Bia", 5]] }, grafico: { tipo: "barras", titulo: "Horas", rotulos: ["Obra A", "Obra B"], valores: [133.28, 50] } }] };
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f.caminho);
  const ws = wb.worksheets[0];
  let headerRow = 0;
  ws.eachRow((row, n) => { if (row.getCell(1).value === "Pessoa") headerRow = n; });
  assert.equal(ws.getRow(headerRow + 1).getCell(2).numFmt, "#,##0");
  const chart = xml(zipOf(f.caminho), "xl/charts/chart1.xml");
  // Table first row on top, value axis below.
  assert.match(chart, /<c:catAx><c:axId val="10"\/><c:scaling><c:orientation val="maxMin"\/>/);
  assert.match(chart, /<c:crosses val="max"\/>/);
  // Cached labels and values: who does not recalculate still sees names.
  assert.match(chart, /<c:strCache><c:ptCount val="2"\/><c:pt idx="0"><c:v>Obra A<\/c:v><\/c:pt>/);
  assert.match(chart, /<c:numCache><c:formatCode>[^<]*<\/c:formatCode><c:ptCount val="2"\/><c:pt idx="0"><c:v>133.28<\/c:v><\/c:pt>/);
  // Axis without spare dot ("50.").
  assert.doesNotMatch(chart, /#,##0\.##/);
});

test("xlsx: explicit currency and date format", async () => {
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo: { titulo: "Financeiro", secoes: [{ titulo: "Valores", tabela: { colunas: ["Item", "Valor", "Data"], linhas: [["A", 1234.5, "2026-10-20"]], formatos: ["texto", "moeda", "data"] } }] } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f.caminho);
  const ws = wb.getWorksheet("Valores");
  let headerRow = 0;
  ws.eachRow((row, n) => { if (row.getCell(1).value === "Item") headerRow = n; });
  assert.equal(ws.getRow(headerRow + 1).getCell(2).numFmt, '"R$" #,##0.00');
  assert.ok(ws.getRow(headerRow + 1).getCell(3).value instanceof Date);
  assert.equal(ws.getRow(headerRow + 1).getCell(3).numFmt, "dd/mm/yyyy");
});

test("html and xlsx: total row sums only numeric columns", async () => {
  const conteudo = { titulo: "Total", secoes: [{ titulo: "Horas", tabela: { colunas: ["Projeto", "Horas", "Participação (%)"], linhas: [["A", 10, 0.4], ["B", 20, 0.6]], total: true } }] };
  const html = templateHtml(conteudo, readTokens(makeRoot()));
  assert.match(html, /<tfoot>/);
  assert.match(html, />Total</);
  assert.match(html, />30</);
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f.caminho);
  const ws = wb.getWorksheet("Horas");
  let totalRow = 0;
  ws.eachRow((row, n) => { if (row.getCell(1).value === "Total") totalRow = n; });
  assert.ok(totalRow > 1);
  assert.equal(ws.getRow(totalRow).getCell(2).value.result, 30);
  assert.equal(ws.getRow(totalRow).getCell(3).value, null);
});

test("xlsx: native chart, chart data and drawing relation", async () => {
  const c = { titulo: "Gráfico", secoes: [{ titulo: "Horas", tabela: { colunas: ["Projeto", "Horas"], linhas: [["A", 10], ["B", 20]], total: true }, grafico: { tipo: "barras", titulo: "Horas por projeto", rotulos: ["A", "B"], valores: [10, 20] } }] };
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo: c });
  const z = zipOf(f.caminho);
  const chart = xml(z, "xl/charts/chart1.xml");
  assert.match(chart, /<c:barChart>/);
  assert.match(chart, /'Horas'!\$A\$\d+:\$A\$\d+/);
  assert.match(chart, /Horas por projeto/);
  assert.match(xml(z, "xl/drawings/drawing1.xml"), /<c:chart r:id="rId1"\/>/);
  assert.match(xml(z, "xl/worksheets/_rels/sheet1.xml.rels"), /drawing1\.xml/);
  assert.match(xml(z, "xl/worksheets/sheet1.xml"), /<drawing r:id="rId1"\/>/);
  assert.match(xml(z, "[Content_Types].xml"), /drawingml\.chart\+xml/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(f.caminho);
  const ws = wb.getWorksheet("Horas");
  let item = false, hasValue = false, hasNumber = false, hidden = false, totalRow = 0;
  ws.eachRow((row, n) => {
    if (row.getCell(1).value === "Item" && row.getCell(2).value === "Valor") { item = true; hidden = row.hidden === true; }
    if (row.getCell(1).value === "Total" && row.getCell(2).value?.result === 30) { hasValue = true; totalRow = n; }
    if (row.getCell(1).value === "A" && row.getCell(2).value === 10 && row.getCell(2).numFmt === "#,##0") hasNumber = true;
  });
  assert.ok(item && hasValue && hasNumber && hidden);
  assert.match(xml(z, "xl/drawings/drawing1.xml"), new RegExp(`<xdr:row>${totalRow}</xdr:row>`));
});

test("xlsx: line chart also comes native", async () => {
  const c = { titulo: "Linha", secoes: [{ titulo: "Evolução", grafico: { tipo: "linha", rotulos: ["Jan", "Fev"], valores: [10, 25] } }] };
  const f = await generateFile({ raiz: makeRoot(), pessoa: "ana", formato: "xlsx", conteudo: c });
  const z = zipOf(f.caminho);
  const chart = Object.keys(z).find((n) => /^xl\/charts\/chart\d+\.xml$/.test(n));
  assert.ok(chart);
  assert.match(xml(z, chart), /<c:lineChart>/);
});

test("hand-edited tokens do not break generation; jpg logo uses real mime and proportion", async () => {
  const { imageSize } = await import("./files.mjs");
  const r = makeRoot();
  const file = join(r, "Resources", "design", "tokens.json");
  const t = JSON.parse(readFileSync(file, "utf8"));
  // minimal 200x50 jpg: SOI + SOF0
  const sof = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 50, 0, 200, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  assert.deepEqual(imageSize(sof), { w: 200, h: 50 });
  writeFileSync(join(r, "Resources", "design", "logo.jpg"), sof);
  writeFileSync(file, JSON.stringify({ ...t, cores: { ...t.cores, verde: "#112233", laranja: "fora do padrão" }, fontes: { ...t.fontes, titulo: "Times New Roman", tituloEstilo: "normal" }, logo: "Resources/design/logo.jpg" }));
  const k = readTokens(r);
  assert.equal(k.cores.laranja, "#CB6D31");
  assert.match(k.logoUri, /^data:image\/jpeg;base64,/);
  assert.deepEqual(k.logoDim, { w: 200, h: 50 });
  const html = templateHtml(conteudo, k);
  assert.match(html, /#112233/);
  assert.match(html, /header img\{height:28px;width:auto/);
  const a = await generate(r, "html");
  assert.ok(existsSync(a.caminho));
  assert.ok((await generate(r, "pptx")).bytes > 0);
});
