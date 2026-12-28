// The person's design: take colors and fonts from a sample PPTX, show the summary and keep in
// privado/<person>/design/ (tokens.json in the same format as Resources/design/tokens.json, plus the logo).
// Nothing here reads or writes outside the requester's private area: the person comes from the MCP server, never from the request.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, posix } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { FALLBACK_COLORS, FONT_FAMILY, HEX, DEFAULT_TOKENS, imageSize, readTokens, designFolder } from "./files.mjs";
import { privatePath } from "./documents.mjs";
import { gravarAtomico } from "../common/util.mjs";

const MAX_SAMPLE_BYTES = 20 * 1024 * 1024;
const MAX_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_ENTRIES = 3000;
const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;
const MAX_PART_BYTES = 12 * 1024 * 1024;
const MAX_SAVED_SAMPLES = 10;
const PREVIEW_LIFETIME_MS = 60 * 60 * 1000;
const SLOTS = Object.keys(FALLBACK_COLORS);
const LOGO_EXTENSIONS = { png: "png", jpg: "jpg", jpeg: "jpg", webp: "webp" };

const hex = (c) => c.toUpperCase();
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (v) => `#${v.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
const luminance = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// ---------------------------------------------------------------------------
// PPTX: open without falling into a zip bomb and read the theme
// ---------------------------------------------------------------------------

// Two passes: the first only sums what the zip declares (without decompressing anything); the second decompresses only what matters.
function openPptx(buf, wanted) {
  const data = new Uint8Array(buf);
  if (data[0] !== 0x50 || data[1] !== 0x4b) throw new Error("esse arquivo não é um PPTX (zip)");
  let entries = 0, total = 0, suspicious = null;
  try {
    unzipSync(data, { filter: (f) => {
      entries++; total += f.originalSize;
      if (f.originalSize > 1024 * 1024 && f.originalSize / Math.max(1, f.size) > 200) suspicious = f.name;
      return false;
    } });
  } catch { throw new Error("arquivo corrompido ou não é um PPTX"); }
  if (entries > MAX_ENTRIES || total > MAX_UNCOMPRESSED_BYTES || suspicious) throw new Error("o PPTX é grande ou comprimido demais para abrir com segurança");
  try {
    return unzipSync(data, { filter: (f) => wanted(f.name) && f.originalSize <= MAX_PART_BYTES });
  } catch { throw new Error("arquivo corrompido ou não é um PPTX"); }
}

const readPart = (z, name) => (z[name] ? strFromU8(z[name]) : "");
const resolveTarget = (from, target) => posix.normalize(posix.join(posix.dirname(from), target));
function relationships(z, part) {
  const xml = readPart(z, `${posix.dirname(part)}/_rels/${posix.basename(part)}.rels`);
  const map = {};
  for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1], target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && target && !/TargetMode="External"/.test(m[0])) map[id] = resolveTarget(part, target);
  }
  return map;
}

const COLOR_NAMES = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"];
function themeColors(xml) {
  const block = /<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/.exec(xml)?.[0] ?? "";
  const r = {};
  for (const n of COLOR_NAMES) {
    const m = new RegExp(`<a:${n}>\\s*<a:(?:srgbClr val|sysClr val="[^"]*" lastClr)="([0-9A-Fa-f]{6})"`).exec(block);
    if (m) r[n] = hex(`#${m[1]}`);
  }
  return r;
}
const themeFont = (xml, side) => /<a:latin typeface="([^"]*)"/.exec(new RegExp(`<a:${side}Font>[\\s\\S]*?</a:${side}Font>`).exec(xml)?.[0] ?? "")?.[1] ?? null;

