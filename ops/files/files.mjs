// Generates PDF, HTML, Word, spreadsheet, CSV and presentation from structured
// content, with the design of Resources/design/tokens.json. Only writes to
// privado/<person>/arquivos/.
import { lerCliente } from "../common/client.mjs";
import { locale, noIdiomaDe } from "../common/text.mjs";
import { asReport, presentationHtml } from "./presentation.mjs";
import { readablePath } from "./documents.mjs";
import { chromiumInstalado } from "../connections/local-browser.mjs";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, HeightRule, ImageRun, PageBreak, PageNumber, Packer, Paragraph, SectionType, ShadingType, Table, TableCell, TableLayoutType, TableOfContents, TableRow, TextRun, VerticalAlign, WidthType } from "docx";
import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import PptxGenJS from "pptxgenjs";
import { ehObjeto } from "../common/util.mjs";
import { diaLocal } from "../common/timezone.mjs";

export const FORMATS = ["pdf", "html", "docx", "xlsx", "csv", "pptx"];
const MAX_BYTES = 50 * 1024 * 1024;
const CHROME_TIMEOUT_MS = 60_000;
const MAX_CHARS = 2_000_000;

const LIMITS = { titulo: 120, subtitulo: 200, data: 40, autor: 120, rodape: 120, secoes: 30, paragrafos: 50, itens: 100, texto: 5000, notas: 2000, colunas: 20, linhas: 2000, celula: 500, legenda: 200, barras: 30, validacoes: 10, valores: 30 };
const CELL_FORMATS = ["texto", "numero", "moeda", "porcentagem", "data"];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const withoutHash = (c) => c.replace("#", "");

let usedChars = 0;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function text(v, field, max, { vazio = false } = {}) {
  if (typeof v !== "string") throw new Error(`${field}: precisa ser texto`);
  v = v.replace(CONTROL_CHARS, "");
  usedChars += v.length;
  if (usedChars > MAX_CHARS) throw new Error("conteudo: passa de 2 milhões de caracteres");
  if (!vazio && !v.trim()) throw new Error(`${field}: não pode ficar vazio`);
  if (v.length > max) throw new Error(`${field}: passa de ${max} caracteres`);
  return v;
}

function list(v, field, max) {
  if (!Array.isArray(v)) throw new Error(`${field}: precisa ser uma lista`);
  if (v.length > max) throw new Error(`${field}: passa de ${max} itens`);
  return v;
}

function bool(v, field) {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new Error(`${field}: precisa ser true ou false`);
  return v;
}

export const TEMPLATES = ["relatorio", "apresentacao"];
const PRESENTATION_LIMITS = { detalhes: 4, linhas: 4, numeros: 4, colunas: 5, pares: 8, conclusao: 300, paragrafos: 3, itens: 8, texto: 700 };

// Object with required and optional text fields, each with its limit.
function fields(x, field, required, optional = {}) {
  if (!ehObjeto(x)) throw new Error(`${field}: precisa ser um objeto com ${Object.keys(required).join(" e ")}`);
  const r = {};
  for (const [k, max] of Object.entries(required)) r[k] = text(x[k], `${field}.${k}`, max).trim();
  for (const [k, max] of Object.entries(optional)) if (x[k] !== undefined) r[k] = text(x[k], `${field}.${k}`, max).trim();
  return r;
}

// Presentation: each section is a fixed-size 16:9 page. What does not fit returns as an error for the agent
// to split into another section, instead of coming out cut. A long table continues by itself on the next page.
const BLOCKS = ["tabela", "grafico", "numeros", "colunas", "pares", "preco", "foto", "fotoLado", "mosaico"];
const IMAGE_LIMITS = { texto: 400, itens: 3, paragrafos: 2, mosaicoMin: 2, mosaicoMax: 4, bytes: 12 * 1024 * 1024 };

// Reference to an image of the brain folder: only the relative path and caption. The file is opened
// later (resolveImages), because validation does not know the folder.
function imageRef(x, field) {
  if (!ehObjeto(x)) throw new Error(`${field}: precisa ser um objeto com arquivo (caminho da imagem na pasta do brain) e legenda opcional`);
  const arquivo = text(x.arquivo, `${field}.arquivo`, 240).trim().replaceAll("\\", "/");
  if (arquivo.startsWith("/") || /^[A-Za-z]:/.test(arquivo) || /^[a-z][a-z0-9+.-]*:/i.test(arquivo)) throw new Error(`${field}.arquivo: use o caminho relativo à pasta do brain (como o brain__listar mostra), nunca um caminho completo nem um link`);
  if (arquivo.split("/").some((p) => p === "..")) throw new Error(`${field}.arquivo: o caminho não pode subir de pasta (..); use o caminho a partir da pasta do brain`);
  const ext = arquivo.slice(arquivo.lastIndexOf(".") + 1).toLowerCase();
  if (!Object.hasOwn(MIMES, ext)) throw new Error(`${field}.arquivo: a imagem precisa ser ${Object.keys(MIMES).join(", ")}; esse formato não serve`);
  const r = { arquivo };
  if (x.legenda !== undefined) r.legenda = text(x.legenda, `${field}.legenda`, 120).trim();
  return r;
}
function checkPages(sections) {
  sections.forEach((s, i) => {
    const n = `secoes[${i}]`, blocks = BLOCKS.filter((b) => s[b]);
    if (s.tipo === "divisoria") {
      if (!s.titulo) throw new Error(`${n}: divisória precisa de titulo`);
      if (blocks.length || s.paragrafos || s.itens || s.conclusao) throw new Error(`${n}: divisória leva só rotulo e titulo`);
      return;
    }
    if (blocks.length > 1) throw new Error(`${n}: uma página leva um bloco só (${blocks.join(" e ")}); divida em outra seção`);
    if (s.foto && (s.paragrafos || s.itens || s.conclusao)) throw new Error(`${n}: foto inteira leva só rotulo, titulo e a legenda da foto; para texto use fotoLado, ou outra seção`);
    if (s.fotoLado && s.conclusao) throw new Error(`${n}: foto com texto ao lado não leva conclusao; ponha a frase em um parágrafo`);
    if (s.mosaico && s.itens) throw new Error(`${n}: mosaico não leva itens; use um parágrafo`);
    const maxP = s.fotoLado ? IMAGE_LIMITS.paragrafos : s.mosaico ? 1 : blocks.length ? 2 : PRESENTATION_LIMITS.paragrafos;
    if ((s.paragrafos?.length ?? 0) > maxP) throw new Error(`${n}.paragrafos: até ${maxP} por página${blocks.length ? " com " + blocks[0] : ""}; divida em outra seção`);
    s.paragrafos?.forEach((p, j) => { if (s.fotoLado && p.length > IMAGE_LIMITS.texto) throw new Error(`${n}.paragrafos[${j}]: ao lado da foto cabem até ${IMAGE_LIMITS.texto} caracteres; corte ou use uma foto inteira e outra seção para o texto`); if (p.length > PRESENTATION_LIMITS.texto) throw new Error(`${n}.paragrafos[${j}]: na apresentação, até ${PRESENTATION_LIMITS.texto} caracteres; corte ou divida`); });
    const maxI = s.fotoLado ? IMAGE_LIMITS.itens : blocks.length ? 4 : PRESENTATION_LIMITS.itens;
    if ((s.itens?.length ?? 0) > maxI) throw new Error(`${n}.itens: até ${maxI} por página${blocks.length ? " com " + blocks[0] : ""}; divida em outra seção`);
  });
}

function isNumericColumn(rows, j) {
  const vals = rows.map((l) => l[j]).filter((v) => v !== "" && v !== null && v !== undefined);
  return vals.length > 0 && vals.every((v) => typeof v === "number");
}

