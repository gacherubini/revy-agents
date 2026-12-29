import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { strToU8, zipSync } from "fflate";
import ExcelJS from "exceljs";
import { migrar, MIGRACOES } from "../common/database.mjs";
import { readDocument, MAX_SEARCH_TEXT } from "../files/documents.mjs";
import { SEARCH_TABLES } from "../operations/backup.mjs";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { SEM_BANCO, arquivosIndexaveis, atualizarIndice, buscar } from "./search.mjs";
import { relativo } from "../common/paths.mjs";
import { comAgente } from "./agent-projects.mjs";
import { anotarPerdas, turnoTerminou } from "./lost-project.mjs";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

function raiz() {
  const r = mkdtempSync(join(tmpdir(), "busca-"));
  const arquivos = {
    [relativo.pessoas]: JSON.stringify({ gustavo: { dono: true }, ana: {}, bia: {} }),
    "MEMORY.md": "# MEMORY.md\n\n- 2026-10-01: o escritório fecha às 18h.\n",
    "Spaces/_indice.md": "- `acme/` — cliente Moinhos\n",
    "Spaces/acme/MEMORY.md": "- 2026-10-02: o cliente aceita reunião só de manhã.\n- 2026-10-03: pagamento em quarenta dias.\n",
    "Projects/alfa/projeto.json": JSON.stringify({ nome: "Alfa", colaboradores: ["ana"] }),
    "Projects/alfa/MEMORY.md": "- fundação com sapatas corridas\n",
    "Projects/alfa/arquivos/medicao.csv": "item,valor\nconcreto usinado,1200\n",
    "Projects/_indice.md": "- `alfa/` — fundação\n",
    "privado/ana/ficha.md": "segredo da ana: sapatas\n",
    ".env": "SEGREDO=sapatas\n",
  };
  for (const [c, t] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(r, c)), { recursive: true });
    writeFileSync(join(r, c), t);
  }
  const docx = zipSync({ "word/document.xml": strToU8('<w:document><w:body><w:p><w:r><w:t>Cláusula de reajuste anual do contrato</w:t></w:r></w:p></w:body></w:document>') });
  writeFileSync(join(r, "Projects/alfa/arquivos/contrato.docx"), docx);
  return r;
}

async function conversa(banco, id, pessoa, titulo, texto, oculta = false) {
  await banco.consultar("insert into conversas (id, pessoa, titulo, oculta) values ($1, $2, $3, $4)", [id, pessoa, titulo, oculta]);
  await banco.consultar("insert into mensagens (conversa, ordem, papel, texto) values ($1, 0, 'user', $2)", [id, texto]);
}

test("arquivosIndexaveis: company folder only, no index, no hidden, no private", () => {
  const r = raiz();
  mkdirSync(join(r, "Spaces", ".git"), { recursive: true });
  writeFileSync(join(r, "Spaces", ".git", "x.md"), "x");
  const achados = arquivosIndexaveis(r);
  assert.ok(achados.includes("MEMORY.md") && achados.includes("Spaces/acme/MEMORY.md") && achados.includes("Projects/alfa/arquivos/contrato.docx"));
  assert.ok(!achados.some((c) => /_indice|privado|\.env|\.git|projeto\.json/.test(c)), achados.join());
});