// "Obvious" logo: a single small image (png/jpg) on the master or layouts, and not a background. More than one, or none, is not guessed.
function themeLogo(z, slideSize) {
  const parts = Object.keys(z).filter((n) => /^ppt\/slide(Master|Layout)s\/slide(Master|Layout)\d+\.xml$/.test(n));
  const targets = new Set();
  let tooBig = false;
  for (const part of parts) {
    const rels = relationships(z, part);
    for (const m of readPart(z, part).matchAll(/<p:pic\b[\s\S]*?<\/p:pic>/g)) {
      const id = /r:embed="([^"]+)"/.exec(m[0])?.[1], target = id && rels[id];
      if (!target || !/\.(png|jpe?g)$/i.test(target) || !z[target]) continue;
      const ext = /<a:ext cx="(\d+)" cy="(\d+)"/.exec(m[0]);
      const areaShare = ext && slideSize ? (Number(ext[1]) * Number(ext[2])) / (slideSize.cx * slideSize.cy) : 1;
      if (areaShare > 0.15) { tooBig = true; continue; }
      targets.add(target);
    }
  }
  if (targets.size !== 1 || z[[...targets][0]].length > MAX_LOGO_BYTES) return { logo: null, motivo: targets.size > 1 ? "há mais de uma imagem nos modelos de slide" : tooBig ? "as imagens do modelo são grandes (fundo), não um logo" : "não achei imagem de logo nos modelos de slide" };
  const nome = [...targets][0], bytes = z[nome];
  if (!imageSize(Buffer.from(bytes))) return { logo: null, motivo: "a imagem do modelo não é um png ou jpg que eu consiga abrir" };
  return { logo: { nome, bytes, ext: LOGO_EXTENSIONS[nome.split(".").pop().toLowerCase()] }, motivo: null };
}

// Real PPTX theme: colors, fonts and, if obvious, the logo. Without a model looking at images.
export function pptxTheme(buf) {
  const z = openPptx(buf, (n) => /^ppt\/(presentation\.xml|theme\/theme\d+\.xml|slideMasters\/(_rels\/)?slideMaster\d+\.xml(\.rels)?|slideLayouts\/(_rels\/)?slideLayout\d+\.xml(\.rels)?|media\/[^/]+)$/.test(n));
  const master = Object.keys(z).filter((n) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/(\d+)\.xml/)[1]) - parseInt(b.match(/(\d+)\.xml/)[1]))[0];
  if (!master) throw new Error("o PPTX não tem modelo de slide (slideMaster)");
  const themePath = Object.values(relationships(z, master)).find((a) => /^ppt\/theme\/theme\d+\.xml$/.test(a)) ?? "ppt/theme/theme1.xml";
  const xml = readPart(z, themePath);
  if (!xml) throw new Error("o PPTX não tem tema (cores e fontes)");
  const cores = themeColors(xml);
  if (!cores.dk1 || !cores.lt1) throw new Error("não consegui ler as cores do tema do PPTX");
  const sizeMatch = /<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(readPart(z, "ppt/presentation.xml"));
  const { logo, motivo } = themeLogo(z, sizeMatch ? { cx: Number(sizeMatch[1]), cy: Number(sizeMatch[2]) } : null);
  return { cores, fontes: { titulo: themeFont(xml, "major"), texto: themeFont(xml, "minor") }, logo, semLogo: motivo };
}

// ---------------------------------------------------------------------------
// From the theme to the ten color places of the design
// ---------------------------------------------------------------------------

// Darkens (or lightens) until the color passes the requested contrast against `background`.
function untilContrast(color, background, minimum, target) {
  let c = color;
  for (let i = 0; i < 20 && contrast(c, background) < minimum; i++) c = mix(c, target, 0.12);
  return c;
}

