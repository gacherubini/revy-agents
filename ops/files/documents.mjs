// Reads text from PDF, Word, spreadsheet, presentation and plain text. Two reaches:
// `arquivos/...` is the person's private area; the rest is the brain folder, with the `ler` rules.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import ExcelJS from "exceljs";
import { caminhoDaEmpresa, textoDe } from "../company/brain.mjs";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_DESCOMPRIMIDO = 100 * 1024 * 1024;
const MAX_CELULAS_MESCLADAS = 100_000;
const MAX_SAIDA = 60_000;
const MAX_LINHAS_PLANILHA = 2000;
// The search reads the whole file, in pieces of about a page. The ceiling (some 3,000 pages) only keeps one file from filling the
// database and the memory; a file that passes it is found up to there, and the search says so.
export const MAX_SEARCH_TEXT = 10_000_000;
const PIECE_SIZE = 4000;
const MAX_BLANK_ROWS = 100;

const tooLarge = (message) => Object.assign(new Error(message), { tooLarge: true });

function recusa() {
  return new Error("fora do alcance");
}

export function caminhoPrivado(raiz, pessoa, caminho) {
  const rel = caminho.trim().replaceAll("\\", "/");
  const partes = rel.split("/");
  if (partes.some((p) => !p || p === "." || p === ".." || p.startsWith(".") || /[\u0000-\u001f\u007f]/.test(p)) || partes.length < 2) throw recusa();
  const base = join(raiz, "privado", pessoa, "arquivos");
  const abs = join(raiz, "privado", pessoa, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`não existe: ${rel}`);
  const real = relative(realpathSync(base), realpathSync(abs));
  if (real.startsWith("..") || real === "") throw recusa();
  return abs;
}

export function caminhoDe(raiz, pessoa, caminho) {
  if (typeof caminho !== "string") throw recusa();
  return /^arquivos\//.test(caminho.trim().replaceAll("\\", "/")) ? caminhoPrivado(raiz, pessoa, caminho) : caminhoDaEmpresa(raiz, pessoa, caminho);
}

const decodificar = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// Text of an Office XML: one paragraph (</w:p>, </a:p>) per line.
function textoXml(xml) {
  return xml.replace(/<(?:w:tab|a:tab)\b[^<>]*\/>/g, "\t").replace(/<\/(?:w:p|a:p)>|<(?:w:br|a:br)\b[^<>]*\/>/g, "\n")
    .replace(/<[^<>]+>/g, "").split("\n").map((l) => decodificar(l).trimEnd()).filter(Boolean).join("\n");
}

// Outside document: the first pass only sums what the zip declares, the second decompresses what `querer` asks. fflate cuts the
// part at the declared size, so declaring less does not exceed the cap.
function abrirZip(buf, querer = () => true) {
  const dados = new Uint8Array(buf);
  let total = 0;
  try {
    unzipSync(dados, { filter: (f) => { if (querer(f.name)) total += f.originalSize; return false; } });
    if (total <= MAX_DESCOMPRIMIDO) return unzipSync(dados, { filter: (f) => querer(f.name) });
  } catch { throw new Error("arquivo corrompido ou não é um documento Office"); }
  throw tooLarge("arquivo grande demais depois de aberto");
}

function docx(buf) {
  const z = abrirZip(buf, (n) => n === "word/document.xml");
  if (!z["word/document.xml"]) throw new Error("arquivo corrompido: sem word/document.xml");
  return { paginas: [textoXml(strFromU8(z["word/document.xml"]))], rotulo: null };
}

const SLIDE = /^ppt\/slides\/slide(\d+)\.xml$/;
function pptx(buf) {
  const z = abrirZip(buf, (n) => SLIDE.test(n));
  const nomes = Object.keys(z).map((n) => SLIDE.exec(n)).filter(Boolean).sort((a, b) => a[1] - b[1]);
  if (!nomes.length) throw new Error("arquivo corrompido: sem slides");
  return { paginas: nomes.map((m) => textoXml(strFromU8(z[m[0]]))), rotulo: "slide" };
}

// ExcelJS creates one object per cell of each range (merge, validation, name): "A1:XFD1048576" in a 5 KB file ran out of
// memory. For reading text only merges matter, and up to a cell cap.
const colunaDe = (l) => [...l].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function semIntervaloEnorme(z) {
  let celulas = 0;
  const cabe = (tag) => {
    const m = /\sref="([A-Z]{1,3})(\d{1,7}):([A-Z]{1,3})(\d{1,7})"/.exec(tag);
    const area = m ? (Math.abs(colunaDe(m[3]) - colunaDe(m[1])) + 1) * (Math.abs(m[4] - m[2]) + 1) : Infinity;
    if (celulas + area > MAX_CELULAS_MESCLADAS) return "";
    celulas += area;
    return tag;
  };
  for (const n of Object.keys(z)) {
    if (/xl\/(?:workbook|worksheets\/)/.test(n)) z[n] = strToU8(strFromU8(z[n]).replace(/<mergeCell\b[^<>]*>/g, cabe).replace(/<(\/?)definedName\b/g, "<$1nome"));
  }
  return z;
}