test("index: extracts docx, skips unchanged and removes vanished", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const r = raiz();
  const a = await atualizarIndice({ raiz: r, banco, cabeca: "aaa" });
  assert.equal(a.pulado, false);
  assert.ok(a.indexados >= 5);
  const { rows } = await banco.consultar("select text as texto from search_pieces where path = 'Projects/alfa/arquivos/contrato.docx'");
  assert.match(rows[0].texto, /reajuste anual/);
  // Same HEAD: does not even sweep.
  assert.deepEqual(await atualizarIndice({ raiz: r, banco, cabeca: "aaa" }), { pulado: true, indexados: 0, removidos: 0 });
  // New HEAD, nothing changed in files: sweeps but does not extract again.
  assert.equal((await atualizarIndice({ raiz: r, banco, cabeca: "bbb" })).indexados, 0);
  // Vanished file leaves; new file enters.
  rmSync(join(r, "Spaces/acme/MEMORY.md"));
  writeFileSync(join(r, "Resources-nota.md"), "ignorado");
  mkdirSync(join(r, "Resources"), { recursive: true });
  writeFileSync(join(r, "Resources", "novo.md"), "palavra rara zebrafish\n");
  const c = await atualizarIndice({ raiz: r, banco, cabeca: "ccc" });
  assert.equal(c.removidos, 1);
  assert.equal(c.indexados, 1);
  assert.equal((await banco.consultar("select 1 from search_pieces where path = 'Spaces/acme/MEMORY.md'")).rowCount, 0);
});

test("buscar: finds by word stem, with path and line", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const r = raiz();
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  const saida = await buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto: "reuniões de manhã", onde: "empresa" });
  assert.match(saida, /Spaces\/acme\/MEMORY\.md \(linha 1\): .*reunião só de manhã/);
  const doc = await buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto: "reajuste" });
  assert.match(doc, /Projects\/alfa\/arquivos\/contrato\.docx: .*reajuste anual/);
  assert.doesNotMatch(doc, /linha/);
  const csv = await buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto: "concreto" });
  assert.match(csv, /medicao\.csv \(linha 2\)/);
});

test("buscar: another's project, private and .env stay out; owner sees project", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const r = raiz();
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  const abrirBanco = async () => banco;
  assert.match(await buscar({ raiz: r, pessoa: "ana", abrirBanco, texto: "sapatas" }), /Projects\/alfa\/MEMORY\.md/);
  const bia = await buscar({ raiz: r, pessoa: "bia", abrirBanco, texto: "sapatas" });
  assert.match(bia, /^Não achei/);
  assert.doesNotMatch(bia, /alfa|privado|SEGREDO/);
  assert.match(await buscar({ raiz: r, pessoa: "gustavo", abrirBanco, texto: "sapatas" }), /Projects\/alfa\/MEMORY\.md/);
  assert.doesNotMatch(await buscar({ raiz: r, pessoa: "gustavo", abrirBanco, texto: "sapatas" }), /privado|\.env/);
});

test("buscar: conversations, each own and owner all; hidden conversation stays out", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const r = raiz();
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  await conversa(banco, ID1, "ana", "Orçamento", "quanto custa a fundação do galpão?");
  await conversa(banco, ID2, "bia", "Outra", "fundação do prédio da Bia", false);
  await conversa(banco, "33333333-3333-4333-8333-333333333333", "ana", "Apagada", "fundação escondida", true);
  const abrirBanco = async () => banco;
  const ana = await buscar({ raiz: r, pessoa: "ana", abrirBanco, texto: "fundação", onde: "conversas" });
  assert.match(ana, /conversa "Orçamento" \(\d{4}-\d{2}-\d{2}\)/);
  assert.doesNotMatch(ana, /Bia|Outra|Apagada/);
  const dono = await buscar({ raiz: r, pessoa: "gustavo", abrirBanco, texto: "fundação", onde: "conversas" });
  assert.match(dono, /Orçamento.*ana\)/);
  assert.match(dono, /Outra.*bia\)/);
  assert.doesNotMatch(dono, /Apagada/);
});

