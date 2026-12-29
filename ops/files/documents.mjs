// Reads text from PDF, Word, spreadsheet, presentation and plain text. Two reaches:
// `arquivos/...` is the person's private area; the rest is the brain folder, with the `ler` rules.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import ExcelJS from "exceljs";
import { caminhoDaEmpresa, textoDe } from "../company/brain.mjs";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const MAX_MERGED_CELLS = 100_000;
const MAX_OUTPUT_CHARS = 60_000;
const MAX_SHEET_ROWS = 2000;
// The search reads the whole file, in pieces of about a page. The ceiling (some 3,000 pages) only keeps one file from filling the
// database and the memory; a file that passes it is found up to there, and the search says so.
export const MAX_SEARCH_TEXT = 10_000_000;
const PIECE_SIZE = 4000;
const MAX_BLANK_ROWS = 100;

const tooLarge = (message) => Object.assign(new Error(message), { tooLarge: true });

function refusal() {
  return new Error("fora do alcance");
}

export function privatePath(root, person, path) {
  const rel = path.trim().replaceAll("\\", "/");
  const parts = rel.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p.startsWith(".") || /[\u0000-\u001f\u007f]/.test(p)) || parts.length < 2) throw refusal();
  const base = join(root, "privado", person, "arquivos");
  const abs = join(root, "privado", person, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`não existe: ${rel}`);
  const real = relative(realpathSync(base), realpathSync(abs));
  if (real.startsWith("..") || real === "") throw refusal();
  return abs;
}

export function readablePath(root, person, path) {
  if (typeof path !== "string") throw refusal();
  return /^arquivos\//.test(path.trim().replaceAll("\\", "/")) ? privatePath(root, person, path) : caminhoDaEmpresa(root, person, path);
}

// The old name, for a process started before the update: agent-file.mjs loads this module only when it is used.
export { readablePath as caminhoDe };

const decodeEntities = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// Text of an Office XML: one paragraph (</w:p>, </a:p>) per line.
function xmlText(xml) {
  return xml.replace(/<(?:w:tab|a:tab)\b[^<>]*\/>/g, "\t").replace(/<\/(?:w:p|a:p)>|<(?:w:br|a:br)\b[^<>]*\/>/g, "\n")
    .replace(/<[^<>]+>/g, "").split("\n").map((l) => decodeEntities(l).trimEnd()).filter(Boolean).join("\n");
}

// Outside document: the first pass only sums what the zip declares, the second decompresses what `wanted` asks. fflate cuts the
// part at the declared size, so declaring less does not exceed the cap.
function openZip(buf, wanted = () => true) {
  const data = new Uint8Array(buf);
  let total = 0;
  try {
    unzipSync(data, { filter: (f) => { if (wanted(f.name)) total += f.originalSize; return false; } });
    if (total <= MAX_UNCOMPRESSED_BYTES) return unzipSync(data, { filter: (f) => wanted(f.name) });
  } catch { throw new Error("arquivo corrompido ou não é um documento Office"); }
  throw tooLarge("arquivo grande demais depois de aberto");
}

function docx(buf) {
  const z = openZip(buf, (n) => n === "word/document.xml");
  if (!z["word/document.xml"]) throw new Error("arquivo corrompido: sem word/document.xml");
  return { paginas: [xmlText(strFromU8(z["word/document.xml"]))], rotulo: null };
}

const SLIDE = /^ppt\/slides\/slide(\d+)\.xml$/;
function pptx(buf) {
  const z = openZip(buf, (n) => SLIDE.test(n));
  const slides = Object.keys(z).map((n) => SLIDE.exec(n)).filter(Boolean).sort((a, b) => a[1] - b[1]);
  if (!slides.length) throw new Error("arquivo corrompido: sem slides");
  return { paginas: slides.map((m) => xmlText(strFromU8(z[m[0]]))), rotulo: "slide" };
}