// verde = dark page background (white text on top); laranja = accent color; the rest comes from them and the text.
export function designColors(t) {
  const avisos = [];
  const WHITE = "#FFFFFF", BLACK = "#000000";
  const superficie = luminance(t.lt1) > 0.7 ? t.lt1 : WHITE;
  const texto = contrast(t.dk1, superficie) >= 7 ? t.dk1 : "#111111";
  const accents = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((n) => t[n]).filter(Boolean);
  const darkCandidates = [t.dk2, ...accents, t.dk1].filter(Boolean);
  let verde = darkCandidates.find((c) => contrast(c, WHITE) >= 4.5);
  if (!verde) { verde = untilContrast(darkCandidates[0] ?? texto, WHITE, 4.5, BLACK); avisos.push("escureci a cor principal para o texto branco ficar legível"); }
  const fundo = t.lt2 && contrast(texto, t.lt2) >= 7 && luminance(t.lt2) > 0.5 ? t.lt2 : mix(superficie, texto, 0.06);
  const otherAccents = accents.filter((c) => c !== verde);
  const score = (c) => Math.min(contrast(c, verde), contrast(c, fundo) * 1.5);
  // The first theme accent color that shows on both the dark and light background; otherwise the one that shows most.
  let laranja = otherAccents.find((c) => contrast(c, verde) >= 3 && contrast(c, fundo) >= 1.5) ?? [...otherAccents].sort((a, b) => score(b) - score(a))[0] ?? mix(verde, WHITE, 0.5);
  if (contrast(laranja, verde) < 3) { laranja = untilContrast(laranja, verde, 3, WHITE); avisos.push("clareei a cor de destaque para aparecer sobre o fundo escuro"); }
  const verdeMedio = untilContrast(otherAccents.find((c) => c !== laranja && contrast(c, superficie) >= 4.5) ?? mix(verde, superficie, 0.2), superficie, 4.5, verde);
  const textoSecundario = untilContrast(mix(texto, superficie, 0.45), fundo, 4.5, texto);
  return {
    cores: { verde, verdeMedio, marrom: mix(texto, superficie, 0.25), marromEscuro: texto, laranja, fundo, superficie, texto, textoSecundario, borda: mix(texto, superficie, 0.88) },
    avisos,
  };
}

const validFont = (f) => (typeof f === "string" && FONT_FAMILY.test(f.trim()) ? f.trim() : null);

export function proposalFromTheme(theme) {
  const { cores, avisos } = designColors(theme.cores);
  const fontes = {}, title = validFont(theme.fontes.titulo), body = validFont(theme.fontes.texto);
  if (body) fontes.texto = body; else avisos.push("a fonte do texto do PPTX não é um nome que eu consiga usar; fica a padrão");
  if (title) fontes.titulo = title; else avisos.push("a fonte do título do PPTX não é um nome que eu consiga usar; fica a padrão");
  if (fontes.texto || fontes.titulo) avisos.push("as fontes só aparecem no PDF se estiverem instaladas na máquina que gera; sem elas entra uma parecida");
  return { cores, fontes, avisos };
}

// ---------------------------------------------------------------------------
// Validation of what the person (or the model) sends
// ---------------------------------------------------------------------------

function validateColors(c, where = "cores") {
  if (c === undefined) return {};
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error(`${where}: precisa ser um objeto { ${SLOTS.join(", ")} } com cores no formato #RRGGBB`);
  const r = {};
  for (const [k, v] of Object.entries(c)) {
    if (!SLOTS.includes(k)) throw new Error(`${where}.${k}: não existe; use ${SLOTS.join(", ")}`);
    if (typeof v !== "string" || !HEX.test(v.trim())) throw new Error(`${where}.${k}: use uma cor no formato #RRGGBB (por exemplo #1F2A3A)`);
    r[k] = hex(v.trim());
  }
  return r;
}

function validateFonts(f) {
  if (f === undefined) return {};
  if (!f || typeof f !== "object" || Array.isArray(f)) throw new Error("fontes: precisa ser um objeto { texto, titulo, tituloEstilo }");
  const r = {};
  for (const k of ["texto", "titulo"]) if (f[k] !== undefined) {
    if (!validFont(f[k])) throw new Error(`fontes.${k}: nome de fonte só com letras, números, espaço e hífen (até 40 caracteres)`);
    r[k] = f[k].trim();
  }
  if (f.tituloEstilo !== undefined) {
    if (f.tituloEstilo !== "normal" && f.tituloEstilo !== "italic") throw new Error('fontes.tituloEstilo: use "normal" ou "italic"');
    r.tituloEstilo = f.tituloEstilo;
  }
  return r;
}