test("buscar: at most 10 snippets, without result says none found, empty text is error", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const r = raiz();
  for (let i = 0; i < 15; i++) {
    mkdirSync(join(r, "Resources"), { recursive: true });
    writeFileSync(join(r, "Resources", `n${i}.md`), "lembrete sobre o guindaste\n");
  }
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  const abrirBanco = async () => banco;
  const muitos = await buscar({ raiz: r, pessoa: "ana", abrirBanco, texto: "guindaste" });
  assert.equal(muitos.split("\n").length, 10);
  assert.match(await buscar({ raiz: r, pessoa: "ana", abrirBanco, texto: "xyzinexistente" }), /^Não achei/);
  await assert.rejects(() => buscar({ raiz: r, pessoa: "ana", abrirBanco, texto: "  " }), /texto/);
  await assert.rejects(() => buscar({ raiz: r, pessoa: "ana", abrirBanco, texto: "a", onde: "tudo" }), /onde/);
});

test("buscar: never-built index is built on first search", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const r = raiz();
  assert.match(await buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto: "quarenta dias" }), /Spaces\/acme\/MEMORY\.md/);
});

test("buscar: database down answers with sentence, without throwing", async () => {
  const fora = async () => { throw Object.assign(new Error("Banco fora do ar. Avise o Gustavo."), { status: 503 }); };
  assert.equal(await buscar({ raiz: raiz(), pessoa: "ana", abrirBanco: fora, texto: "qualquer" }), SEM_BANCO);
});

test("arquivosIndexaveis: config/ and estado/ never enter index, not even with allowed-name file", () => {
  const r = raiz();
  for (const c of ["config/pessoas.json", "config/MEMORY.md", "config/Skills/x/SKILL.md", "estado/MEMORY.md", "estado/conexoes/senhas.json", "estado/leituras.json", "estado/Resources/nota.md"]) {
    mkdirSync(dirname(join(r, c)), { recursive: true });
    writeFileSync(join(r, c), "segredo\n");
  }
  const achados = arquivosIndexaveis(r);
  assert.ok(achados.length > 0);
  assert.ok(!achados.some((c) => /^(config|estado|ops)\//.test(c)), achados.join());
});

// The asker is an agent with project list (agent-projects.mjs): person is owner and would see all.
function comRestrito(r) {
  const ficha = (nome) => ({ nome, personagem: "ideias", contas: [] });
  writeFileSync(join(r, "config/agentes.json"), JSON.stringify({ agentes: { zelador: ficha("Zelador"), corredor: ficha("Corredor") } }));
  writeFileSync(join(r, "config/projetos-agentes.json"), JSON.stringify({ zelador: ["alfa"] }));
}

test("buscar by restricted agent: hundreds of forbidden results ahead do not hide what it sees, and none comes out", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true }), r = raiz();
  comRestrito(r);
  mkdirSync(join(r, "Projects/beta/arquivos"), { recursive: true });
  writeFileSync(join(r, "Projects/beta/projeto.json"), JSON.stringify({ nome: "Beta", colaboradores: [] }));
  // Forbidden ones mention the word more: Postgres puts them first. More than two candidate batches.
  for (let i = 0; i < 230; i++) writeFileSync(join(r, `Projects/beta/arquivos/n${i}.md`), "guindaste guindaste guindaste\n");
  writeFileSync(join(r, "Projects/alfa/arquivos/obra.md"), "o prazo do guindaste, entre muitas outras palavras que não são ele\n");
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  const achar = (quem) => comAgente(quem, () => buscar({ raiz: r, pessoa: "gustavo", abrirBanco: async () => banco, texto: "guindaste" }));
  assert.match(await achar("zelador"), /^- Projects\/alfa\/arquivos\/obra\.md[^\n]*$/);
  assert.match(await achar(["zelador", "revy"]), /^- Projects\/alfa\/arquivos\/obra\.md[^\n]*$/);
  assert.match(await achar([]), /^Não achei/);
  assert.match(await achar("corredor"), /beta/);
});