// ExcelJS creates one object per cell of each range (merge, validation, name): "A1:XFD1048576" in a 5 KB file ran out of
// memory. For reading text only merges matter, and up to a cell cap.
const columnNumber = (l) => [...l].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function withoutHugeRanges(z) {
  let cells = 0;
  const keepIfFits = (tag) => {
    const m = /\sref="([A-Z]{1,3})(\d{1,7}):([A-Z]{1,3})(\d{1,7})"/.exec(tag);
    const area = m ? (Math.abs(columnNumber(m[3]) - columnNumber(m[1])) + 1) * (Math.abs(m[4] - m[2]) + 1) : Infinity;
    if (cells + area > MAX_MERGED_CELLS) return "";
    cells += area;
    return tag;
  };
  for (const n of Object.keys(z)) {
    if (/xl\/(?:workbook|worksheets\/)/.test(n)) z[n] = strToU8(strFromU8(z[n]).replace(/<mergeCell\b[^<>]*>/g, keepIfFits).replace(/<(\/?)definedName\b/g, "<$1nome"));
  }
  return z;
}

// A number too large in a cell formatted as a date comes as an invalid Date, and toISOString() throws. A formula holds its result inside.
function textOfCell(v) {
  if (v instanceof Date) return isNaN(v) ? "" : v.toISOString();
  if (v && typeof v === "object") return textOfCell(v.result ?? v.error ?? v.text ?? v.richText?.map((r) => r.text).join(""));
  return String(v ?? "").replace(/[\t\r\n]+/g, " ");
}

async function xlsx(buf, whole = false, { row: startRow, sheet } = {}) {
  const wb = new ExcelJS.Workbook();
  const z = withoutHugeRanges(openZip(buf));
  try { await wb.xlsx.load(Buffer.from(zipSync(z, { level: 0 })), { ignoreNodes: ["dataValidations"] }); } catch { throw new Error("planilha corrompida ou protegida"); }
  const selected = sheet === undefined ? wb.worksheets : wb.worksheets.filter((ws) => ws.name === sheet);
  if (!selected.length) throw new Error("planilha não encontrada");
  if (startRow !== undefined && selected.length !== 1) throw new Error("diga o nome da planilha em sheet para continuar pela linha");
  let left = MAX_SEARCH_TEXT; // for all sheets together: one long text repeated in many cells is small in the file
  const tabelas = selected.map((ws) => {
    const linhas = [], maxRows = whole ? Infinity : MAX_SHEET_ROWS, maxText = whole ? left : MAX_OUTPUT_CHARS;
    let size = 0, total = 0;
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (startRow !== undefined && row.number < startRow) return;
      total++;
      if (linhas.length >= maxRows || size > maxText) return; // past the output: the rest would be cut anyway
      const cells = [];
      // Only the filled cells for the search: a value in column XFD of every row would become 16,384 cells a row.
      if (whole) row.eachCell((c) => { const text = textOfCell(c.value); if (text) cells.push(text); });
      else for (let i = 1; i <= row.cellCount; i++) {
        cells.push(textOfCell(row.getCell(i).value));
      }
      size += linhas[linhas.push({ n: row.number, texto: cells.join("\t") }) - 1].texto.length + 1;
    });
    left -= size;
    if (startRow !== undefined && !total) throw new Error("não há linhas a partir da linha pedida");
    const first = startRow !== undefined && linhas.length ? `, a partir da linha ${linhas[0].n}` : "";
    return { cabeca: `[planilha ${ws.name}${first}]\n`, nome: ws.name, linhas, total };
  });
  return { tabelas };
}

const plainText = (text) => ({ paginas: [text], rotulo: null });