// A number too large in a cell formatted as a date comes as an invalid Date, and toISOString() throws. A formula holds its result inside.
function textOfCell(v) {
  if (v instanceof Date) return isNaN(v) ? "" : v.toISOString();
  if (v && typeof v === "object") return textOfCell(v.result ?? v.error ?? v.text ?? v.richText?.map((r) => r.text).join(""));
  return String(v ?? "").replace(/[\t\r\n]+/g, " ");
}

async function xlsx(buf, whole = false) {
  const wb = new ExcelJS.Workbook();
  const z = semIntervaloEnorme(abrirZip(buf));
  try { await wb.xlsx.load(Buffer.from(zipSync(z, { level: 0 })), { ignoreNodes: ["dataValidations"] }); } catch { throw new Error("planilha corrompida ou protegida"); }
  let left = MAX_SEARCH_TEXT; // for all sheets together: one long text repeated in many cells is small in the file
  const tabelas = wb.worksheets.map((ws) => {
    const linhas = [], maxRows = whole ? Infinity : MAX_LINHAS_PLANILHA, maxText = whole ? left : MAX_SAIDA;
    let tamanho = 0, total = 0;
    ws.eachRow({ includeEmpty: false }, (row) => {
      total++;
      if (linhas.length >= maxRows || tamanho > maxText) return; // past the output: the rest would be cut anyway
      const cel = [];
      // Only the filled cells for the search: a value in column XFD of every row would become 16,384 cells a row.
      if (whole) row.eachCell((c) => { const text = textOfCell(c.value); if (text) cel.push(text); });
      else for (let i = 1; i <= row.cellCount; i++) {
        cel.push(textOfCell(row.getCell(i).value));
      }
      tamanho += linhas[linhas.push({ n: row.number, texto: cel.join("\t") }) - 1].texto.length + 1;
    });
    left -= tamanho;
    return { cabeca: `[planilha ${ws.name}]\n`, nome: ws.name, linhas, total };
  });
  return { tabelas };
}

const textoPuro = (texto) => ({ paginas: [texto], rotulo: null });

// The rows of a CSV; a break inside a quoted field does not split the row. Keeps only those that may fit and counts the rest.
function csv(texto, comAspas = true) {
  if (texto.length <= MAX_SAIDA) return textoPuro(texto);
  const linhas = [];
  let de = 0, tamanho = 0, total = 0, dentro = false;
  const fechar = (ate) => {
    total++;
    if (tamanho <= MAX_SAIDA) tamanho += linhas[linhas.push({ n: total, texto: texto.slice(de, ate) }) - 1].texto.length + 1;
    de = ate + 1;
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === "\n" && !dentro) fechar(i);
    else if (c !== '"' || !comAspas) continue;
    else if (!dentro) dentro = i === de || ",;\t".includes(texto[i - 1]); // a quote in the middle of the field (5" pipe) is text
    else if (texto[i + 1] === '"') i++;
    else dentro = false;
  }
  if (dentro) return csv(texto, false); // a quote that never closes: the line break counts
  if (de < texto.length) fechar(texto.length);
  return { tabelas: [{ cabeca: "", linhas, total }] };
}

async function pdf(buf) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc;
  try {
    doc = await getDocument({ data: new Uint8Array(buf), useWorkerFetch: false, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  } catch (e) {
    throw new Error(e?.name === "PasswordException" ? "PDF protegido por senha" : "PDF corrompido ou inválido");
  }
  const paginas = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i);
      const c = await pg.getTextContent();
      let t = "";
      for (const it of c.items) t += it.str + (it.hasEOL ? "\n" : "");
      paginas.push(t.trim());
    }
  } finally { await doc.destroy(); }
  if (!paginas.some(Boolean)) throw new Error("PDF sem texto (provavelmente escaneado); peça a imagem das páginas");
  return { paginas, rotulo: "página" };
}

// The cut always says, at the end, how much came out of how much: without that the agent treats the piece as the whole file.
const avisoDeCorte = (veio, unidade, total, resto = "") => `(cortado: ${veio === 1 ? "veio" : "vieram"} ${veio} ${unidade}${veio === 1 ? "" : "s"} de ${total}${resto})`;

function cortar({ paginas, rotulo }) {
  const partes = [];
  let total = 0;
  for (let i = 0; i < paginas.length; i++) {
    const cabeca = rotulo ? `--- ${rotulo} ${i + 1} ---\n` : "", p = cabeca + paginas[i];
    if (total + p.length > MAX_SAIDA) {
      if (!i) partes.push(p.slice(0, MAX_SAIDA), avisoDeCorte(MAX_SAIDA - cabeca.length, "caractere", paginas[i].length, rotulo ? `, ${rotulo} 1` : ""));
      if (paginas.length > 1) partes.push(avisoDeCorte(i || 1, rotulo, paginas.length));
      break;
    }
    partes.push(p);
    total += p.length + 2;
  }
  return partes.join("\n\n");
}