test("buscar by restricted agent: finds only own conversation, and without one of unseen project", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true }), r = raiz();
  comRestrito(r);
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  const agora = Date.now(), perdeu = agora - 60_000; anotarPerdas(r, perdeu);
  const casos = [["zelador", null, "Solta"], ["zelador", "alfa", "Do Alfa"], ["zelador", "beta", "Do Beta"], ["corredor", null, "De Outro"], [null, null, "Da Revy"], [null, "alfa", "Revy no Alfa"]];
  for (const [i, [agente, projeto, titulo]] of casos.entries()) {
    const id = `${i}1111111-1111-4111-8111-111111111111`;
    await conversa(banco, id, "gustavo", titulo, "o guindaste chegou");
    await banco.consultar("update conversas set agente = $2, projeto = $3, criada = to_timestamp($4::float8 / 1000) where id = $1", [id, agente, projeto, agora]);
  }
  // Loose conversation from before it lost Beta, and one whose turn was live then: may have what it read there.
  for (const [i, titulo, criada] of [[7, "Antiga", perdeu - 60_000], [8, "No Ar", agora]]) {
    const id = `${i}1111111-1111-4111-8111-111111111111`;
    await conversa(banco, id, "gustavo", titulo, "o guindaste chegou");
    await banco.consultar("update conversas set agente = 'zelador', criada = to_timestamp($2::float8 / 1000) where id = $1", [id, criada]);
    casos.push(titulo);
  }
  turnoTerminou(r, "zelador", "81111111-1111-4111-8111-111111111111", perdeu - 1000, agora);
  const achar = async (quem) => [...(await comAgente(quem, () => buscar({ raiz: r, pessoa: "gustavo", abrirBanco: async () => banco, texto: "guindaste", onde: "conversas" }))).matchAll(/conversa "([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(await achar("zelador"), ["Do Alfa", "Solta"]);
  assert.deepEqual(await achar(["zelador", "revy"]), ["Do Alfa", "Solta"]); // Revy at its request does not count hers
  assert.deepEqual(await achar([]), []);
  assert.equal((await achar("corredor")).length, casos.length); // in All: as usual
  assert.equal((await achar("revy")).length, casos.length);
});

// Issue #233: the search used the chat reader, so only the first 60,000 characters and 2,000 rows of a file were found.
const workbook = (...sheets) => {
  const wb = new ExcelJS.Workbook();
  for (const [nome, linhas] of sheets) { const ws = wb.addWorksheet(nome); for (const [n, valores] of linhas) ws.getRow(n).values = valores; }
  return wb.xlsx.writeBuffer();
};
const linesUpTo = (n, texto = (i) => `item ${i}`) => Array.from({ length: n }, (_, i) => texto(i + 1));
const slides = (textos) => zipSync(Object.fromEntries(textos.map((t, i) => [`ppt/slides/slide${i + 1}.xml`, strToU8(`<a:p>${t}</a:p>`)])));
// A PDF only with pages and their text; pdf.js rebuilds the cross-reference table that is missing.
const pdfWith = (pages) => {
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  return `%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Count ${pages.length}/Kids[${kids}]>>\nendobj\n${pages.map((text, i) => {
    const stream = `BT /F 9 Tf 20 700 Td (${text}) Tj ET`;
    return `${3 + i * 2} 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>/Contents ${4 + i * 2} 0 R>>\nendobj\n${4 + i * 2} 0 obj\n<</Length ${stream.length}>>\nstream\n${stream}\nendstream\nendobj\n`;
  }).join("")}trailer\n<</Root 1 0 R>>\n%%EOF`;
};
async function indexed(t, arquivos) {
  const banco = await bancoDeTeste(t, { migrado: true }), r = raiz();
  for (const [c, conteudo] of Object.entries(arquivos)) { mkdirSync(dirname(join(r, c)), { recursive: true }); writeFileSync(join(r, c), conteudo); }
  await atualizarIndice({ raiz: r, banco, cabeca: "a" });
  return { banco, r, find: (texto, pessoa = "ana") => buscar({ raiz: r, pessoa, abrirBanco: async () => banco, texto, onde: "empresa" }) };
}