// The rows of a CSV; a break inside a quoted field does not split the row. Keeps only those that may fit and counts the rest.
function csv(text, withQuotes = true, startRow) {
  if (startRow === undefined && text.length <= MAX_OUTPUT_CHARS) return plainText(text);
  const linhas = [];
  let rowStart = 0, size = 0, total = 0, insideQuotes = false;
  const closeRow = (rowEnd) => {
    total++;
    if (total >= (startRow ?? 1) && size <= MAX_OUTPUT_CHARS) size += linhas[linhas.push({ n: total, texto: text.slice(rowStart, rowEnd) }) - 1].texto.length + 1;
    rowStart = rowEnd + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n" && !insideQuotes) closeRow(i);
    else if (c !== '"' || !withQuotes) continue;
    else if (!insideQuotes) insideQuotes = i === rowStart || ",;\t".includes(text[i - 1]); // a quote in the middle of the field (5" pipe) is text
    else if (text[i + 1] === '"') i++;
    else insideQuotes = false;
  }
  if (insideQuotes) return csv(text, false, startRow); // a quote that never closes: the line break counts
  if (rowStart < text.length) closeRow(text.length);
  if (startRow !== undefined && total < startRow) throw new Error("não há linhas a partir da linha pedida");
  return { tabelas: [{ cabeca: startRow === undefined ? "" : `[a partir da linha ${startRow}]\n`, linhas, total: total - (startRow ?? 1) + 1 }] };
}

async function pdf(buf, whole, { page } = {}) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc;
  try {
    doc = await getDocument({ data: new Uint8Array(buf), useWorkerFetch: false, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  } catch (e) {
    throw new Error(e?.name === "PasswordException" ? "PDF protegido por senha" : "PDF corrompido ou inválido");
  }
  const paginas = [], totalPages = doc.numPages;
  try {
    if (page !== undefined && page > totalPages) throw new Error("página não encontrada");
    for (let i = page ?? 1; i <= (page ?? totalPages); i++) {
      const pg = await doc.getPage(i);
      const c = await pg.getTextContent();
      let t = "";
      for (const it of c.items) t += it.str + (it.hasEOL ? "\n" : "");
      paginas.push(t.trim());
    }
  } finally { await doc.destroy(); }
  if (!paginas.some(Boolean) && page === undefined) throw new Error("PDF sem texto (provavelmente escaneado); peça a imagem das páginas");
  return { paginas, rotulo: "página", ...(page !== undefined && { selectedPage: page, totalPages }) };
}

// The cut always says, at the end, how much came out of how much: without that the agent treats the piece as the whole file.
const cutNotice = (shown, unit, total, rest = "") => `(cortado: ${shown === 1 ? "veio" : "vieram"} ${shown} ${unit}${shown === 1 ? "" : "s"} de ${total}${rest})`;

function cut({ paginas, rotulo }) {
  const parts = [];
  let total = 0;
  for (let i = 0; i < paginas.length; i++) {
    const heading = rotulo ? `--- ${rotulo} ${i + 1} ---\n` : "", p = heading + paginas[i];
    if (total + p.length > MAX_OUTPUT_CHARS) {
      if (!i) parts.push(p.slice(0, MAX_OUTPUT_CHARS), cutNotice(MAX_OUTPUT_CHARS - heading.length, "caractere", paginas[i].length, rotulo ? `, ${rotulo} 1` : ""));
      if (paginas.length > 1) parts.push(cutNotice(i || 1, rotulo, paginas.length));
      break;
    }
    parts.push(p);
    total += p.length + 2;
  }
  return parts.join("\n\n");
}

// Spreadsheet and CSV: only whole rows. `n` is the row number in the file; `total`, how many it has (`linhas` brings only those that may fit).
function cutTables(tables) {
  const parts = [];
  let used = 0;
  for (const { cabeca, linhas, total } of tables) {
    let text = cabeca, k = 0;
    const fits = (s) => used + text.length + s.length <= MAX_OUTPUT_CHARS;
    for (; k < linhas.length; k++) {
      const row = (k ? "\n" : "") + linhas[k].texto;
      if (!fits(row)) break;
      text += row;
    }
    const full = k < linhas.length || !fits("");
    if (full && !k && parts.length) break;
    if (!k && linhas.length) text += `${linhas[0].texto.slice(0, MAX_OUTPUT_CHARS - cabeca.length)}\n${cutNotice(1, "linha", total, `, e a linha ${linhas[0].n} veio pela metade`)}`;
    else if (k < total) text += `\n${cutNotice(k, "linha", total, `, até a linha ${linhas[k - 1].n}`)}`;
    parts.push(text);
    used += text.length + 2;
    if (full) break;
  }
  if (parts.length < tables.length) parts.push(cutNotice(parts.length, "planilha", tables.length));
  return parts.join("\n\n");
}

async function openDocument({ raiz, pessoa, caminho, page, row, sheet }, whole) {
  const abs = readablePath(raiz, pessoa, caminho);
  if (statSync(abs).size > MAX_BYTES) throw tooLarge("arquivo passa de 20 MB");
  const ext = abs.split(".").pop().toLowerCase();
  if (page !== undefined && !["pdf", "pptx"].includes(ext)) throw new Error("page: use com PDF ou PPTX");
  if (row !== undefined && !["xlsx", "csv", "txt", "md"].includes(ext)) throw new Error("row: use com xlsx, csv, txt ou md");
  if (sheet !== undefined && ext !== "xlsx") throw new Error("sheet: use com xlsx");
  // For the search a CSV is plain text: the line it shows is the file's.
  const readers = { pdf, docx, xlsx, pptx }, textReaders = { csv: whole ? plainText : csv, txt: plainText, md: plainText };
  if (!readers[ext] && !textReaders[ext]) throw new Error("formato não suportado (use pdf, docx, xlsx, pptx, csv, txt ou md)");
  if (textReaders[ext]) {
    const text = textoDe(raiz, pessoa, abs);
    return { ...(row === undefined ? textReaders[ext](text) : csv(text, ext === "csv", row)), numbered: true };
  }
  return readers[ext](readFileSync(abs), whole, { page, row, sheet });
}

export async function readDocument(request) {
  const { page, row, sheet } = request;
  for (const [key, value] of Object.entries({ page, row })) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) throw new Error(`${key}: use um inteiro positivo`);
  }
  if (sheet !== undefined && (typeof sheet !== "string" || !sheet.trim())) throw new Error("sheet: diga o nome da planilha");
  if (page !== undefined && (row !== undefined || sheet !== undefined)) throw new Error("use page ou row/sheet, não os dois");
  const doc = await openDocument(request);
  if (page !== undefined) {
    const total = doc.totalPages ?? doc.paginas.length;
    if (page > total) throw new Error("página ou slide não encontrado");
    const text = doc.paginas[doc.selectedPage ? 0 : page - 1];
    const heading = `--- ${doc.rotulo} ${page} ---\n`;
    const limit = MAX_OUTPUT_CHARS - heading.length;
    return heading + text.slice(0, limit) + (text.length > limit ? `\n\n${cutNotice(limit, "caractere", text.length)}` : "") +
      (page < total ? `\n\n(próximo: page=${page + 1}, de ${total})` : "");
  }
  return doc.tabelas ? cutTables(doc.tabelas) : cut(doc);
}