// What needs to be true for pages to be readable; returns the list of what failed.
export function contrastProblems(c) {
  const p = [];
  const ok = (a, b, min, message) => { if (contrast(c[a], c[b]) < min) p.push(`${a} e ${b}: ${message}`); };
  ok("verde", "superficie", 4.5, "a cor principal também é usada em títulos sobre a página; escolha um tom mais escuro");
  if (contrast(c.verde, "#FFFFFF") < 4.5) p.push("verde: o fundo escuro leva letra branca; escolha um tom mais escuro");
  ok("texto", "superficie", 4.5, "o texto precisa contrastar com a página");
  ok("texto", "fundo", 4.5, "o texto precisa contrastar com o fundo dos cartões");
  ok("textoSecundario", "superficie", 4.5, "o texto de apoio precisa contrastar com a página");
  ok("laranja", "verde", 3, "a cor de destaque precisa aparecer sobre o fundo escuro");
  return [...new Set(p)];
}

// ---------------------------------------------------------------------------
// Guardar
// ---------------------------------------------------------------------------

const fileNameOf = (path) => path.split("/").pop();
const checkPerson = (person) => { if (typeof person !== "string" || !/^[a-z][a-z0-9-]*$/.test(person)) throw new Error("pessoa inválida"); };

function readPrivateFile(root, person, path, max, label) {
  if (typeof path !== "string" || !path.trim()) throw new Error(`${label}: informe o caminho do arquivo, como o aviso do anexo mostra (arquivos/...)`);
  const limpo = path.trim().replaceAll("\\", "/");
  if (!limpo.startsWith("arquivos/")) throw new Error(`${label}: só arquivos da sua pasta privada (arquivos/...)`);
  const abs = privatePath(root, person, limpo);
  if (statSync(abs).size > max) throw new Error(`${label}: o arquivo passa de ${max / 1024 / 1024} MB`);
  return { limpo, abs, bytes: readFileSync(abs) };
}