test("buscar: finds a word that is only at the end of a long file, and says where", { skip: semBanco }, async (t) => {
  const filler = linesUpTo(9000, (i) => `cláusula número ${i} do acordo`);
  const { find, r } = await indexed(t, {
    "Resources/longo.md": [...filler, "multa por zebrafish"].join("\n"),
    "Resources/longo.docx": zipSync({ "word/document.xml": strToU8([...filler, "multa por ornitorrinco"].map((l) => `<w:p>${l}</w:p>`).join("")) }),
    "Resources/longo.pptx": slides([...Array(79).fill("palavras de enchimento ".repeat(100)), "multa por capivara"]),
    "Resources/contrato.pdf": pdfWith([...Array(79).fill("palavras de enchimento ".repeat(100)), "multa por suricato"]),
    "Resources/longo.csv": [...linesUpTo(9000, (i) => `${i},cliente`), "9001,tamandua"].join("\n"),
    "Resources/uma-linha.txt": `${"palavra solta ".repeat(10_000)}axolote no fim`,
    "Resources/paragrafo.txt": `${"palavra solta ".repeat(100)}quokka ${"no meio ".repeat(100)}`,
  });
  assert.equal(await find("zebrafish"), "- Resources/longo.md (linha 9001): multa por zebrafish");
  assert.equal(await find("ornitorrinco"), "- Resources/longo.docx: multa por ornitorrinco");
  assert.equal(await find("capivara"), "- Resources/longo.pptx (slide 80): multa por capivara");
  assert.equal(await find("suricato"), "- Resources/contrato.pdf (página 80): multa por suricato");
  assert.equal(await readDocument({ raiz: r, pessoa: "ana", caminho: "Resources/contrato.pdf", page: 80 }), "--- página 80 ---\nmulta por suricato");
  assert.equal(await find("tamandua"), "- Resources/longo.csv (linha 9001): 9001,tamandua");
  assert.match(await find("axolote"), /^- Resources\/uma-linha\.txt \(linha 1\): .*axolote no fim$/);
  assert.match(await find("quokka"), /\(linha 1\): ….*quokka no meio.*…$/);
  // The limit that protects a chat stays for whoever reads the file.
  assert.match(await readDocument({ raiz: r, pessoa: "ana", caminho: "Resources/longo.md" }), /\(cortado: vieram 60000 caracteres de \d+\)$/);
});

test("buscar: finds row 3,000 of a spreadsheet and counts blank rows as the sheet does", { skip: semBanco }, async (t) => {
  const { find, r } = await indexed(t, {
    "Resources/vendas.xlsx": await workbook(["Resumo", [[1, ["total"]]]], ["Vendas", [...linesUpTo(2999).map((v, i) => [i + 1, [v]]), [3000, ["zebrafish", null, 12]], [3003, ["capivara"]], [90_000, ["tamandua"]]]]),
  });
  assert.equal(await find("zebrafish"), "- Resources/vendas.xlsx (planilha Vendas, linha 3000): zebrafish 12");
  assert.match(await find("vendas zebrafish"), /linha 3000\): zebrafish 12$/); // the name of the sheet counts
  assert.match(await find("capivara"), /\(planilha Vendas, linha 3003\): capivara$/);
  assert.match(await find("tamandua"), /\(planilha Vendas, linha 90000\): tamandua$/);
  assert.equal(await readDocument({ raiz: r, pessoa: "ana", caminho: "Resources/vendas.xlsx", sheet: "Vendas", row: 3000 }), "[planilha Vendas, a partir da linha 3000]\nzebrafish\t\t12\ncapivara\ntamandua");
  assert.match(await readDocument({ raiz: r, pessoa: "ana", caminho: "Resources/vendas.xlsx" }), /vieram 2000 linhas de 3002/);
});