// Every line of the document, with the page, slide or sheet it is in and its number there.
function* linesOf({ paginas, rotulo, tabelas }) {
  for (const { nome, linhas } of tabelas ?? []) for (const { n, texto } of linhas) yield { place: `planilha ${nome}`, sheet: nome, n, text: texto };
  for (const [i, page] of (paginas ?? []).entries()) {
    let n = 0;
    for (const text of page.split("\n")) yield { place: rotulo && `${rotulo} ${i + 1}`, n: ++n, text };
  }
}

// The whole text for the search index, never for a chat. A piece holds whole lines of a single place, and `line` is the number of its
// first one, null where the number would say nothing (PDF, Word, slides). Skipped blank rows go in as empty lines, so that counting
// lines from `line` gives the row of the file. `sheet` is a name the person wrote, so it counts as text. `truncated`: the file passes the ceiling and the rest stayed out.
export async function piecesForSearch(request) {
  const doc = await openDocument(request, true), numbered = Boolean(doc.numbered || doc.tabelas);
  const pieces = [];
  let open = null, used = 0;
  const close = () => { if (open?.text.trim()) pieces.push({ place: open.place, sheet: open.sheet, line: numbered ? open.line : null, text: open.text }); open = null; };
  for (const { place, sheet, n, text } of linesOf(doc)) {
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