// Spreadsheet and CSV: only whole rows. `n` is the row number in the file; `total`, how many it has (`linhas` brings only those that may fit).
function cortarTabelas(tabelas) {
  const partes = [];
  let usado = 0;
  for (const { cabeca, linhas, total } of tabelas) {
    let texto = cabeca, k = 0;
    const cabe = (s) => usado + texto.length + s.length <= MAX_SAIDA;
    for (; k < linhas.length; k++) {
      const linha = (k ? "\n" : "") + linhas[k].texto;
      if (!cabe(linha)) break;
      texto += linha;
    }
    const encheu = k < linhas.length || !cabe("");
    if (encheu && !k && partes.length) break;
    if (!k && linhas.length) texto += `${linhas[0].texto.slice(0, MAX_SAIDA - cabeca.length)}\n${avisoDeCorte(1, "linha", total, `, e a linha ${linhas[0].n} veio pela metade`)}`;
    else if (k < total) texto += `\n${avisoDeCorte(k, "linha", total, `, até a linha ${linhas[k - 1].n}`)}`;
    partes.push(texto);
    usado += texto.length + 2;
    if (encheu) break;
  }
  if (partes.length < tabelas.length) partes.push(avisoDeCorte(partes.length, "planilha", tabelas.length));
  return partes.join("\n\n");
}

async function abrirDocumento({ raiz, pessoa, caminho }, whole) {
  const abs = caminhoDe(raiz, pessoa, caminho);
  if (statSync(abs).size > MAX_BYTES) throw tooLarge("arquivo passa de 20 MB");
  const ext = abs.split(".").pop().toLowerCase();
  // For the search a CSV is plain text: the line it shows is the file's.
  const leitores = { pdf, docx, xlsx, pptx }, textos = { csv: whole ? textoPuro : csv, txt: textoPuro, md: textoPuro };
  if (!leitores[ext] && !textos[ext]) throw new Error("formato não suportado (use pdf, docx, xlsx, pptx, csv, txt ou md)");
  return textos[ext] ? { ...textos[ext](textoDe(raiz, pessoa, abs)), numbered: true } : await leitores[ext](readFileSync(abs), whole);
}

export async function lerDocumento(pedido) {
  const lido = await abrirDocumento(pedido);
  return lido.tabelas ? cortarTabelas(lido.tabelas) : cortar(lido);
}

// Every line of the document, with the page, slide or sheet it is in and its number there.
function* linesOf({ paginas, rotulo, tabelas }) {
  for (const { nome, linhas } of tabelas ?? []) for (const { n, texto } of linhas) yield { place: `planilha ${nome}`, sheet: nome, n, text: texto };
  for (const [i, pagina] of (paginas ?? []).entries()) {
    let n = 0;
    for (const text of pagina.split("\n")) yield { place: rotulo && `${rotulo} ${i + 1}`, n: ++n, text };
  }
}

// The whole text for the search index, never for a chat. A piece holds whole lines of a single place, and `line` is the number of its
// first one, null where the number would say nothing (PDF, Word, slides). Skipped blank rows go in as empty lines, so that counting
// lines from `line` gives the row of the file. `sheet` is a name the person wrote, so it counts as text. `truncated`: the file passes the ceiling and the rest stayed out.
export async function piecesForSearch(pedido) {
  const lido = await abrirDocumento(pedido, true), numbered = Boolean(lido.numbered || lido.tabelas);
  const pieces = [];
  let open = null, used = 0;
  const close = () => { if (open?.text.trim()) pieces.push({ place: open.place, sheet: open.sheet, line: numbered ? open.line : null, text: open.text }); open = null; };
  for (const { place, sheet, n, text } of linesOf(lido)) {
    let gap = open && open.place === place ? n - open.last : Infinity;
    if (gap > MAX_BLANK_ROWS || open.text.length + gap + text.length > PIECE_SIZE) { close(); gap = 1; }
    let rest = text.slice(0, MAX_SEARCH_TEXT - used);
    used += gap + text.length;
    // A line longer than a piece: cut between words.
    while (!open && rest.length > PIECE_SIZE) {
      const space = rest.slice(0, PIECE_SIZE).search(/\s\S*$/), end = space > PIECE_SIZE / 2 ? space : PIECE_SIZE;
      pieces.push({ place, sheet, line: numbered ? n : null, text: rest.slice(0, end) });
      rest = rest.slice(end);
    }
    open = open ? { ...open, last: n, text: `${open.text}${"\n".repeat(gap)}${rest}` } : { place, sheet, line: n, last: n, text: rest };
    if (used > MAX_SEARCH_TEXT) { close(); return { pieces, truncated: true }; }
  }
  close();
  return { pieces, truncated: false };
}