test("buscar: words far apart in one file still find it, one line per file, the place with all of them first", { skip: semBanco }, async (t) => {
  const meio = linesUpTo(3000, (i) => `enchimento ${i}`);
  const { find } = await indexed(t, {
    "Resources/separadas.md": ["guindaste", ...meio, "zebrafish"].join("\n"),
    "Resources/juntas.md": ["zebrafish", ...meio, "guindaste zebrafish", ...meio, "guindaste"].join("\n"),
    "Resources/uma-so.md": "guindaste\n",
  });
  const found = (await find("guindaste zebrafish")).split("\n");
  assert.equal(found.length, 2);
  assert.equal(found[0], "- Resources/juntas.md (linha 3002): guindaste zebrafish");
  assert.match(found[1], /separadas\.md/);
});

test("buscar: every piece obeys the access of its file, for a person and for a restricted agent", { skip: semBanco }, async (t) => {
  const fim = (p) => [...linesUpTo(9000, (i) => `${p} ${i}`), `${p} zebrafish`].join("\n");
  const { find, r, banco } = await indexed(t, {
    "Projects/alfa/arquivos/longo.md": fim("alfa"),
    "Projects/beta/projeto.json": JSON.stringify({ nome: "Beta", colaboradores: [] }),
    "Projects/beta/arquivos/longo.md": fim("beta"),
    "Projects/beta/arquivos/enorme.txt": "a ".repeat(MAX_SEARCH_TEXT / 2 + 10),
  });
  comRestrito(r);
  assert.ok((await banco.consultar("select 1 from search_pieces where path = 'Projects/beta/arquivos/longo.md'")).rowCount > 10);
  assert.equal(await find("zebrafish"), "- Projects/alfa/arquivos/longo.md (linha 9001): alfa zebrafish");
  assert.match(await find("zebrafish", "bia"), /^Não achei[^\n]*$/); // not even that a file too large exists
  assert.match(await find("zebrafish", "gustavo"), /beta zebrafish/);
  assert.equal(await comAgente("zelador", () => find("zebrafish", "gustavo")), "- Projects/alfa/arquivos/longo.md (linha 9001): alfa zebrafish");
});

test("buscar: a file over the ceiling is found up to it, and the answer says the rest is out", { skip: semBanco }, async (t) => {
  const { find, banco } = await indexed(t, {
    "Resources/enorme.txt": `zebrafish\n${"enchimento\n".repeat(Math.ceil(MAX_SEARCH_TEXT / 11))}capivara`,
    "Resources/pesado.csv": Buffer.alloc(20 * 1024 * 1024 + 1, "a"),
  });
  const aviso = /\n\(grandes demais para a busca ler inteiros: Resources\/enorme\.txt \(entrou até linha 9\d{5}\); Resources\/pesado\.csv \(nada entrou\)\)$/;
  assert.match(await find("zebrafish"), aviso);
  const nada = await find("capivara");
  assert.match(nada, /^Não achei/);
  assert.match(nada, aviso);
  assert.ok((await banco.consultar("select sum(length(text))::int n from search_pieces where path = 'Resources/enorme.txt'")).rows[0].n <= MAX_SEARCH_TEXT);
  // Unchanged: not read again.
  assert.equal((await atualizarIndice({ raiz: raiz(), banco, cabeca: "a" })).pulado, true);
});

test("index: a wide and sparse spreadsheet does not fill the memory", { skip: semBanco, timeout: 60_000 }, async (t) => {
  const { find } = await indexed(t, { "Resources/larga.xlsx": await workbook(["A", linesUpTo(1000, (i) => { const v = []; v[16_384] = i === 1000 ? "zebrafish" : "x"; return [i, v]; })]) });
  assert.equal(await find("zebrafish"), "- Resources/larga.xlsx (planilha A, linha 1000): zebrafish");
});