export function validateContent(c) {
  usedChars = 0;
  if (!ehObjeto(c)) throw new Error("conteudo: precisa ser um objeto com titulo e secoes");
  const output = { titulo: text(c.titulo, "titulo", LIMITS.titulo).trim(), secoes: [] };
  if (c.subtitulo !== undefined) output.subtitulo = text(c.subtitulo, "subtitulo", LIMITS.subtitulo).trim();
  if (c.data !== undefined) output.data = text(c.data, "data", LIMITS.data).trim();
  if (c.autor !== undefined) output.autor = text(c.autor, "autor", LIMITS.autor).trim();
  if (c.rodape !== undefined) output.rodape = text(c.rodape, "rodape", LIMITS.rodape).trim();
  if (c.capa !== undefined) output.capa = bool(c.capa, "capa");
  if (c.sumario !== undefined) output.sumario = bool(c.sumario, "sumario");
  if (c.modelo !== undefined) {
    if (!TEMPLATES.includes(c.modelo)) throw new Error(`modelo: use ${TEMPLATES.map((m) => `"${m}"`).join(" ou ")}`);
    output.modelo = c.modelo;
  }
  if (c.rotulo !== undefined) output.rotulo = text(c.rotulo, "rotulo", LIMITS.subtitulo).trim();
  if (c.detalhes !== undefined) output.detalhes = list(c.detalhes, "detalhes", PRESENTATION_LIMITS.detalhes).map((d, j) => fields(d, `detalhes[${j}]`, { rotulo: 40, texto: 120 }));
  if (c.encerramento !== undefined) {
    const e = c.encerramento;
    if (!ehObjeto(e)) throw new Error("encerramento: precisa ser um objeto com titulo");
    output.encerramento = fields(e, "encerramento", { titulo: 160 }, { nome: 80 });
    if (e.linhas !== undefined) output.encerramento.linhas = list(e.linhas, "encerramento.linhas", PRESENTATION_LIMITS.linhas).map((l, j) => text(l, `encerramento.linhas[${j}]`, 120).trim());
  }
  list(c.secoes, "secoes", LIMITS.secoes).forEach((s, i) => {
    const n = `secoes[${i}]`;
    if (!ehObjeto(s)) throw new Error(`${n}: precisa ser um objeto`);
    const section = {};
    if (s.titulo !== undefined) section.titulo = text(s.titulo, `${n}.titulo`, LIMITS.titulo).trim();
    if (s.quebraPagina !== undefined) section.quebraPagina = bool(s.quebraPagina, `${n}.quebraPagina`);
    else if (s.quebra !== undefined) section.quebraPagina = bool(s.quebra, `${n}.quebra`);
    if (s.notas !== undefined) section.notas = text(s.notas, `${n}.notas`, LIMITS.notas).trim();
    if (s.rotulo !== undefined) section.rotulo = text(s.rotulo, `${n}.rotulo`, 60).trim();
    if (s.tipo !== undefined) {
      if (s.tipo !== "divisoria") throw new Error(`${n}.tipo: só existe "divisoria"`);
      section.tipo = s.tipo;
    }
    if (s.escuro !== undefined) section.escuro = bool(s.escuro, `${n}.escuro`);
    if (s.conclusao !== undefined) section.conclusao = text(s.conclusao, `${n}.conclusao`, PRESENTATION_LIMITS.conclusao).trim();
    if (s.numeros !== undefined) section.numeros = list(s.numeros, `${n}.numeros`, PRESENTATION_LIMITS.numeros).map((x, j) => {
      const r = fields(x, `${n}.numeros[${j}]`, { valor: 24, rotulo: 60 }, { detalhe: 160 });
      if (x.destaque !== undefined) r.destaque = bool(x.destaque, `${n}.numeros[${j}].destaque`);
      return r;
    });
    if (s.colunas !== undefined) section.colunas = list(s.colunas, `${n}.colunas`, PRESENTATION_LIMITS.colunas).map((x, j) => fields(x, `${n}.colunas[${j}]`, { titulo: 80 }, { rotulo: 40, texto: 300 }));
    if (s.pares !== undefined) section.pares = list(s.pares, `${n}.pares`, PRESENTATION_LIMITS.pares).map((x, j) => fields(x, `${n}.pares[${j}]`, { termo: 60, texto: 240 }));
    if (s.preco !== undefined) {
      const p = s.preco;
      if (!ehObjeto(p)) throw new Error(`${n}.preco: precisa ser um objeto com linhas e total`);
      section.preco = {
        linhas: list(p.linhas ?? [], `${n}.preco.linhas`, PRESENTATION_LIMITS.linhas).map((x, j) => fields(x, `${n}.preco.linhas[${j}]`, { rotulo: 80, valor: 40 })),
        total: fields(p.total, `${n}.preco.total`, { rotulo: 80, valor: 40 }),
      };
      if (p.nota !== undefined) section.preco.nota = text(p.nota, `${n}.preco.nota`, 240).trim();
    }
    if (s.paragrafos !== undefined) section.paragrafos = list(s.paragrafos, `${n}.paragrafos`, LIMITS.paragrafos).map((p, j) => text(p, `${n}.paragrafos[${j}]`, LIMITS.texto));
    if (s.itens !== undefined) section.itens = list(s.itens, `${n}.itens`, LIMITS.itens).map((p, j) => text(p, `${n}.itens[${j}]`, LIMITS.celula));
    if (s.tabela !== undefined) {
      const t = s.tabela;
      if (!ehObjeto(t)) throw new Error(`${n}.tabela: precisa ser um objeto com colunas e linhas`);
      const colunas = list(t.colunas, `${n}.tabela.colunas`, LIMITS.colunas).map((k, j) => text(k, `${n}.tabela.colunas[${j}]`, LIMITS.celula));
      if (!colunas.length) throw new Error(`${n}.tabela.colunas: precisa de ao menos uma coluna`);
      const linhas = list(t.linhas, `${n}.tabela.linhas`, LIMITS.linhas).map((l, j) => {
        list(l, `${n}.tabela.linhas[${j}]`, colunas.length);
        if (l.length !== colunas.length) throw new Error(`${n}.tabela.linhas[${j}]: tem ${l.length} células e a tabela tem ${colunas.length} colunas`);
        return l.map((v, k) => {
          if (typeof v === "number") {
            if (!Number.isFinite(v)) throw new Error(`${n}.tabela.linhas[${j}][${k}]: número inválido`);
            return v;
          }
          return text(v, `${n}.tabela.linhas[${j}][${k}]`, LIMITS.celula, { vazio: true });
        });
      });
      section.tabela = { colunas, linhas };
      if (t.legenda !== undefined) section.tabela.legenda = text(t.legenda, `${n}.tabela.legenda`, LIMITS.legenda).trim();
      if (t.formatos !== undefined) {
        const formats = list(t.formatos, `${n}.tabela.formatos`, LIMITS.colunas);
        if (formats.length !== colunas.length) throw new Error(`${n}.tabela.formatos: tem ${formats.length} formatos e a tabela tem ${colunas.length} colunas`);
        section.tabela.formatos = formats.map((f, j) => {
          if (!CELL_FORMATS.includes(f)) throw new Error(`${n}.tabela.formatos[${j}]: use ${CELL_FORMATS.join(", ")}`);
          return f;
        });
      }
      if (t.validacoes !== undefined) {
        section.tabela.validacoes = list(t.validacoes, `${n}.tabela.validacoes`, LIMITS.validacoes).map((v, j) => {
          const field = `${n}.tabela.validacoes[${j}]`;
          if (!ehObjeto(v)) throw new Error(`${field}: precisa ser um objeto com coluna e valores`);
          const column = typeof v.coluna === "number" ? v.coluna : text(v.coluna, `${field}.coluna`, LIMITS.celula);
          const index = typeof column === "number" ? column : colunas.indexOf(column);
          if (!Number.isInteger(index) || index < 0 || index >= colunas.length) throw new Error(`${field}.coluna: "${column}" não existe nas colunas da tabela`);
          const valores = list(v.valores, `${field}.valores`, LIMITS.valores).map((x, k) => text(x, `${field}.valores[${k}]`, 60));
          if (!valores.length) throw new Error(`${field}.valores: precisa de ao menos uma opção`);
          if (valores.some((x) => /[",\r\n]/.test(x))) throw new Error(`${field}.valores: opção com vírgula ou aspas não é aceita`);
          if (valores.join(",").length > 220) throw new Error(`${field}.valores: a lista passa de 220 caracteres`);
          return { coluna: index, valores };
        });
      }
      if (t.total !== undefined) {
        section.tabela.total = bool(t.total, `${n}.tabela.total`);
        const formats = tableFormats(section.tabela);
        if (section.tabela.total && !colunas.some((_, j) => isNumericColumn(linhas, j) && formats[j] !== "porcentagem")) throw new Error(`${n}.tabela.total: a tabela precisa de ao menos uma coluna numérica somável`);
      }
      // In the presentation: bold rows (subtotal), the last as result (dark band) and the assumptions note.
      if (t.destaques !== undefined) section.tabela.destaques = list(t.destaques, `${n}.tabela.destaques`, LIMITS.linhas).map((x, j) => {
        if (!Number.isInteger(x) || x < 0 || x >= linhas.length) throw new Error(`${n}.tabela.destaques[${j}]: use o número da linha, de 0 a ${linhas.length - 1}`);
        return x;
      });
      if (t.resultado !== undefined) section.tabela.resultado = bool(t.resultado, `${n}.tabela.resultado`);
      if (t.nota !== undefined) section.tabela.nota = text(t.nota, `${n}.tabela.nota`, 600).trim();
    }
    if (s.grafico !== undefined) {
      const g = s.grafico;
      if (!ehObjeto(g)) throw new Error(`${n}.grafico: precisa ser um objeto`);
      if (g.tipo !== "barras" && g.tipo !== "linha") throw new Error(`${n}.grafico.tipo: use "barras" ou "linha"`);
      const rotulos = list(g.rotulos, `${n}.grafico.rotulos`, LIMITS.barras).map((r, j) => text(r, `${n}.grafico.rotulos[${j}]`, 60));
      const valores = list(g.valores, `${n}.grafico.valores`, LIMITS.barras);
      if (!rotulos.length) throw new Error(`${n}.grafico.rotulos: precisa de ao menos um rótulo`);
      if (valores.length !== rotulos.length) throw new Error(`${n}.grafico: ${rotulos.length} rótulos e ${valores.length} valores; precisam ser do mesmo tamanho`);
      valores.forEach((v, j) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${n}.grafico.valores[${j}]: precisa ser número`); });
      section.grafico = { tipo: g.tipo, rotulos, valores };
      if (g.titulo !== undefined) section.grafico.titulo = text(g.titulo, `${n}.grafico.titulo`, LIMITS.titulo).trim();
      if (g.legenda !== undefined) section.grafico.legenda = text(g.legenda, `${n}.grafico.legenda`, LIMITS.legenda).trim();
    }
    if (s.foto !== undefined) section.foto = imageRef(s.foto, `${n}.foto`);
    if (s.fotoLado !== undefined) {
      section.fotoLado = imageRef(s.fotoLado, `${n}.fotoLado`);
      if (s.fotoLado.lado !== undefined) {
        if (s.fotoLado.lado !== "esquerda" && s.fotoLado.lado !== "direita") throw new Error(`${n}.fotoLado.lado: use "esquerda" ou "direita"`);
        section.fotoLado.lado = s.fotoLado.lado;
      }
    }
    if (s.mosaico !== undefined) {
      const photos = list(s.mosaico, `${n}.mosaico`, IMAGE_LIMITS.mosaicoMax);
      if (photos.length < IMAGE_LIMITS.mosaicoMin) throw new Error(`${n}.mosaico: precisa de ${IMAGE_LIMITS.mosaicoMin} a ${IMAGE_LIMITS.mosaicoMax} fotos; com uma só use foto ou fotoLado`);
      section.mosaico = photos.map((f, j) => imageRef(f, `${n}.mosaico[${j}]`));
    }
    output.secoes.push(section);
  });
  if (output.modelo === "apresentacao") checkPages(output.secoes);
  return output;
}

const MIMES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const FONT_MIMES = { woff2: ["font/woff2", "woff2"], woff: ["font/woff", "woff"], ttf: ["font/ttf", "truetype"], otf: ["font/otf", "opentype"] };

// Width and height of png, jpg or webp reading the header; null if not recognized.
export function imageSize(b) {
  const d = measure(b);
  return d && d.w > 0 && d.h > 0 ? d : null;
}

function measure(b) {
  try {
    if (b.subarray(1, 4).toString() === "PNG") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i < b.length - 9;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
        i += 2 + (m === 0xff || (m >= 0xd0 && m <= 0xd9) || m === 0x01 ? -1 : b.readUInt16BE(i + 2));
      }
    }
    if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") {
      const t = b.subarray(12, 16).toString();
      if (t === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
      if (t === "VP8L") { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }; }
      if (t === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    }
  } catch { /* short header */ }
  return null;
}

const imageUri = (fileName, mime) => (existsSync(fileName) ? `data:${mime};base64,${readFileSync(fileName).toString("base64")}` : null);

export const FONT_FAMILY = /^[A-Za-z][A-Za-z0-9 -]{0,39}$/, HEX = /^#[0-9A-Fa-f]{6}$/;
export const FALLBACK_COLORS = { verde: "#2E3D38", verdeMedio: "#4C665E", marrom: "#615142", marromEscuro: "#2C2216", laranja: "#CB6D31", fundo: "#ECECEC", superficie: "#FFFFFF", texto: "#0F0F0F", textoSecundario: "#7B7B7B", borda: "#E7E7E7" };

// Built-in neutral design: applies when neither the person nor the installation has tokens.json (a new installation does not error).
export const DEFAULT_TOKENS = Object.freeze({
  cores: Object.freeze({ verde: "#1F2A3A", verdeMedio: "#3E566B", marrom: "#4A4A4A", marromEscuro: "#1C1C1C", laranja: "#C8641E", fundo: "#EEF0F2", superficie: "#FFFFFF", texto: "#111111", textoSecundario: "#6B6B6B", borda: "#DDE0E3" }),
  fontes: Object.freeze({ texto: "Arial", titulo: "Georgia", tituloEstilo: "normal" }),
});

// The person's design folder, inside their private area. Only the validated person name goes into the path.
export const designFolder = (root, person) => join(root, "privado", person, "design");
const PERSON_RE = /^[a-z][a-z0-9-]*$/;
// The folder realpath leaves privado/<person>/ (an outside link does not count): returns the path if safe, otherwise null.
function safeFolder(root, person) {
  if (typeof person !== "string" || !PERSON_RE.test(person)) return null;
  const folder = designFolder(root, person);
  if (!existsSync(join(folder, "tokens.json"))) return null;
  try {
    const base = realpathSync(join(root, "privado", person));
    const rel = relative(base, realpathSync(folder));
    return rel === "design" ? folder : null;
  } catch { return null; }
}

// Who rules the design, in this order: the person's (privado/<person>/design), the installation's (Resources/design)
// and the built-in default. An agent called on behalf of a person never looks at another's folder.
export function readTokens(root, person) {
  const personFolder = safeFolder(root, person);
  if (personFolder) { try { return { ...readTokensFrom(root, personFolder, true), origem: "pessoa" }; } catch { /* unreadable file: falls to the next */ } }
  const folder = join(root, "Resources", "design");
  if (existsSync(join(folder, "tokens.json"))) return { ...readTokensFrom(root, folder, false), origem: "instalacao" };
  return { ...readTokensFrom(root, null, false, DEFAULT_TOKENS), origem: "padrao" };
}

// tokens.json is edited by hand in the repository: a field outside the pattern falls to the fallback value
// instead of becoming junk in the CSS, the spreadsheet ARGB or the slide font.
// `pessoal`: logo and fonts only count inside the person's design folder.
function readTokensFrom(root, folder, personal, data) {
  const t = data ?? JSON.parse(readFileSync(join(folder, "tokens.json"), "utf8"));
  const isInside = (p) => { try { return !relative(realpathSync(folder), realpathSync(p)).startsWith(".."); } catch { return false; } };
  const logoRel = typeof t.logo === "string" ? t.logo : "";
  const logoPath = logoRel && folder ? join(root, logoRel) : null;
  const hasLogo = logoPath && !logoRel.includes("..") && existsSync(logoPath) && (!personal || isInside(logoPath));
  const logo = hasLogo ? logoPath : null;
  const mime = hasLogo ? MIMES[logo.slice(logo.lastIndexOf(".") + 1).toLowerCase()] : null;
  const font = (rel) => {
    if (!folder || typeof rel !== "string" || rel.includes("..") || /^[\\/]/.test(rel)) return null;
    const p = join(folder, rel), ext = p.slice(p.lastIndexOf(".") + 1).toLowerCase();
    const mf = FONT_MIMES[ext];
    const uri = mf && (!personal || (existsSync(p) && isInside(p))) ? imageUri(p, mf[0]) : null;
    return uri ? { uri, formato: mf[1] } : null;
  };
  const f = t.fontes ?? {}, e = t.espacamento ?? {};
  const family = (v, fallback) => (FONT_FAMILY.test(v ?? "") ? v : fallback);
  const step = (v, fallback) => (Number.isInteger(v) && v >= 0 && v <= 80 ? v : fallback);
  const color = (k) => (HEX.test(t.cores?.[k] ?? "") ? t.cores[k].toUpperCase() : FALLBACK_COLORS[k]);
  return {
    ...t,
    cores: Object.fromEntries(Object.keys(FALLBACK_COLORS).map((k) => [k, color(k)])),
    fontes: {
      texto: family(f.texto, "sans-serif"), titulo: family(f.titulo, "serif"),
      tituloEstilo: f.tituloEstilo === "italic" ? "italic" : "normal",
      rotuloEspacamento: /^\d(?:\.\d{1,2})?em$/.test(f.rotuloEspacamento ?? "") ? f.rotuloEspacamento : "0.08em",
    },
    espacamento: { pagina: step(e.pagina, 32), secao: step(e.secao, 24), bloco: step(e.bloco, 12) },
    logoArquivo: hasLogo && mime ? logo : null,
    logoUri: hasLogo && mime ? imageUri(logo, mime) : null,
    logoDim: hasLogo && mime ? imageSize(readFileSync(logo)) : null,
    marca: typeof t.marca === "string" && t.marca.trim() ? t.marca.trim().slice(0, 60) : null,
    fonteTexto: font(f.arquivos?.texto),
    fonteTitulo: font(f.arquivos?.titulo),
  };
}

// Opens the images of the photo pieces and puts the data URI in `uri`. The path goes through the brain__ler rules
// (readablePath, the same as ler_documento): company folders this person may see and their attachments (arquivos/...), never another person's privado/
// nor someone else's project. Out of reach answers the same as "not found", so as not to reveal the file exists.
// The error message is for the agent to pass on without the technical path to the end user.
export function resolveImages(c, root, person) {
  const openImage = (ref, field) => {
    let real;
    try { real = readablePath(root, person, ref.arquivo); }
    catch { throw new Error(`${field}: não achei essa imagem na pasta do brain ("${ref.arquivo}"). Use brain__listar para achar o nome certo, o arquivos/... do anexo se a pessoa mandou a foto no chat, ou troque a peça por uma sem foto. Ao usuário, diga só que não encontrou a foto, sem citar o caminho.`); }
    const b = readFileSync(real);
    if (b.length > IMAGE_LIMITS.bytes) throw new Error(`${field}: a imagem passa de ${IMAGE_LIMITS.bytes / 1024 / 1024} MB; use uma versão menor`);
    if (!imageSize(b)) throw new Error(`${field}: esse arquivo não é uma imagem que eu consiga abrir; use outra foto`);
    const ext = ref.arquivo.slice(ref.arquivo.lastIndexOf(".") + 1).toLowerCase();
    ref.uri = `data:${MIMES[ext]};base64,${b.toString("base64")}`;
  };
  c.secoes.forEach((s, i) => {
    if (s.foto) openImage(s.foto, `secoes[${i}].foto`);
    if (s.fotoLado) openImage(s.fotoLado, `secoes[${i}].fotoLado`);
    s.mosaico?.forEach((f, j) => openImage(f, `secoes[${i}].mosaico[${j}]`));
  });
}

const isNumber = (v) => typeof v === "number";
const hasCover = (c) => c.capa ?? Boolean(c.data || c.autor);
const hasToc = (c) => c.sumario ?? (hasCover(c) && c.secoes.filter((s) => s.titulo).length >= 3);
const coverDate = (c) => c.data ?? (hasCover(c) ? new Intl.DateTimeFormat(locale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date()) : undefined);

function brazilianDate(v) {
  const m = typeof v === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
}

function fmt(v, format) {
  if (!isNumber(v)) return format === "data" ? brazilianDate(v) : v;
  if (format === "moeda") return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  if (format === "porcentagem") return `${(v * 100).toLocaleString(locale(), { maximumFractionDigits: 1 })}%`;
  return v.toLocaleString(locale(), { maximumFractionDigits: 2 });
}

function tableFormats(t) {
  return t.colunas.map((_, j) => {
    if (t.formatos?.[j]) return t.formatos[j];
    const filled = t.linhas.map((l) => l[j]).filter((v) => v !== "" && v !== null && v !== undefined);
    if (!filled.length || !filled.every(isNumber)) return "texto";
    const header = String(t.colunas[j]).toLowerCase();
    if (/%|percent|participa/.test(header) && filled.every((v) => v >= 0 && v <= 1)) return "porcentagem";
    if (/r\$|preço|preco|receita/.test(header)) return "moeda";
    return "numero";
  });
}

function tableTotals(t) {
  if (!t.total) return null;
  const formats = tableFormats(t);
  return t.colunas.map((_, j) => {
    if (formats[j] === "porcentagem" || !isNumericColumn(t.linhas, j)) return null;
    const sum = t.linhas.reduce((s, l) => s + l[j], 0);
    return Math.round(sum * 1e6) / 1e6;
  });
}

const isNumericFormat = (format) => format === "numero" || format === "moeda" || format === "porcentagem";
const fmtAxis = (v) => v.toLocaleString(locale(), { maximumFractionDigits: Math.abs(v) >= 10 ? 0 : 1 });

function chartSvg(g, k) {
  const { texto: t, textoSecundario, borda, verdeMedio } = k.cores;
  if (g.tipo === "linha") {
    const width = 640, height = 240, left = 54, right = 26, top = 22, base = 42;
    const min = Math.min(0, ...g.valores), max = Math.max(0, ...g.valores) || 1, range = max - min || 1;
    const px = (i) => left + (i * (width - left - right)) / Math.max(1, g.rotulos.length - 1);
    const py = (v) => top + (1 - (v - min) / range) * (height - top - base);
    const anchor = (i) => (i === 0 ? "start" : i === g.rotulos.length - 1 ? "end" : "middle");
    const grid = [0, 0.25, 0.5, 0.75, 1].map((p) => {
      const y = top + p * (height - top - base), v = max - p * range;
      return `<line x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}" stroke="${borda}" stroke-width="1"/>`
        + `<text x="${left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${textoSecundario}">${esc(fmtAxis(v))}</text>`;
    }).join("");
    const points = g.valores.map((v, i) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
    const line = `<polyline points="${points}" fill="none" stroke="${verdeMedio}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    const dots = g.valores.map((v, i) => `<circle cx="${px(i).toFixed(1)}" cy="${py(v).toFixed(1)}" r="4" fill="${verdeMedio}"/>`).join("");
    const values = g.valores.map((v, i) => `<text x="${px(i).toFixed(1)}" y="${(py(v) - 10).toFixed(1)}" text-anchor="${anchor(i)}" font-size="10" fill="${textoSecundario}">${esc(fmt(v))}</text>`).join("");
    const labels = g.rotulos.map((r, i) => `<text x="${px(i).toFixed(1)}" y="${height - 18}" text-anchor="${anchor(i)}" font-size="10" fill="${t}">${esc(String(r).length > 14 ? `${String(r).slice(0, 13)}…` : r)}</text>`).join("");
    return `<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(g.titulo ?? "gráfico de linha")}">${grid}${line}${dots}${values}${labels}</svg>`;
  }
  const longestLabel = Math.max(0, ...g.rotulos.map((r) => String(r).length));
  const width = 640, line = 30, margin = Math.min(220, Math.max(110, longestLabel * 6.4));
  const plotHeight = g.rotulos.length * line + 8, base = 26, h = plotHeight + base;
  const min = Math.min(0, ...g.valores), max = Math.max(0, ...g.valores), range = max - min || 1;
  const plot = width - margin - 80, zero = margin + ((0 - min) / range) * plot;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((p) => {
    const x = margin + p * plot;
    const value = min + p * range;
    return `<line x1="${x.toFixed(1)}" y1="4" x2="${x.toFixed(1)}" y2="${plotHeight}" stroke="${borda}" stroke-width="1"/>`
      + `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="10" fill="${textoSecundario}">${esc(fmtAxis(value))}</text>`;
  }).join("") + `<line x1="${zero.toFixed(1)}" y1="4" x2="${zero.toFixed(1)}" y2="${plotHeight}" stroke="${textoSecundario}" stroke-width="1"/>`;
  const bars = g.rotulos.map((r, i) => {
    const v = g.valores[i], w = (Math.abs(v) / range) * plot;
    const x = v >= 0 ? zero : zero - w;
    const y = i * line + 8;
    const anchor = v >= 0 ? "start" : "end";
    return `<text x="${(margin - 8).toFixed(1)}" y="${y + 12}" text-anchor="end" font-size="12" fill="${t}">${esc(r)}</text>`
      + `<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(0.5, w).toFixed(1)}" height="18" fill="${verdeMedio}" rx="2"/>`
      + `<text x="${(v >= 0 ? x + w + 6 : x - 6).toFixed(1)}" y="${y + 12}" text-anchor="${anchor}" font-size="12" fill="${textoSecundario}">${esc(fmt(v))}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${width} ${h}" width="100%" role="img" aria-label="${esc(g.titulo ?? "gráfico de barras")}"><title>${esc(g.titulo ?? "Gráfico de barras")}</title>${grid}${bars}</svg>`;
}

function tableHtml(t) {
  const formats = tableFormats(t);
  const head = t.colunas.map((c, j) => `<th scope="col"${isNumericFormat(formats[j]) ? ' class="n"' : ""}>${esc(c)}</th>`).join("");
  const body = t.linhas.map((l) => `<tr>${l.map((v, j) => `<td${isNumericFormat(formats[j]) || isNumber(v) ? ' class="n"' : ""}>${esc(fmt(v, formats[j]))}</td>`).join("")}</tr>`).join("");
  const totals = tableTotals(t);
  const foot = totals ? `<tfoot><tr>${totals.map((v, j) => (j === 0 ? "<td>Total</td>" : `<td${isNumericFormat(formats[j]) ? ' class="n"' : ""}>${v === null ? "" : esc(fmt(v, formats[j]))}</td>`)).join("")}</tr></tfoot>` : "";
  return `<table>${t.legenda ? `<caption>${esc(t.legenda)}</caption>` : ""}<thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`;
}

const cssText = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/</g, "\\3C ").replace(/>/g, "\\3E ").replace(/\r?\n/g, " ");
const sectionId = (i) => `s${i + 1}`;

export function templateHtml(content, tokens) {
  const c = validateContent(content);
  const k = tokens;
  const f = k.fontes, p = k.espacamento;
  const face = (name, file, style, weight) => (file ? `@font-face{font-family:"${name}";src:url(${file.uri}) format("${file.formato}");font-weight:${weight};font-style:${style}}` : "");
  const fontFaces = [face(f.texto, k.fonteTexto, "normal", "300 800"), face(f.titulo, k.fonteTitulo, f.tituloEstilo, "400")].filter(Boolean).join("\n");
  const sections = c.secoes.map((s, i) => {
    const classes = [s.quebraPagina ? "quebra" : "", s.grafico && !s.tabela ? "com-grafico" : ""].filter(Boolean).join(" ");
    return [
    `<section${classes ? ` class="${classes}"` : ""} id="${sectionId(i)}">`,
    s.titulo ? `<h2>${`<span class="num">${String(i + 1).padStart(2, "0")}</span> `}${esc(s.titulo)}</h2>` : "",
    ...(s.paragrafos ?? []).map((t) => `<p>${esc(t)}</p>`),
    s.itens ? `<ul>${s.itens.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "",
    s.tabela ? tableHtml(s.tabela) : "",
    s.grafico ? `<figure>${s.grafico.titulo || s.grafico.legenda ? `<figcaption>${esc(s.grafico.titulo ?? s.grafico.legenda)}</figcaption>` : ""}${chartSvg(s.grafico, k)}</figure>` : "",
    "</section>",
    ].join("");
  }).join("\n");
  const toc = hasToc(c) ? `<nav class="sumario"><div class="rotulo">Sumário</div><ol>${c.secoes.map((s, i) => `<li><a href="#${sectionId(i)}"><span class="indice">${String(i + 1).padStart(2, "0")}</span><span>${esc(s.titulo ?? `Seção ${i + 1}`)}</span></a></li>`).join("")}</ol></nav>` : "";
  const meta = [coverDate(c), c.autor].filter(Boolean).join(" · ");
  const runningTitle = cssText(c.titulo.toUpperCase());
  const runningDate = cssText(coverDate(c) ?? "");
  const footer = cssText((c.rodape ?? c.autor ?? c.titulo).toUpperCase());
  const cover = hasCover(c);
  return `<!doctype html>
<html lang="${locale()}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(c.titulo)}</title>
<style>
${fontFaces}
@page{size:A4;margin:16mm;@top-left{content:"${runningTitle}";font:700 8pt "${f.texto}",sans-serif;color:${k.cores.textoSecundario};letter-spacing:${f.rotuloEspacamento}}@top-right{content:"${runningDate}";font:8pt "${f.texto}",sans-serif;color:${k.cores.textoSecundario}}@bottom-left{content:"${footer}";font:8pt "${f.texto}",sans-serif;color:${k.cores.textoSecundario};letter-spacing:${f.rotuloEspacamento}}@bottom-right{content:"Página " counter(page) " de " counter(pages);font:8pt "${f.texto}",sans-serif;color:${k.cores.textoSecundario}}}
${cover ? "@page:first{margin:0;@top-left{content:none}@top-right{content:none}@bottom-left{content:none}@bottom-right{content:none}}" : ""}
*{box-sizing:border-box}
body{margin:0;background:${k.cores.fundo};color:${k.cores.texto};font:14.5px/1.6 "${f.texto}",system-ui,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact;overflow-wrap:break-word}
.pagina{max-width:820px;margin:32px auto;background:${k.cores.superficie};box-shadow:0 18px 50px rgba(0,0,0,.08)}
header{background:${k.cores.verde};color:#fff;padding:${p.pagina * 1.4}px ${p.pagina * 2}px;position:relative}
header img{height:28px;width:auto;display:block;margin-bottom:${p.secao}px;filter:brightness(0) invert(1)}
header .topo{display:flex;justify-content:space-between;align-items:flex-start;gap:24px}
header .data{margin:0;font-size:10px;letter-spacing:${f.rotuloEspacamento};opacity:.7;white-space:nowrap}
header.capa{min-height:240mm;display:flex;flex-direction:column;justify-content:space-between;break-after:page}
header.capa img{height:40px;margin-bottom:0}
header.capa h1{font-size:46px;line-height:1.05;max-width:19ch;text-wrap:balance}
header.capa .sub{font-size:12px;opacity:.72;margin-top:14px}
h1{margin:0;font:${f.tituloEstilo} 400 34px/1.2 "${f.titulo}","Iowan Old Style",serif}
.sub{margin:8px 0 0;opacity:.8;text-transform:uppercase;letter-spacing:${f.rotuloEspacamento};font-size:11px}
main{padding:${p.pagina}px ${p.pagina * 2}px ${p.secao * 2}px;border-top:4px solid ${k.cores.laranja}}
header.capa + main{border-top:0;padding-top:${p.secao}px}
section{margin-top:${p.secao}px}
section.quebra{break-before:page}
section.com-grafico{break-inside:avoid}
h2{break-after:avoid;margin:0 0 ${p.bloco}px;font:${f.tituloEstilo} 400 26px/1.15 "${f.titulo}","Iowan Old Style",serif;color:${k.cores.marromEscuro}}
h2 .num{font:700 11px/1 "${f.texto}",sans-serif;font-style:normal;color:${k.cores.laranja};letter-spacing:${f.rotuloEspacamento};vertical-align:middle;margin-right:12px}
p{margin:0 0 ${p.bloco}px}
ul{margin:0 0 ${p.bloco}px;padding-left:20px}
li+li{margin-top:4px}
table{width:100%;border-collapse:collapse;margin:${p.bloco}px 0;font-size:13px}
caption{caption-side:top;text-align:left;font-size:11px;color:${k.cores.textoSecundario};padding:0 0 6px}
th{background:${k.cores.verde};color:#fff;text-align:left;padding:8px 10px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:${f.rotuloEspacamento}}
td{padding:8px 10px;border-bottom:1px solid ${k.cores.borda};vertical-align:top}
tbody tr:nth-child(even) td{background:${k.cores.fundo}}
tfoot td{font-weight:700;color:${k.cores.marrom};background:${k.cores.fundo};border-top:2px solid ${k.cores.verde}}
.n{text-align:right;font-variant-numeric:tabular-nums}
p,li{orphans:3;widows:3}
figure{margin:${p.bloco}px 0;break-inside:avoid;break-before:avoid}
figcaption{font-size:11px;text-transform:uppercase;letter-spacing:${f.rotuloEspacamento};color:${k.cores.textoSecundario};margin-bottom:6px}
.sumario{margin:${p.secao}px 0 0;padding:${p.secao}px 0 0;border-top:1px solid ${k.cores.borda}}
.rotulo{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:${f.rotuloEspacamento};color:${k.cores.laranja};margin-bottom:10px}
.sumario ol{list-style:none;margin:0;padding:0}
.sumario li{border-bottom:1px solid ${k.cores.borda}}
.sumario a{display:flex;gap:14px;padding:9px 0;color:${k.cores.texto};text-decoration:none}
.sumario .indice{font-size:10px;font-weight:700;color:${k.cores.laranja};letter-spacing:${f.rotuloEspacamento};padding-top:3px}
@media (max-width:720px){
.pagina{margin:0;box-shadow:none}
header{padding:24px 20px}
header .topo{flex-wrap:wrap;gap:12px}
header .data{white-space:normal;font-size:9px;line-height:1.4}
header.capa{min-height:70vh;padding:28px 20px 24px}
header.capa h1{font-size:34px;max-width:none}
h1{font-size:28px}
main{padding:24px 20px 32px}
h2{font-size:22px}
table{font-size:11px}
th,td{padding:6px 8px}
.sumario a{gap:10px}
}
@media print{body{background:#fff}.pagina{max-width:none;margin:0;box-shadow:none}header.capa{min-height:297mm;padding:32mm 24mm}section{margin-top:18px}h2{margin-bottom:8px}p{margin-bottom:8px}figure{margin:8px 0}figcaption{margin-bottom:4px}tr{break-inside:avoid}thead{display:table-header-group}.sumario{break-after:page}}
</style></head>
<body><div class="pagina">
<header${cover ? ' class="capa"' : ""}><div class="topo"><div>${k.logoUri ? `<img src="${k.logoUri}" alt="">` : ""}</div>${meta ? `<p class="data">${esc(meta)}</p>` : ""}</div><div class="titulo-capa"><h1>${esc(c.titulo)}</h1>${c.subtitulo ? `<p class="sub">${esc(c.subtitulo)}</p>` : ""}</div></header>
<main>
${toc}
${sections}
</main></div></body></html>
`;
}

const CHROME_PATHS = {
  win32: [
    join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
    join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
  ],
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"],
};

export function findChrome() {
  const candidates = [process.env.CHROME_PATH, ...(CHROME_PATHS[process.platform] ?? [])].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

function killTree(child) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch { /* already gone */ }
}

function runChrome(chrome, args) {
  return new Promise((resolve, reject) => {
    // detached: Chrome becomes group leader and kill(-pid) also takes down the children.
    const child = spawn(chrome, args, { stdio: "ignore", detached: true, windowsHide: true });
    const stop = () => killTree(child);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stop(); }, CHROME_TIMEOUT_MS);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      stop();
      if (timedOut) reject(new Error("PDF: o Chrome passou de 60 s e foi interrompido"));
      else if (code !== 0) reject(new Error(`PDF: o Chrome saiu com código ${code}`));
      else resolve();
    });
  });
}

// The browser the app downloads for the Developer (PLAYWRIGHT_BROWSERS_PATH), used when no Chrome is installed.
async function downloadedBrowser() {
  try {
    const { chromium } = await import("playwright-core");
    const browserPath = chromium.executablePath();
    return browserPath && chromiumInstalado(browserPath) ? browserPath : null;
  } catch {
    return null;
  }
}

async function pdf(html) {
  const chrome = findChrome() ?? (await downloadedBrowser());
  if (!chrome) throw new Error("PDF indisponível: Chrome não encontrado (CHROME_PATH). Instale o Chrome ou baixe o navegador na configuração do Developer");
  const tmp = mkdtempSync(join(tmpdir(), "arquivo-pdf-"));
  try {
    const inputFile = join(tmp, "entrada.html"), outputFile = join(tmp, "saida.pdf");
    writeFileSync(inputFile, html);
    await runChrome(chrome, [
      "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
      `--user-data-dir=${join(tmp, "perfil")}`,
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost",
      `--print-to-pdf=${outputFile}`, pathToFileURL(inputFile).href,
    ]);
    if (!existsSync(outputFile)) throw new Error("o Chrome não gerou o PDF");
    return readFileSync(outputFile);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const csvCell = (v) => {
  let s = isNumber(v) ? String(v).replace(".", ",") : String(v);
  if (!isNumber(v) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

// ";" separator and decimal comma: Portuguese Excel opens without a wizard.
function csv(c) {
  const blocks = c.secoes.filter((s) => s.tabela).map((s) => {
    const totals = tableTotals(s.tabela);
    return [
      ...(s.titulo ? [csvCell(s.titulo)] : []),
      s.tabela.colunas.map(csvCell).join(";"),
      ...s.tabela.linhas.map((l) => l.map(csvCell).join(";")),
      ...(totals ? [totals.map((v, j) => csvCell(j === 0 ? "Total" : v === null ? "" : v)).join(";")] : []),
    ].join("\r\n");
  });
  if (!blocks.length) throw new Error("CSV precisa de ao menos uma seção com tabela");
  return Buffer.from("﻿" + blocks.join("\r\n\r\n") + "\r\n", "utf8");
}

const DOCX_WIDTH = 9412;
const DOCX_LOGO_TYPES = { png: "png", jpg: "jpg", jpeg: "jpg" };

function docxLogo(k, height = 34) {
  const ext = k.logoArquivo?.slice(k.logoArquivo.lastIndexOf(".") + 1).toLowerCase();
  const type = DOCX_LOGO_TYPES[ext];
  if (!type || !k.logoDim) return null;
  const ratio = k.logoDim.w / k.logoDim.h;
  const h = height, w = Math.min(h * ratio, height * 4.7);
  return new ImageRun({ type, data: readFileSync(k.logoArquivo), transformation: { width: Math.round(w), height: Math.round(w / ratio) } });
}

function docxWidths(t) {
  const formats = tableFormats(t);
  const weights = t.colunas.map((col, j) => {
    const longest = Math.max(String(col).length, ...t.linhas.map((l) => String(fmt(l[j], formats[j])).length), 0);
    return Math.max(isNumericFormat(formats[j]) ? 12 : 8, Math.min(44, longest));
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  const n = t.colunas.length;
  const minimum = Math.min(640, Math.floor(DOCX_WIDTH / n));
  let widths = weights.map((p) => Math.max(minimum, Math.round((p / sum) * DOCX_WIDTH)));
  const currentSum = widths.reduce((a, b) => a + b, 0);
  if (currentSum > DOCX_WIDTH) {
    const scale = (DOCX_WIDTH - minimum * n) / (currentSum - minimum * n);
    widths = widths.map((w) => Math.max(minimum, Math.floor(minimum + (w - minimum) * scale)));
  }
  const adjustment = DOCX_WIDTH - widths.reduce((a, b) => a + b, 0);
  widths[widths.length - 1] += adjustment;
  return widths;
}

function docxTable(t, k, color) {
  const formats = tableFormats(t);
  const widths = docxWidths(t);
  const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const rowBorder = { style: BorderStyle.SINGLE, size: 4, color: color("borda") };
  const cell = (v, j, header, striped, total = false) => new TableCell({
    width: { size: widths[j], type: WidthType.DXA },
    borders: { top: noBorder, bottom: header || total ? { style: BorderStyle.SINGLE, size: 8, color: color("verde") } : rowBorder, left: noBorder, right: noBorder },
    shading: header ? { type: ShadingType.CLEAR, fill: color("verde"), color: "auto" } : striped || total ? { type: ShadingType.CLEAR, fill: color("fundo"), color: "auto" } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 },
    verticalAlign: VerticalAlign.CENTER,
    children: [new Paragraph({
      alignment: isNumericFormat(formats[j]) || isNumber(v) ? AlignmentType.RIGHT : AlignmentType.LEFT,
      spacing: { after: 0, line: 240 },
      children: [new TextRun({ text: v === null || v === undefined ? "" : String(fmt(v, formats[j])), bold: header || total, size: 19, color: header ? "FFFFFF" : color("texto"), font: k.fontes.texto, characterSpacing: header ? 20 : 0 })],
    })],
  });
  const rows = [
    new TableRow({ tableHeader: true, cantSplit: true, children: t.colunas.map((x, j) => cell(x.toUpperCase(), j, true, false)) }),
    ...t.linhas.map((l, i) => new TableRow({ cantSplit: true, children: l.map((v, j) => cell(v, j, false, i % 2 === 1)) })),
  ];
  const totals = tableTotals(t);
  if (totals) rows.push(new TableRow({ cantSplit: true, children: totals.map((v, j) => cell(j === 0 ? "Total" : v, j, false, false, true)) }));
  return new Table({
    width: { size: DOCX_WIDTH, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    rows,
  });
}

async function docx(c, k) {
  const color = (n) => withoutHash(k.cores[n]);
  const tracking = (size) => Math.round(parseFloat(k.fontes.rotuloEspacamento) * size * 10) || 0;
  const content = [];
  const logo = docxLogo(k, 64);
  const cover = hasCover(c);
  const date = cover ? coverDate(c) : c.data;
  const A4 = { width: 11906, height: 16838 };
  const noBorder = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  let coverTable = null;
  if (cover) {
    const white = { type: ShadingType.CLEAR, fill: "FFFFFF" };
    const green = { type: ShadingType.CLEAR, fill: color("verde") };
    const coverTitle = [
      new Paragraph({ spacing: { before: 6000, after: 220 }, indent: { left: 900, right: 900 }, children: [new TextRun({ text: c.titulo, italics: k.fontes.tituloEstilo === "italic", size: 80, color: "FFFFFF", font: k.fontes.titulo })] }),
    ];
    if (c.subtitulo) coverTitle.push(new Paragraph({ spacing: { after: 160 }, indent: { left: 900, right: 900 }, children: [new TextRun({ text: c.subtitulo.toUpperCase(), size: 20, color: color("laranja"), characterSpacing: tracking(20), font: k.fontes.texto })] }));
    if (c.autor) coverTitle.push(new Paragraph({ spacing: { after: 0 }, indent: { left: 900, right: 900 }, children: [new TextRun({ text: c.autor, size: 18, color: "FFFFFF", font: k.fontes.texto })] }));
    const topRow = new TableRow({
      height: { value: 1600, rule: HeightRule.EXACT },
      cantSplit: true,
      children: [
        new TableCell({ width: { size: 900, type: WidthType.DXA }, shading: green, borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder }, margins: { top: 0, bottom: 0, left: 0, right: 0 }, children: [new Paragraph({ spacing: { after: 0 }, children: [] })] }),
        new TableCell({
          width: { size: 2200, type: WidthType.DXA }, shading: logo ? white : green,
          borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
          margins: { top: 180, bottom: 180, left: 180, right: 180 }, verticalAlign: VerticalAlign.CENTER,
          children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 0 }, children: logo ? [logo] : [] })],
        }),
        new TableCell({
          width: { size: 8806, type: WidthType.DXA }, shading: green,
          borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
          margins: { top: 180, bottom: 180, left: 0, right: 0 }, verticalAlign: VerticalAlign.CENTER,
          children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { after: 0 }, indent: { right: 900 }, children: date ? [new TextRun({ text: date.toUpperCase(), size: 18, color: "FFFFFF", characterSpacing: tracking(18), font: k.fontes.texto })] : [] })],
        }),
      ],
    });
    const coverBody = new TableRow({
      height: { value: A4.height - 1640, rule: HeightRule.EXACT },
      cantSplit: true,
      children: [new TableCell({
        columnSpan: 3, shading: green,
        borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
        margins: { top: 0, bottom: 0, left: 0, right: 0 }, verticalAlign: VerticalAlign.TOP,
        children: coverTitle,
      })],
    });
    coverTable = new Table({
      width: { size: A4.width, type: WidthType.DXA },
      columnWidths: [900, 2200, 8806], layout: TableLayoutType.FIXED,
      borders: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder, insideHorizontal: noBorder, insideVertical: noBorder },
      rows: [topRow, coverBody],
    });
  } else {
    if (logo) content.push(new Paragraph({ spacing: { after: 280 }, children: [logo] }));
    content.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: c.titulo, italics: k.fontes.tituloEstilo === "italic", size: 56, color: color("verde"), font: k.fontes.titulo })] }));
    if (c.subtitulo) content.push(new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: c.subtitulo.toUpperCase(), size: 18, color: color("marrom"), characterSpacing: tracking(18), font: k.fontes.texto })] }));
    if (c.data) content.push(new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: c.data, size: 16, color: color("textoSecundario"), font: k.fontes.texto })] }));
    content.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: color("laranja"), space: 8 } }, children: [] }));
  }
  if (hasToc(c) && c.secoes.some((s) => s.titulo)) {
    content.push(new Paragraph({ spacing: { before: 240, after: 180 }, children: [new TextRun({ text: "Sumário", italics: true, size: 36, color: color("marromEscuro"), font: k.fontes.titulo })] }));
    content.push(new TableOfContents("", { hyperlink: true, headingStyleRange: "1-1" }));
    content.push(new Paragraph({ children: [new PageBreak()] }));
  }
  c.secoes.forEach((s, i) => {
    const pageBreak = i > 0 && s.quebraPagina;
    if (s.titulo) {
      content.push(new Paragraph({
        heading: HeadingLevel.HEADING_1, pageBreakBefore: pageBreak, keepNext: true, spacing: { before: 380, after: 180, line: 260 },
        children: [
          new TextRun({ text: `${String(i + 1).padStart(2, "0")}  `, bold: true, size: 18, color: color("laranja"), characterSpacing: tracking(18), font: k.fontes.texto }),
          new TextRun({ text: s.titulo, italics: k.fontes.tituloEstilo === "italic", size: 36, color: color("marromEscuro"), font: k.fontes.titulo }),
        ],
      }));
    } else if (pageBreak) {
      content.push(new Paragraph({ children: [new PageBreak()] }));
    }
    for (const t of s.paragrafos ?? []) content.push(new Paragraph({ spacing: { after: 160, line: 276 }, children: [new TextRun({ text: t, size: 22, font: k.fontes.texto, color: color("texto") })] }));
    for (const t of s.itens ?? []) content.push(new Paragraph({ bullet: { level: 0 }, spacing: { after: 60, line: 276 }, children: [new TextRun({ text: t, size: 22, font: k.fontes.texto, color: color("texto") })] }));
    if (s.tabela) {
      if (s.tabela.legenda) content.push(new Paragraph({ keepNext: true, spacing: { after: 80 }, children: [new TextRun({ text: s.tabela.legenda, italics: true, size: 18, color: color("textoSecundario"), font: k.fontes.texto })] }));
      content.push(docxTable(s.tabela, k, color), new Paragraph({ spacing: { after: 120 }, children: [] }));
    }
    if (s.grafico) {
      if (s.grafico.titulo || s.grafico.legenda) content.push(new Paragraph({ keepNext: true, spacing: { after: 80 }, children: [new TextRun({ text: s.grafico.titulo ?? s.grafico.legenda, bold: true, size: 20, color: color("marrom"), font: k.fontes.texto })] }));
      const t = { colunas: ["Item", "Valor"], linhas: s.grafico.rotulos.map((r, j) => [r, s.grafico.valores[j]]) };
      content.push(docxTable(t, k, color), new Paragraph({ spacing: { after: 120 }, children: [] }));
    }
  });
  const footerBorder = { style: BorderStyle.SINGLE, size: 4, color: color("borda"), space: 6 };
  const headerLogo = docxLogo(k, 24);
  const pageHeader = new Header({
    children: [new Paragraph({
      border: { bottom: footerBorder }, spacing: { after: 0 },
      tabStops: [{ type: "right", position: DOCX_WIDTH }],
      children: [
        ...(headerLogo ? [headerLogo] : []),
        new TextRun({ text: "\t" }),
        new TextRun({ text: (c.rodape ?? c.titulo).toUpperCase(), size: 14, color: color("textoSecundario"), characterSpacing: tracking(14), font: k.fontes.texto }),
      ],
    })],
  });
  const footer = new Footer({
    children: [new Paragraph({
      tabStops: [{ type: "right", position: DOCX_WIDTH }], spacing: { before: 80, after: 0 },
      children: [
        new TextRun({ text: (c.rodape ?? c.titulo).toUpperCase(), size: 14, color: color("textoSecundario"), characterSpacing: tracking(14), font: k.fontes.texto }),
        new TextRun({ text: "\tPágina ", size: 16, color: color("textoSecundario"), font: k.fontes.texto }),
        new TextRun({ children: [PageNumber.CURRENT], size: 16, color: color("textoSecundario"), font: k.fontes.texto }),
        new TextRun({ text: " de ", size: 16, color: color("textoSecundario"), font: k.fontes.texto }),
        new TextRun({ children: [PageNumber.TOTAL_PAGES_IN_SECTION], size: 16, color: color("textoSecundario"), font: k.fontes.texto }),
      ],
    })],
  });
  const sections = [];
  if (coverTable) sections.push({ properties: { type: SectionType.NEXT_PAGE, page: { size: A4, margin: { top: 0, right: 0, bottom: 0, left: 0 } } }, children: [coverTable] });
  sections.push({
    properties: { type: SectionType.NEXT_PAGE, page: { size: A4, margin: { top: 1247, right: 1247, bottom: 1247, left: 1247 }, pageNumbers: { start: 1 } } },
    headers: { default: pageHeader }, footers: { default: footer }, children: content,
  });
  return Packer.toBuffer(new Document({
    title: c.titulo, subject: c.subtitulo, creator: c.autor ?? lerCliente().nome, lastModifiedBy: c.autor ?? lerCliente().nome, description: c.subtitulo,
    features: { updateFields: true },
    styles: {
      default: {
        document: { run: { font: k.fontes.texto, size: 22, color: color("texto") }, paragraph: { spacing: { line: 276, after: 160 } } },
        heading1: { run: { font: k.fontes.titulo, size: 36, italics: k.fontes.tituloEstilo === "italic", color: color("marromEscuro") }, paragraph: { spacing: { before: 380, after: 180 }, keepNext: true, outlineLevel: 0 } },
      },
      paragraphStyles: [{ id: "TOC1", name: "TOC 1", basedOn: "Normal", next: "Normal", run: { font: k.fontes.texto, size: 20, color: color("texto") }, paragraph: { spacing: { after: 80 } } }],
    },
    sections: sections,
  }));
}

const EXCEL_FORMATS = { moeda: '"R$" #,##0.00', porcentagem: "0.0%", data: "dd/mm/yyyy", texto: "@" };

// "#,##0.##" leaves a stray point on whole numbers ("80.", and "0." on the chart axis): an all-integer
// column comes out without decimals, one with decimals comes out with two.
const numberFormat = (values) => (values.filter(isNumber).every((v) => Number.isInteger(Number(v))) ? "#,##0" : "#,##0.00");
const excelFormat = (f, values) => (f === "numero" ? numberFormat(values) : EXCEL_FORMATS[f] ?? "@");

function excelValue(v, format) {
  if (format === "data" && typeof v === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }
  if (format === "texto" && isNumber(v)) return String(v);
  return v;
}

function chartAsTable(g) {
  return { colunas: ["Item", "Valor"], linhas: g.rotulos.map((r, j) => [r, g.valores[j]]) };
}

function xlsxWidths(tables, columns) {
  return Array.from({ length: columns }, (_, j) => {
    let longest = 10, numericColumn = false;
    for (const t of tables) {
      if (j >= t.colunas.length) continue;
      const formats = tableFormats(t);
      numericColumn = numericColumn || isNumericFormat(formats[j]);
      longest = Math.max(longest, String(t.colunas[j]).length + 2);
      for (const l of t.linhas) longest = Math.max(longest, String(fmt(l[j], formats[j])).length + 2);
    }
    return Math.min(Math.max(longest, numericColumn ? 14 : 10), 55);
  });
}

async function xlsx(c, k) {
  const wb = new ExcelJS.Workbook();
  wb.creator = c.autor ?? lerCliente().nome;
  wb.created = new Date();
  const usedNames = new Set();
  const charts = [];
  const sheetName = (s, i) => {
    const base = (s.titulo ?? `Seção ${i + 1}`).replace(/[\\/?*[\]:']/g, " ").trim().slice(0, 28) || `Seção ${i + 1}`;
    let name = base, n = 2;
    while (usedNames.has(name.toLowerCase())) name = `${base.slice(0, 26)} ${n++}`;
    usedNames.add(name.toLowerCase());
    return name;
  };
  const base = { name: k.fontes.texto, size: 10, color: { argb: "FF" + withoutHash(k.cores.texto) } };
  if (!c.secoes.length) c = { ...c, secoes: [{}] };
  c.secoes.forEach((s, i) => {
    const name = sheetName(s, i);
    const ws = wb.addWorksheet(name);
    ws.properties.tabColor = { argb: "FF" + withoutHash(k.cores.verde) };
    const mainTable = s.tabela ?? (s.grafico ? chartAsTable(s.grafico) : null);
    const chartTable = s.tabela && s.grafico ? chartAsTable(s.grafico) : null;
    const tables = [mainTable, chartTable].filter(Boolean);
    const columns = Math.max(...tables.map((t) => t.colunas.length), 1);
    const widths = xlsxWidths(tables, columns);
    widths.forEach((w, j) => { ws.getColumn(j + 1).width = w; });
    const title = ws.addRow([c.titulo]);
    title.height = 32;
    title.font = { name: k.fontes.titulo, italic: true, size: 18, color: { argb: "FF" + withoutHash(k.cores.verde) } };
    title.alignment = { vertical: "middle" };
    if (columns > 1) ws.mergeCells(1, 1, 1, columns);
    const subtitle = [c.subtitulo, c.data].filter(Boolean).join(" · ");
    if (subtitle) {
      const row = ws.addRow([subtitle]);
      row.font = { ...base, color: { argb: "FF" + withoutHash(k.cores.marrom) } };
      if (columns > 1) ws.mergeCells(2, 1, 2, columns);
    }
    ws.addRow([]).height = 6;
    if (s.titulo) {
      const row = ws.addRow([s.titulo.toUpperCase()]);
      row.font = { ...base, bold: true, size: 11, color: { argb: "FF" + withoutHash(k.cores.marrom) } };
      row.getCell(1).border = { bottom: { style: "medium", color: { argb: "FF" + withoutHash(k.cores.laranja) } } };
      if (columns > 1) ws.mergeCells(row.number, 1, row.number, columns);
    }
    const textWidth = Math.max(columns * 12, 24);
    for (const p of s.paragrafos ?? []) {
      const row = ws.addRow([p]);
      row.font = base;
      row.alignment = { wrapText: true, vertical: "top" };
      row.height = Math.min(120, 15 * Math.max(1, Math.ceil(p.length / textWidth)) + 6);
      if (columns > 1) ws.mergeCells(row.number, 1, row.number, columns);
    }
    for (const p of s.itens ?? []) {
      const row = ws.addRow([`• ${p}`]);
      row.font = base;
      row.alignment = { wrapText: true, vertical: "top", indent: 1 };
      row.height = Math.min(120, 15 * Math.max(1, Math.ceil(p.length / textWidth)) + 6);
      if (columns > 1) ws.mergeCells(row.number, 1, row.number, columns);
    }
    let headerRow = 0, lastRow = 0, chartRow = 0, chartEnd = 0, auxStart = 0, auxEnd = 0, mainEnd = 0;
    tables.forEach((t, bi) => {
      const tableStart = ws.rowCount + 1;
      if (bi > 0) auxStart = tableStart;
      ws.addRow([]).height = 6;
      if (bi > 0 && (s.grafico?.titulo || s.grafico?.legenda)) {
        const caption = ws.addRow([s.grafico.titulo ?? s.grafico.legenda]);
        caption.font = { ...base, italic: true, size: 9, color: { argb: "FF" + withoutHash(k.cores.textoSecundario) } };
        if (columns > 1) ws.mergeCells(caption.number, 1, caption.number, columns);
      }
      if (t.legenda) {
        const caption = ws.addRow([t.legenda]);
        caption.font = { ...base, italic: true, size: 9, color: { argb: "FF" + withoutHash(k.cores.textoSecundario) } };
        if (columns > 1) ws.mergeCells(caption.number, 1, caption.number, columns);
      }
      const formats = tableFormats(t);
      const numFmts = formats.map((f, j) => excelFormat(f, t.linhas.map((l) => l[j])));
      const header = ws.addRow(t.colunas);
      const headerLines = Math.max(1, ...t.colunas.map((x, j) => Math.ceil(String(x).length / Math.max(6, widths[j] - 2))));
      header.height = Math.max(24, 12 * headerLines + 8);
      header.eachCell((cell) => {
        cell.font = { name: k.fontes.texto, bold: true, size: 10, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + withoutHash(k.cores.verde) } };
        cell.alignment = { vertical: "middle", wrapText: true };
        cell.border = { bottom: { style: "thin", color: { argb: "FF" + withoutHash(k.cores.verde) } } };
      });
      if (bi === 0) headerRow = header.number;
      if (s.grafico && bi === (s.tabela ? 1 : 0)) chartRow = header.number;
      t.linhas.forEach((l, n) => {
        const r = ws.addRow(l.map((v, j) => excelValue(v, formats[j])));
        const cellLines = Math.max(1, ...l.map((v, j) => Math.ceil(String(fmt(v, formats[j])).length / Math.max(8, widths[j] - 2))));
        r.height = Math.max(19, 14 * cellLines + 5);
        r.eachCell((cell, j) => {
          const f = formats[j - 1];
          cell.font = { ...base, rightToLeft: false };
          cell.alignment = { vertical: "middle", wrapText: true, horizontal: isNumericFormat(f) ? "right" : "left" };
          cell.numFmt = numFmts[j - 1];
          cell.border = { bottom: { style: "hair", color: { argb: "FF" + withoutHash(k.cores.borda) } } };
          if (n % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + withoutHash(k.cores.fundo) } };
        });
      });
      const dataEnd = header.number + t.linhas.length;
      if (bi === 0) lastRow = dataEnd;
      if (s.grafico && bi === (s.tabela ? 1 : 0)) chartEnd = dataEnd;
      const totals = tableTotals(t);
      if (totals) {
        const firstRow = header.number + 1;
        const values = totals.map((v, j) => {
          if (j === 0) return "Total";
          // Truly empty: "" becomes a shared string, and some viewers read its index as a number.
          if (v === null) return null;
          const letter = ws.getColumn(j + 1).letter;
          return { formula: `SUM(${letter}${firstRow}:${letter}${dataEnd})`, result: v };
        });
        const r = ws.addRow(values);
        r.height = 20;
        r.eachCell({ includeEmpty: true }, (cell, j) => {
          cell.font = { ...base, bold: true };
          cell.alignment = { vertical: "middle", horizontal: totals[j - 1] === null ? "left" : "right" };
          cell.numFmt = numFmts[j - 1];
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + withoutHash(k.cores.fundo) } };
          cell.border = { top: { style: "thin", color: { argb: "FF" + withoutHash(k.cores.verde) } }, bottom: { style: "thin", color: { argb: "FF" + withoutHash(k.cores.verde) } } };
        });
      }
      if (bi === 0) {
        for (const val of t.validacoes ?? []) {
          const col = val.coluna + 1;
          const start = header.number + 1;
          const end = Math.max(start, dataEnd);
          ws.dataValidations.add(`${ws.getCell(start, col).address}:${ws.getCell(end, col).address}`, {
            type: "list", allowBlank: true, formulae: [`"${val.valores.join(",")}"`],
            showErrorMessage: true, errorStyle: "stop", errorTitle: "Valor inválido", error: "Escolha uma opção da lista.",
            showInputMessage: true, promptTitle: t.colunas[val.coluna], prompt: val.valores.join(", "),
          });
        }
      }
      if (bi > 0) auxEnd = ws.rowCount;
      if (bi === 0) mainEnd = ws.rowCount;
    });
    if (s.tabela && s.grafico && auxStart && auxEnd >= auxStart) {
      for (let r = auxStart; r <= auxEnd; r++) ws.getRow(r).hidden = true;
    }
    if (mainTable) {
      if (lastRow > headerRow) ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: lastRow, column: columns } };
      ws.views = [{ state: "frozen", xSplit: columns >= 4 ? 1 : 0, ySplit: headerRow, showGridLines: false }];
    } else {
      ws.views = [{ state: "frozen", ySplit: 1, showGridLines: false }];
      ws.getColumn(1).width = 60;
    }
    ws.pageSetup = {
      paperSize: 9, orientation: columns > 6 ? "landscape" : "portrait",
      fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
      horizontalCentered: true,
      ...(headerRow ? { printTitlesRow: `${headerRow}:${headerRow}` } : {}),
    };
    ws.headerFooter = { oddHeader: `&L${c.titulo}&R${c.autor ?? ""}`, oddFooter: `&L${c.rodape ?? ""}&RPágina &P de &N` };
    if (s.grafico) charts.push({ indice: i + 1, aba: name, tipo: s.grafico.tipo, titulo: s.grafico.titulo ?? s.grafico.legenda, rotulos: s.grafico.rotulos, valores: s.grafico.valores, cabecalho: chartRow, primeira: chartRow + 1, ultima: chartEnd, ancora: s.tabela ? mainEnd : chartEnd });
  });
  let buffer = Buffer.from(await wb.xlsx.writeBuffer());
  if (charts.length) buffer = addXlsxCharts(buffer, charts, k);
  return buffer;
}

const sheetRef = (name) => `'${String(name).replace(/'/g, "''")}'`;

function chartXml(g, k) {
  const font = k.fontes.texto;
  const seriesColor = withoutHash(k.cores.verdeMedio);
  const textColor = withoutHash(k.cores.texto);
  const secondaryColor = withoutHash(k.cores.textoSecundario);
  const titleColor = withoutHash(k.cores.marrom);
  const borderColor = withoutHash(k.cores.borda);
  const ref = sheetRef(g.aba);
  const cat = `${ref}!$A$${g.primeira}:$A$${g.ultima}`;
  const val = `${ref}!$B$${g.primeira}:$B$${g.ultima}`;
  const format = numberFormat(g.valores);
  // Copy of labels and values inside the chart itself: a viewer that does not recalculate the spreadsheet (and the
  // helper rows are hidden) drew the bars without each one's name.
  const points = (list) => `<c:ptCount val="${list.length}"/>${list.map((v, j) => `<c:pt idx="${j}"><c:v>${esc(String(v))}</c:v></c:pt>`).join("")}`;
  const categories = `<c:cat><c:strRef><c:f>${cat}</c:f><c:strCache>${points(g.rotulos)}</c:strCache></c:strRef></c:cat>`;
  const values = `<c:val><c:numRef><c:f>${val}</c:f><c:numCache><c:formatCode>${format}</c:formatCode>${points(g.valores)}</c:numCache></c:numRef></c:val>`;
  // Horizontal bars: Excel puts the first category at the bottom. maxMin takes it to the top, in table order,
  // and crosses max puts the value axis back at the bottom.
  const isBar = g.tipo !== "linha";
  const title = g.titulo
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="1"><a:solidFill><a:srgbClr val="${titleColor}"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:pPr><a:r><a:rPr lang="pt-BR" sz="1400" b="1"/><a:t>${esc(g.titulo)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : "";
  const axisLabels = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="${secondaryColor}"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr>`;
  const dataLabels = `<c:dLbls><c:numFmt formatCode="${format}" sourceLinked="0"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="${textColor}"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr><c:dLblPos val="${g.tipo === "linha" ? "t" : "outEnd"}"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
  const seriesStart = `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>${ref}!$B$${g.cabecalho}</c:f></c:strRef></c:tx><c:spPr>${g.tipo === "linha" ? `<a:ln w="28575"><a:solidFill><a:srgbClr val="${seriesColor}"/></a:solidFill></a:ln>` : `<a:solidFill><a:srgbClr val="${seriesColor}"/></a:solidFill><a:ln><a:noFill/></a:ln>`}</c:spPr>`;
  const series = g.tipo === "linha"
    ? `${seriesStart}<c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>${dataLabels}${categories}${values}<c:smooth val="0"/></c:ser>`
    : `${seriesStart}<c:invertIfNegative val="0"/>${dataLabels}${categories}${values}</c:ser>`;
  const type = g.tipo === "linha"
    ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="10"/><c:axId val="100"/></c:lineChart>`
    : `<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/><c:axId val="10"/><c:axId val="100"/></c:barChart>`;
  const axes = `<c:catAx><c:axId val="10"/><c:scaling><c:orientation val="${isBar ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${axisLabels}<c:crossAx val="100"/><c:crosses val="${isBar ? "max" : "autoZero"}"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorGridlines/><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${axisLabels}<c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${type}${axes}</c:plotArea><c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`;
}

function drawingXml(id, row) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="5486400" cy="2743200"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id + 1}" name="Gráfico ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
}

function addXlsxCharts(buffer, charts, k) {
  const z = unzipSync(new Uint8Array(buffer));
  let contentTypes = strFromU8(z["[Content_Types].xml"]);
  charts.forEach((g, n) => {
    const id = n + 1;
    z[`xl/charts/chart${id}.xml`] = strToU8(chartXml(g, k));
    z[`xl/drawings/drawing${id}.xml`] = strToU8(drawingXml(id, g.ancora ?? g.ultima));
    z[`xl/drawings/_rels/drawing${id}.xml.rels`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${id}.xml"/></Relationships>`);
    const relsPath = `xl/worksheets/_rels/sheet${g.indice}.xml.rels`;
    let rels = z[relsPath] ? strFromU8(z[relsPath]) : `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    let rid = 1;
    while (rels.includes(`Id="rId${rid}"`)) rid++;
    rels = rels.replace("</Relationships>", `<Relationship Id="rId${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${id}.xml"/></Relationships>`);
    z[relsPath] = strToU8(rels);
    const sheetPath = `xl/worksheets/sheet${g.indice}.xml`;
    let sheetXml = strFromU8(z[sheetPath]);
    if (!sheetXml.includes("<drawing ")) {
      const pos = sheetXml.includes("<extLst") ? sheetXml.indexOf("<extLst") : sheetXml.lastIndexOf("</worksheet>");
      sheetXml = `${sheetXml.slice(0, pos)}<drawing r:id="rId${rid}"/>${sheetXml.slice(pos)}`;
      z[sheetPath] = strToU8(sheetXml);
    }
    if (!contentTypes.includes(`/xl/charts/chart${id}.xml`)) {
      contentTypes = contentTypes.replace("</Types>", `<Override PartName="/xl/charts/chart${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/xl/drawings/drawing${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`);
    }
  });
  z["[Content_Types].xml"] = strToU8(contentTypes);
  return Buffer.from(zipSync(z, { level: 6 }));
}

function slideWidths(t) {
  const formats = tableFormats(t);
  const weights = t.colunas.map((col, j) => {
    const longest = Math.max(String(col).length, ...t.linhas.map((l) => String(fmt(l[j], formats[j])).length), 4);
    return Math.max(isNumericFormat(formats[j]) ? 6 : 8, Math.min(40, longest));
  });
  const sum = weights.reduce((a, b) => a + b, 0);
  const total = 11.93;
  return weights.map((p) => (p / sum) * total);
}

function textPlan(s) {
  const lines = [
    ...(s.paragrafos ?? []).map((t) => ({ texto: t, item: false })),
    ...(s.itens ?? []).map((t) => ({ texto: t, item: true })),
  ];
  const estimate = (l) => Math.max(1, Math.ceil(l.texto.length / 92)) + (l.item ? 0 : 0.5);
  const blocos = [];
  let current = [], usado = 0;
  for (const l of lines) {
    const n = estimate(l);
    if (current.length && usado + n > 13) { blocos.push(current); current = []; usado = 0; }
    current.push(l);
    usado += n;
  }
  if (current.length) blocos.push(current);
  return { blocos, usado };
}

function tablePages(t, height = 5.0) {
  const widths = slideWidths(t);
  const formats = tableFormats(t);
  const charsPerLine = (j) => Math.max(6, Math.floor((widths[j] * 72) / (9.5 * 0.55)));
  const linesOf = (l) => Math.max(1, ...l.map((v, j) => Math.ceil(String(fmt(v, formats[j])).length / charsPerLine(j))));
  const pages = [];
  let current = [], usedHeight = 0.35;
  for (const l of t.linhas) {
    const cost = 0.10 + 0.20 * linesOf(l);
    if (current.length && usedHeight + cost > height) { pages.push(current); current = []; usedHeight = 0.35; }
    current.push(l);
    usedHeight += cost;
  }
  if (current.length || !pages.length) pages.push(current);
  return pages;
}

const tableHeight = (t) => (t.legenda ? 4.8 : 5.0) - (t.total ? 0.4 : 0);

function countSlides(s) {
  const textSlides = textPlan(s).blocos.length;
  const tableSlides = s.tabela ? tablePages(s.tabela, tableHeight(s.tabela)).length : 0;
  const chartSlides = s.grafico ? 1 : 0;
  return textSlides + tableSlides + chartSlides || 1;
}

async function pptx(c, k) {
  const color = (n) => withoutHash(k.cores[n]);
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE";
  p.title = c.titulo;
  p.subject = c.subtitulo;
  p.author = c.autor ?? lerCliente().nome;
  p.theme = { headFontFace: k.fontes.titulo, bodyFontFace: k.fontes.texto };
  const MARGIN = 0.7, CONTENT_WIDTH = 13.333 - MARGIN * 2;
  const logoRatio = k.logoDim ? k.logoDim.w / k.logoDim.h : 1;
  const hasAgenda = c.secoes.filter((s) => s.titulo).length >= 3;
  const total = 1 + (hasAgenda ? 1 : 0) + c.secoes.reduce((n, s) => n + countSlides(s), 0);
  let slideNumber = 1;
  const cover = p.addSlide();
  cover.background = { color: color("verde") };
  if (k.logoArquivo && k.logoDim) {
    const h = 0.45, w = Math.min(h * logoRatio, 3.2), logoHeight = w / logoRatio;
    cover.addShape("rect", { x: MARGIN - 0.12, y: 0.55, w: w + 0.24, h: logoHeight + 0.24, fill: { color: "FFFFFF" }, line: { color: "FFFFFF" } });
    cover.addImage({ path: k.logoArquivo, x: MARGIN, y: 0.67, w, h: logoHeight });
  }
  const date = c.data ?? new Intl.DateTimeFormat(locale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date());
  if (date) cover.addText(date.toUpperCase(), { x: 9.0, y: 0.75, w: 3.63, h: 0.3, align: "right", fontFace: k.fontes.texto, fontSize: 10, color: "FFFFFF", charSpacing: 2, margin: 0 });
  cover.addText(c.titulo, { x: MARGIN, y: 3.95, w: CONTENT_WIDTH, h: 1.9, fontFace: k.fontes.titulo, italic: true, fontSize: c.titulo.length > 60 ? 36 : 44, color: "FFFFFF", valign: "bottom", margin: 0, fit: "shrink" });
  if (c.subtitulo) cover.addText(c.subtitulo.toUpperCase(), { x: MARGIN, y: 6.05, w: CONTENT_WIDTH, h: 0.4, fontFace: k.fontes.texto, fontSize: 13, color: color("laranja"), charSpacing: 3, margin: 0 });
  if (c.autor) cover.addText(c.autor, { x: MARGIN, y: 6.55, w: CONTENT_WIDTH, h: 0.25, fontFace: k.fontes.texto, fontSize: 10, color: "FFFFFF", margin: 0 });
  const newSlide = (title, kicker) => {
    const sl = p.addSlide();
    slideNumber++;
    sl.background = { color: color("superficie") };
    if (k.logoArquivo && k.logoDim) {
      const h = 0.3, w = Math.min(h * logoRatio, 1.9);
      sl.addImage({ path: k.logoArquivo, x: 13.333 - MARGIN - w, y: 0.42, w, h: w / logoRatio });
    }
    sl.addText(kicker, { x: MARGIN, y: 0.38, w: 8, h: 0.24, fontFace: k.fontes.texto, fontSize: 9, bold: true, color: color("laranja"), charSpacing: 2, margin: 0 });
    sl.addText(title, { x: MARGIN, y: 0.64, w: CONTENT_WIDTH - 1.5, h: 0.75, fontFace: k.fontes.titulo, italic: true, fontSize: title.length > 70 ? 22 : title.length > 45 ? 26 : 30, color: color("marromEscuro"), valign: "middle", margin: 0, fit: "shrink" });
    sl.addText((c.rodape ?? c.titulo).toUpperCase(), { x: MARGIN, y: 7.14, w: CONTENT_WIDTH - 1.2, h: 0.18, fontFace: k.fontes.texto, fontSize: 8, color: color("textoSecundario"), charSpacing: 1, margin: 0 });
    sl.addText(`${String(slideNumber).padStart(2, "0")} / ${String(total).padStart(2, "0")}`, { x: 13.333 - MARGIN - 0.8, y: 7.14, w: 0.8, h: 0.18, align: "right", fontFace: k.fontes.texto, fontSize: 8, color: color("textoSecundario"), margin: 0 });
    return sl;
  };
  if (hasAgenda) {
    const agenda = newSlide("Agenda", "VISÃO GERAL");
    agenda.addText(c.secoes.map((s, i) => ({ text: `${String(i + 1).padStart(2, "0")}   ${s.titulo ?? `Seção ${i + 1}`}`, options: { breakLine: true, paraSpaceAfter: 10 } })), {
      x: MARGIN, y: 1.8, w: CONTENT_WIDTH, h: 4.8, fontFace: k.fontes.texto, fontSize: 16, color: color("texto"), valign: "top", margin: 0,
    });
  }
  c.secoes.forEach((s, i) => {
    const title = s.titulo ?? `Seção ${i + 1}`;
    const kicker = `SEÇÃO ${String(i + 1).padStart(2, "0")}`;
    let pendingNotes = Boolean(s.notas);
    const addNotes = (sl) => { if (pendingNotes) { sl.addNotes(s.notas); pendingNotes = false; } };
    const { blocos } = textPlan(s);
    if (!blocos.length && !s.tabela && !s.grafico) newSlide(title, kicker);
    blocos.forEach((block, n) => {
      const sl = newSlide(n === 0 ? title : `${title} (cont.)`, kicker);
      addNotes(sl);
      const load = block.reduce((sum, l) => sum + Math.max(1, Math.ceil(l.texto.length / 92)) + (l.item ? 0 : 0.5), 0);
      const runs = block.map((l) => ({ text: l.texto, options: { bullet: l.item, breakLine: true, paraSpaceAfter: l.item ? 6 : 10 } }));
      sl.addText(runs, { x: MARGIN, y: 1.7, w: CONTENT_WIDTH, h: 5.0, valign: "top", fontFace: k.fontes.texto, fontSize: load > 11 ? 15 : 16, color: color("texto"), margin: 0 });
    });
    if (s.tabela) {
      const formats = tableFormats(s.tabela);
      const head = s.tabela.colunas.map((x) => ({ text: x.toUpperCase(), options: { bold: true, color: "FFFFFF", fill: { color: color("verde") }, fontFace: k.fontes.texto, fontSize: 9, margin: 0.04 } }));
      const totals = tableTotals(s.tabela);
      const pages = tablePages(s.tabela, tableHeight(s.tabela));
      let offset = 0;
      pages.forEach((pageRows, page) => {
        const sl = newSlide(page === 0 ? title : `${title} (cont.)`, kicker);
        if (page === 0) addNotes(sl);
        if (page === 0 && s.tabela.legenda) sl.addText(s.tabela.legenda, { x: MARGIN, y: 1.48, w: CONTENT_WIDTH, h: 0.22, fontFace: k.fontes.texto, fontSize: 10, italic: true, color: color("textoSecundario"), margin: 0 });
        const body = pageRows.map((l, n) => l.map((v, j) => ({
          text: String(fmt(v, formats[j])),
          options: { align: isNumericFormat(formats[j]) ? "right" : "left", fontFace: k.fontes.texto, fontSize: 9.5, color: color("texto"), fill: { color: (n + offset) % 2 === 1 ? color("fundo") : "FFFFFF" }, margin: 0.04 },
        })));
        if (page === pages.length - 1 && totals) body.push(totals.map((v, j) => ({
          text: j === 0 ? "Total" : v === null ? "" : String(fmt(v, formats[j])),
          options: { bold: true, align: j === 0 ? "left" : isNumericFormat(formats[j]) ? "right" : "left", fontFace: k.fontes.texto, fontSize: 9.5, color: color("texto"), fill: { color: color("fundo") }, margin: 0.04 },
        })));
        sl.addTable([head, ...body], {
          x: MARGIN, y: page === 0 && s.tabela.legenda ? 1.8 : 1.68, w: CONTENT_WIDTH,
          colW: slideWidths(s.tabela), fontSize: 9.5, fontFace: k.fontes.texto, valign: "middle",
          border: { type: "solid", pt: 0.5, color: color("borda") }, autoPage: false,
        });
        offset += pageRows.length;
      });
    }
    if (s.grafico) {
      const sl = newSlide(title, kicker);
      addNotes(sl);
      if (s.grafico.legenda) sl.addText(s.grafico.legenda, { x: MARGIN, y: 1.45, w: CONTENT_WIDTH, h: 0.22, fontFace: k.fontes.texto, fontSize: 10, italic: true, color: color("textoSecundario"), margin: 0 });
      const isLine = s.grafico.tipo === "linha";
      const common = {
        x: MARGIN, y: s.grafico.legenda ? 1.78 : 1.7, w: CONTENT_WIDTH, h: 5.0,
        showTitle: Boolean(s.grafico.titulo), title: s.grafico.titulo, titleFontFace: k.fontes.texto, titleFontSize: 14, titleColor: color("marromEscuro"), titleAlign: "left",
        showLegend: false, showValue: true, dataLabelFontSize: 9, dataLabelColor: color("texto"),
        dataLabelFontFace: k.fontes.texto, dataLabelFormatCode: numberFormat(s.grafico.valores),
        chartColors: [color("verdeMedio")],
        catAxisLabelFontFace: k.fontes.texto, catAxisLabelFontSize: 10, catAxisLabelColor: color("texto"),
        valAxisLabelFontFace: k.fontes.texto, valAxisLabelFontSize: 10, valAxisLabelColor: color("textoSecundario"), valAxisLabelFormatCode: "#,##0",
        valGridLine: { color: color("borda"), style: "solid", size: 0.5 },
        catGridLine: { style: "none" },
      };
      const options = isLine
        ? { ...common, lineSize: 2.5, lineDataSymbol: "circle", lineDataSymbolSize: 7, dataLabelPosition: "t" }
        : { ...common, barDir: "bar", barGapWidthPct: 55, dataLabelPosition: "outEnd" };
      sl.addChart(isLine ? p.charts.LINE : p.charts.BAR, [{ name: s.grafico.titulo ?? "Valor", labels: s.grafico.rotulos, values: s.grafico.valores }], options);
    }
  });
  return Buffer.from(await p.write({ outputType: "nodebuffer" }));
}


const slug = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "arquivo";
const today = () => diaLocal();

// Numbers and dates come out in the language of the person the file is for.
export async function generateFile(args) {
  return noIdiomaDe(args?.pessoa, () => generate(args));
}

async function generate({ raiz, pessoa, formato, conteudo, nome }) {
  if (typeof pessoa !== "string" || !/^[a-z][a-z0-9-]*$/.test(pessoa)) throw new Error("pessoa inválida");
  if (!FORMATS.includes(formato)) throw new Error(`formato inválido: use ${FORMATS.join(", ")}`);
  if (nome !== undefined && (typeof nome !== "string" || nome.length > 120)) throw new Error("nome: precisa ser texto de até 120 caracteres");
  const c = validateContent(conteudo);
  const maxColumns = formato === "pptx" ? 5 : ["pdf", "docx", "html"].includes(formato) ? 6 : LIMITS.colunas;
  c.secoes.forEach((s, i) => {
    if (s.tabela && s.tabela.colunas.length > maxColumns) throw new Error(`secoes[${i}].tabela: ${formato} aceita no máximo ${maxColumns} colunas`);
  });
  const k = readTokens(raiz, pessoa);
  let data;
  if (c.modelo === "apresentacao" && (formato === "pdf" || formato === "html")) {
    resolveImages(c, raiz, pessoa);
    const html = presentationHtml(c, k);
    data = formato === "pdf" ? await pdf(html) : Buffer.from(html, "utf8");
  } else {
    // A4 report and the other formats: the presentation pieces become items and paragraphs.
    const r = asReport(c);
    if (formato === "html") data = Buffer.from(templateHtml(r, k), "utf8");
    else if (formato === "pdf") data = await pdf(templateHtml(r, k));
    else if (formato === "csv") data = csv(r);
    else if (formato === "docx") data = await docx(r, k);
    else if (formato === "xlsx") data = await xlsx(r, k);
    else data = await pptx(r, k);
  }
  if (data.length > MAX_BYTES) throw new Error("o arquivo passa de 50 MB");
  const folder = join(raiz, "privado", pessoa, "arquivos");
  mkdirSync(folder, { recursive: true });
  const base = `${today()}-${slug(nome?.trim() || c.titulo)}`;
  for (let n = 1; ; n++) {
    const fileName = `${base}${n > 1 ? `-${n}` : ""}.${formato}`;
    try {
      writeFileSync(join(folder, fileName), data, { flag: "wx" });
      return { caminho: join(folder, fileName), relativo: `arquivos/${fileName}`, bytes: data.length, formato };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
}

// Used by the presentation template (presentation.mjs).
export { esc, fmt, tableFormats, tableTotals, isNumericFormat, isNumber, chartSvg };