function summary(d) {
  const lines = [
    `Cores: principal (fundo escuro) ${d.cores.verde}, destaque ${d.cores.laranja}, texto ${d.cores.texto}, fundo dos cartões ${d.cores.fundo}, página ${d.cores.superficie}.`,
    `Fontes: texto ${d.fontes.texto}, títulos ${d.fontes.titulo}${d.fontes.tituloEstilo === "italic" ? " em itálico" : ""}.`,
    d.logo ? `Logo: ${d.logo.origem}.` : "Logo: nenhum.",
    d.marca ? `Nome no rodapé: ${d.marca}.` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

// Assembles the full design (base: the person's current one, or the default; then the sample; then what they corrected).
function buildDesign(root, person, { exemplo, cores, fontes, marca, logo }) {
  const current = readTokens(root, person);
  const base = current.origem === "pessoa" ? current : { cores: DEFAULT_TOKENS.cores, fontes: DEFAULT_TOKENS.fontes };
  const d = {
    cores: { ...base.cores }, fontes: { texto: base.fontes.texto, titulo: base.fontes.titulo, tituloEstilo: base.fontes.tituloEstilo ?? "normal" },
    marca: current.origem === "pessoa" ? current.marca : null, logo: current.origem === "pessoa" && current.logoArquivo ? { origem: "o que já estava guardado", bytes: readFileSync(current.logoArquivo), ext: current.logoArquivo.split(".").pop().toLowerCase(), mantido: true } : null,
    avisos: [], exemploCaminho: null, exemploBytes: null,
  };
  if (exemplo !== undefined) {
    const e = readPrivateFile(root, person, exemplo, MAX_SAMPLE_BYTES, "exemplo");
    if (!/\.pptx$/i.test(e.limpo)) throw new Error("exemplo: só PPTX tem tema que eu leio sozinho. De PDF ou imagem, pergunte as cores e a fonte à pessoa e passe em cores e fontes");
    const theme = pptxTheme(e.bytes), t = proposalFromTheme(theme);
    Object.assign(d.cores, t.cores);
    for (const k of ["texto", "titulo"]) if (t.fontes[k]) d.fontes[k] = t.fontes[k];
    d.avisos.push(...t.avisos);
    d.exemploCaminho = e.limpo; d.exemploBytes = e.bytes;
    if (theme.logo) d.logo = { origem: "tirado do modelo de slide do exemplo", bytes: Buffer.from(theme.logo.bytes), ext: theme.logo.ext };
    else d.avisos.push(`sem logo: ${theme.semLogo}. Peça o arquivo do logo`);
  }
  Object.assign(d.cores, validateColors(cores));
  Object.assign(d.fontes, validateFonts(fontes));
  if (marca !== undefined) {
    if (typeof marca !== "string") throw new Error("marca: precisa ser texto");
    const m = marca.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 60);
    d.marca = m || null;
  }
  if (logo !== undefined) {
    const l = readPrivateFile(root, person, logo, MAX_LOGO_BYTES, "logo");
    const ext = LOGO_EXTENSIONS[l.limpo.split(".").pop().toLowerCase()];
    if (!ext || !imageSize(l.bytes)) throw new Error("logo: precisa ser uma imagem png, jpg ou webp que eu consiga abrir");
    d.logo = { origem: `a imagem ${fileNameOf(l.limpo)}`, bytes: l.bytes, ext };
  }
  const problems = contrastProblems(d.cores);
  if (problems.length) throw new Error(`as cores não ficam legíveis nas páginas: ${problems.join("; ")}`);
  return d;
}

const fingerprint = (d) => createHash("sha256").update(JSON.stringify({ c: d.cores, f: d.fontes, m: d.marca, e: d.exemploCaminho })).update(d.logo?.bytes ?? "").digest("hex");

// Without `confirmado`: only shows the summary and remembers what it showed. With `confirmado: true`: writes, but only what was shown.
export function saveDesign({ raiz, pessoa, confirmado, ...request }, agora = Date.now()) {
  checkPerson(pessoa);
  if (request.exemplo === undefined && request.cores === undefined && request.fontes === undefined && request.logo === undefined && request.marca === undefined) throw new Error("diga de onde vem o design: exemplo (um PPTX de arquivos/), cores, fontes, marca ou logo");
  const d = buildDesign(raiz, pessoa, request);
  const folder = designFolder(raiz, pessoa), previewFile = join(folder, ".previa.json"), requestMark = fingerprint(d);
  const warnings = d.avisos.length ? `\nAtenção:\n${d.avisos.map((a) => `- ${a}`).join("\n")}` : "";
  if (confirmado !== true) {
    mkdirSync(folder, { recursive: true });
    gravarAtomico(previewFile, JSON.stringify({ impressao: requestMark, em: agora }));
    return `PRÉVIA, nada foi guardado ainda. Mostre este resumo à pessoa e pergunte se pode guardar:\n${summary(d)}${warnings}\nSe ela disser sim, chame guardar_design de novo com os mesmos argumentos e confirmado: true. Se corrigir algo, passe a correção em cores, fontes, marca ou logo.`;
  }
  let shown = null;
  try { shown = JSON.parse(readFileSync(previewFile, "utf8")); } catch { /* never showed */ }
  if (!shown || shown.impressao !== requestMark || agora - shown.em > PREVIEW_LIFETIME_MS) throw new Error("antes de guardar, mostre o resumo à pessoa: chame guardar_design sem confirmado, espere o sim e chame de novo com os mesmos argumentos");
  mkdirSync(folder, { recursive: true });
  const tokens = {
    cores: d.cores,
    fontes: { texto: d.fontes.texto, titulo: d.fontes.titulo, tituloEstilo: d.fontes.tituloEstilo },
    espacamento: { pagina: 32, secao: 24, bloco: 12 },
    ...(d.marca ? { marca: d.marca } : {}),
  };
  if (d.logo) {
    const name = `logo.${d.logo.ext}`;
    if (!d.logo.mantido || !existsSync(join(folder, name))) gravarAtomico(join(folder, name), d.logo.bytes);
    tokens.logo = `privado/${pessoa}/design/${name}`;
  }
  if (d.exemploBytes) {
    const destination = join(raiz, "privado", pessoa, "arquivos", "exemplos");
    const name = fileNameOf(d.exemploCaminho).replace(/^recebido-\d{4}-\d\d-\d\d-/, "");
    mkdirSync(destination, { recursive: true });
    if (!existsSync(join(destination, name)) && readdirSync(destination).length < MAX_SAVED_SAMPLES) copyFileSync(join(raiz, "privado", pessoa, d.exemploCaminho), join(destination, name));
  }
  gravarAtomico(join(folder, "tokens.json"), `${JSON.stringify(tokens, null, 2)}\n`);
  try { writeFileSync(previewFile, "{}"); } catch { /* the preview only counts once */ }
  return `Design guardado. A partir de agora as apresentações e os arquivos que eu gerar para você usam:\n${summary(d)}${warnings}`;
}

// What the person has today, and, from a sample, what can be taken from it.
export async function designFromSample({ raiz, pessoa, caminho }) {
  checkPerson(pessoa);
  if (caminho === undefined || caminho === null || caminho === "") {
    const t = readTokens(raiz, pessoa);
    const dir = join(raiz, "privado", pessoa, "arquivos", "exemplos");
    const samples = existsSync(dir) ? readdirSync(dir).sort() : [];
    const inUse = { pessoa: "o seu design guardado", instalacao: "o design da instalação (você ainda não guardou o seu)", padrao: "o design padrão do sistema (nenhum guardado ainda)" }[t.origem];
    return `Em uso: ${inUse}.\n${summary({ cores: t.cores, fontes: t.fontes, marca: t.marca, logo: t.logoArquivo ? { origem: "guardado" } : null })}\nExemplos guardados (ler_documento em arquivos/exemplos/<nome>): ${samples.length ? samples.join(", ") : "nenhum"}.`;
  }
  const e = readPrivateFile(raiz, pessoa, caminho, MAX_SAMPLE_BYTES, "caminho");
  const ext = e.limpo.split(".").pop().toLowerCase();
  if (ext === "pptx") {
    const theme = pptxTheme(e.bytes), p = proposalFromTheme(theme);
    const d = { cores: { ...DEFAULT_TOKENS.cores, ...p.cores }, fontes: { texto: p.fontes.texto ?? DEFAULT_TOKENS.fontes.texto, titulo: p.fontes.titulo ?? DEFAULT_TOKENS.fontes.titulo, tituloEstilo: "normal" }, logo: theme.logo ? { origem: "tirado do modelo de slide" } : null };
    const problems = contrastProblems(d.cores);
    return `Tema do PPTX ${fileNameOf(e.limpo)} (lido do arquivo, não da imagem):\n${summary(d)}\n${theme.logo ? "" : `Sem logo óbvio: ${theme.semLogo}. Peça o logo.\n`}${p.avisos.length ? `Atenção:\n${p.avisos.map((a) => `- ${a}`).join("\n")}\n` : ""}${problems.length ? `Não ficam legíveis: ${problems.join("; ")}\n` : ""}Para guardar: mostre este resumo à pessoa e chame guardar_design com exemplo: "${e.limpo}" (sem confirmado, depois com confirmado: true após o sim).`;
  }
  if (ext === "pdf") return "PDF não traz as cores de forma que eu leia com segurança. Não invente: pergunte à pessoa a cor principal, a de destaque e a fonte (nome ou hex) e use guardar_design com cores e fontes. O texto do PDF você lê com ler_documento.";
  if (LOGO_EXTENSIONS[ext]) {
    const dim = imageSize(e.bytes);
    return dim ? `Imagem ${dim.w}x${dim.h}. Se for o logo: guardar_design com logo: "${e.limpo}". As cores não saem de uma imagem com segurança: pergunte-as à pessoa.` : "Esse arquivo não é uma imagem que eu consiga abrir.";
  }
  throw new Error("use um PPTX (tiro o tema), um PDF (só o texto, pergunte as cores) ou uma imagem png/jpg/webp (logo)");
}