test("buscar: a broken cell leaves only itself out of the search, not the spreadsheet", { skip: semBanco }, async (t) => {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Vendas");
  for (let i = 1; i <= 2499; i++) ws.getRow(i).values = [`item ${i}`];
  ws.getRow(2500).values = ["zebrafish", 1e15, { formula: "1/0", result: { error: "#DIV/0!" } }, "fim"];
  ws.getCell("B2500").numFmt = "dd/mm/yyyy"; // a number too large to be a date
  const { find } = await indexed(t, { "Resources/quebrada.xlsx": await wb.xlsx.writeBuffer() });
  assert.equal(await find("zebrafish"), "- Resources/quebrada.xlsx (planilha Vendas, linha 2500): zebrafish #DIV/0! fim");
});

test("buscar: the number of a page is not text of the page", { skip: semBanco }, async (t) => {
  const pages = Array.from({ length: 40 }, (_, i) => (i === 11 ? "clausula de foro e clausula de prazo" : i === 29 ? `clausula 12, multa ${"enchimento ".repeat(60)}` : "enchimento"));
  const { find } = await indexed(t, { "Resources/contrato.pdf": pdfWith(pages), "Resources/aulas.pptx": slides(["um", "dois"]) });
  assert.match(await find("clausula 12"), /^- Resources\/contrato\.pdf \(página 30\): clausula 12, multa/);
  assert.match(await find("slide"), /^Não achei/);
});

// What the version before 047 runs on this table (deploy.mjs goes back to the previous code by itself and leaves the database as it is).
const PREVIOUS_INSERT = "insert into busca_arquivos (caminho, assinatura, texto) values ($1, $2, $3) on conflict (caminho) do update set assinatura = $2, texto = $3, indexado = now()";
const PREVIOUS_SEARCH = "select caminho, texto from busca_arquivos where to_tsvector('portuguese', texto) @@ plainto_tsquery('portuguese', $1) order by ts_rank(to_tsvector('portuguese', texto), plainto_tsquery('portuguese', $1)) desc, caminho";
async function databaseFromBefore(t) {
  const banco = await bancoDeTeste(t), r = raiz(), before = mkdtempSync(join(tmpdir(), "migracoes-"));
  for (const n of readdirSync(MIGRACOES).filter((n) => n < "047")) copyFileSync(join(MIGRACOES, n), join(before, n));
  await migrar(banco, before);
  const longo = [...linesUpTo(9000), "zebrafish"].join("\n");
  writeFileSync(join(r, "Spaces/longo.md"), longo);
  await banco.consultar(PREVIOUS_INSERT, ["Spaces/longo.md", "1:1", longo.slice(0, 60_000)]);
  await banco.consultar(PREVIOUS_INSERT, ["Spaces/sumiu.md", "1:1", "item velho"]);
  await banco.consultar("insert into busca_estado (chave, valor) values ('cabeca', 'aaa')");
  await migrar(banco);
  return { banco, r, find: (texto) => buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto, onde: "empresa" }) };
}

test("index: a database from before keeps answering, and the same git HEAD reads every file again, once", { skip: semBanco }, async (t) => {
  const { banco, r, find } = await databaseFromBefore(t);
  assert.equal(await find("item"), "- Spaces/longo.md (linha 1): item 1"); // the search doesn't stop to read everything, nor cites a file that is gone
  assert.match(await find("zebrafish"), /^Não achei/);
  assert.equal((await atualizarIndice({ raiz: r, banco, cabeca: "aaa" })).pulado, false);
  assert.match(await find("zebrafish"), /Spaces\/longo\.md \(linha 9001\)/);
  assert.equal((await atualizarIndice({ raiz: r, banco, cabeca: "aaa" })).pulado, true);
  assert.equal((await atualizarIndice({ raiz: r, banco, cabeca: "bbb" })).indexados, 0);
  // A file that got shorter leaves no old piece behind.
  writeFileSync(join(r, "Spaces/longo.md"), "curto\n");
  await atualizarIndice({ raiz: r, banco, cabeca: "ccc" });
  assert.equal((await banco.consultar("select 1 from search_pieces where path = 'Spaces/longo.md'")).rowCount, 1);
});

test("index: going back to the previous version keeps its insert, its search and its mark", { skip: semBanco }, async (t) => {
  const { banco, r } = await databaseFromBefore(t);
  await atualizarIndice({ raiz: r, banco, cabeca: "bbb" });
  assert.equal((await banco.consultar("select valor from busca_estado where chave = 'cabeca'")).rows[0].valor, "aaa");
  await banco.consultar(PREVIOUS_INSERT, ["Spaces/longo.md", "2:2", "capivara"]);
  await banco.consultar(PREVIOUS_INSERT, ["Spaces/novo.md", "1:1", "capivara nova"]);
  assert.deepEqual((await banco.consultar(PREVIOUS_SEARCH, ["capivara"])).rows.map((x) => x.caminho), ["Spaces/longo.md", "Spaces/novo.md"]);
});

test("index: a restored backup, which has no pieces, answers and builds them again by itself", { skip: semBanco }, async (t) => {
  const { banco, r, find } = await databaseFromBefore(t);
  await atualizarIndice({ raiz: r, banco, cabeca: "aaa" });
  for (const table of SEARCH_TABLES) await banco.consultar(`truncate ${table}`);
  assert.match(await find("item"), /Spaces\/longo\.md/);
  assert.equal((await atualizarIndice({ raiz: r, banco, cabeca: "aaa" })).pulado, false);
  assert.match(await find("zebrafish"), /linha 9001/);
});


test("bilingual search ignores English stop words, stems plurals and preserves Portuguese results", { skip: semBanco }, async (t) => {
  const { banco, r, find } = await indexed(t, {
    "Resources/refunds.md": "A refund policy covers returned orders.",
    "Resources/distractor.md": "What is our shipping schedule?",
    "Resources/mixed.md": "Our policies cover refunds. A reunião acontece de manhã.",
  });
  const english = await find("what is our refund policy");
  assert.match(english.split("\n")[0], /Resources\/(refunds|mixed)\.md/);
  assert.doesNotMatch(english, /distractor/);
  assert.match(await find("refunds policies"), /Resources\/refunds\.md/);
  assert.match(await find("reuniões de manhã"), /Resources\/mixed\.md/);
  assert.equal((await find("refunds")).split("\n").filter((line) => line.includes("Resources/mixed.md")).length, 1);
  await conversa(banco, ID1, "ana", "Refunds", "A refund policy covers returned orders.");
  await conversa(banco, ID2, "bia", "Private", "A refund policy covers returned orders.");
  const chats = await buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto: "what is the refund policy", onde: "conversas" });
  assert.match(chats, /Refunds/);
  assert.doesNotMatch(chats, /Private/);
});

test("English migration backfills indexed pieces and messages without reindexing", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t);
  const before = mkdtempSync(join(tmpdir(), "migrations-en-"));
  t.after(() => rmSync(before, { recursive: true, force: true }));
  for (const name of readdirSync(MIGRACOES).filter((name) => name < "049")) copyFileSync(join(MIGRACOES, name), join(before, name));
  await migrar(banco, before);
  const r = raiz();
  await banco.consultar("insert into search_pieces (path, piece, signature, text, words) values ($1, 0, 'old', $2, to_tsvector('portuguese', $2))", ["Spaces/refunds.md", "The refund policy"]);
  await banco.consultar("insert into search_state(head) values ('old')");
  await conversa(banco, ID1, "ana", "Orders", "The refund policy");
  await migrar(banco);
  assert.equal((await banco.consultar("select head from search_state")).rows[0].head, "old");
  for (const onde of ["empresa", "conversas"]) {
    const result = await buscar({ raiz: r, pessoa: "ana", abrirBanco: async () => banco, texto: "what is the refund policy", onde });
    assert.match(result, /refund policy/);
  }
});
