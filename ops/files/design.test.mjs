// Design per person: PPTX theme, summary, writes only after yes and isolation between people.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import PptxGenJS from "pptxgenjs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { generateFile, readTokens } from "./files.mjs";
import { contrast, designColors, designFromSample, saveDesign, contrastProblems, pptxTheme } from "./design.mjs";
import { readDocument } from "./documents.mjs";
import { raizDoMotor } from "../common/roots.mjs";

const LOGO = join(raizDoMotor(), "ops", "files", "fixtures", "design", "logo.png");

function makeRoot() {
  const r = mkdtempSync(join(tmpdir(), "design-"));
  mkdirSync(join(r, "privado", "ana", "arquivos"), { recursive: true });
  mkdirSync(join(r, "privado", "beto", "arquivos"), { recursive: true });
  return r;
}

// Test PPTX with own theme: swaps theme1.xml of a really generated PPTX and puts logo in slide master.
async function testPptx({ cores = { dk2: "1E2A5A", accent1: "D4145A", accent2: "F2A900" }, titulo = "Montserrat", texto = "Lato", logo = true } = {}) {
  const p = new PptxGenJS();
  p.defineSlideMaster({ title: "M", objects: logo ? [{ image: { path: LOGO, x: 0.3, y: 0.2, w: 1, h: 0.4 } }] : [] });
  p.addSlide({ masterName: "M" }).addText("Olá", { x: 1, y: 1, w: 3, h: 1 });
  const z = unzipSync(new Uint8Array(await p.write({ outputType: "nodebuffer" })));
  let xml = strFromU8(z["ppt/theme/theme1.xml"]);
  for (const [k, v] of Object.entries(cores)) xml = xml.replace(new RegExp(`(<a:${k}>)<a:srgbClr val="[0-9A-F]{6}"/>`), `$1<a:srgbClr val="${v}"/>`);
  xml = xml.replace(/(<a:majorFont><a:latin typeface=")[^"]*/, `$1${titulo}`).replace(/(<a:minorFont><a:latin typeface=")[^"]*/, `$1${texto}`);
  z["ppt/theme/theme1.xml"] = strToU8(xml);
  return Buffer.from(zipSync(z));
}
const putFile = (r, person, name, bytes) => { writeFileSync(join(r, "privado", person, "arquivos", name), bytes); return `arquivos/${name}`; };

test("PPTX theme: colors and fonts come from XML and obvious logo of slide template", async () => {
  const t = pptxTheme(await testPptx());
  assert.equal(t.cores.dk2, "1E2A5A".replace(/^/, "#"));
  assert.equal(t.cores.accent1, "#D4145A");
  assert.equal(t.cores.lt1, "#FFFFFF");
  assert.deepEqual(t.fontes, { titulo: "Montserrat", texto: "Lato" });
  assert.equal(t.logo?.ext, "png");
  assert.equal(pptxTheme(await testPptx({ logo: false })).logo, null);
});

test("design colors: dark primary, accent visible on it, all with contrast", async () => {
  const { cores } = designColors(pptxTheme(await testPptx()).cores);
  assert.equal(cores.verde, "#1E2A5A");
  assert.equal(cores.laranja, "#F2A900");
  assert.deepEqual(contrastProblems(cores), []);
  // theme with "dark" color too light: darkens and warns instead of generating unreadable page
  const light = designColors({ dk1: "#888888", lt1: "#FFFFFF", dk2: "#99CCFF", lt2: "#EEEEEE", accent1: "#AAD4FF" });
  assert.ok(contrast(light.cores.verde, "#FFFFFF") >= 4.5);
  assert.ok(light.avisos.some((a) => /escureci/.test(a)));
  assert.deepEqual(contrastProblems(light.cores), []);
});

test("invalid PPTX, zip bomb and non-zip file return as clear error", async () => {
  assert.throws(() => pptxTheme(Buffer.from("isto não é um pptx")), /não é um PPTX/);
  assert.throws(() => pptxTheme(Buffer.from(zipSync({ "a.txt": strToU8("x") }))), /não tem modelo de slide/);
  const bomb = Buffer.from(zipSync({ "ppt/media/vazio.bin": new Uint8Array(40 * 1024 * 1024) }, { level: 9 }));
  assert.ok(bomb.length < 1024 * 1024);
  assert.throws(() => pptxTheme(bomb), /grande ou comprimido demais/);
  const many = {};
  for (let i = 0; i < 3100; i++) many[`ppt/media/f${i}.txt`] = new Uint8Array(1);
  assert.throws(() => pptxTheme(Buffer.from(zipSync(many))), /grande ou comprimido demais/);
});

test("design_do_exemplo: PPTX shows theme; PDF says ask colors; without path shows what is in use", async () => {
  const r = makeRoot();
  const pptx = putFile(r, "ana", "recebido-2026-12-14-modelo.pptx", await testPptx());
  const output = await designFromSample({ raiz: r, pessoa: "ana", caminho: pptx });
  assert.match(output, /#1E2A5A/);
  assert.match(output, /texto Lato, títulos Montserrat/);
  assert.match(output, /Logo: tirado do modelo/);
  assert.match(output, /guardar_design/);
  const pdf = putFile(r, "ana", "recebido-2026-12-14-antigo.pdf", "%PDF-1.4 x");
  assert.match(await designFromSample({ raiz: r, pessoa: "ana", caminho: pdf }), /Não invente: pergunte/);
  assert.match(await designFromSample({ raiz: r, pessoa: "ana" }), /design padrão do sistema/);
  assert.match(await designFromSample({ raiz: r, pessoa: "ana", caminho: putFile(r, "ana", "recebido-2026-12-14-logo.png", readFileSync(LOGO)) }), /Se for o logo/);
});

test("guardar_design: without yes only shows summary; with yes writes tokens, logo and example in person area", async () => {
  const r = makeRoot();
  const pptx = putFile(r, "ana", "recebido-2026-12-14-modelo.pptx", await testPptx());
  const preview = saveDesign({ raiz: r, pessoa: "ana", exemplo: pptx });
  assert.match(preview, /^PRÉVIA, nada foi guardado/);
  assert.ok(!existsSync(join(r, "privado", "ana", "design", "tokens.json")));
  assert.equal(readTokens(r, "ana").origem, "padrao");
  // confirming without having shown the same thing does not write
  assert.throws(() => saveDesign({ raiz: r, pessoa: "ana", exemplo: pptx, marca: "Outra", confirmado: true }), /mostre o resumo à pessoa/);
  assert.ok(!existsSync(join(r, "privado", "ana", "design", "tokens.json")));
  const done = saveDesign({ raiz: r, pessoa: "ana", exemplo: pptx, confirmado: true });
  assert.match(done, /Design guardado/);
  const t = JSON.parse(readFileSync(join(r, "privado", "ana", "design", "tokens.json"), "utf8"));
  assert.equal(t.cores.verde, "#1E2A5A");
  assert.equal(t.fontes.texto, "Lato");
  assert.equal(t.logo, "privado/ana/design/logo.png");
  assert.ok(existsSync(join(r, "privado", "ana", "design", "logo.png")));
  assert.deepEqual(readdirSync(join(r, "privado", "ana", "arquivos", "exemplos")), ["modelo.pptx"]);
  assert.match(await readDocument({ raiz: r, pessoa: "ana", caminho: "arquivos/exemplos/modelo.pptx" }), /Olá/);
  // preview counts once
  assert.throws(() => saveDesign({ raiz: r, pessoa: "ana", exemplo: pptx, confirmado: true }), /mostre o resumo/);
  const k = readTokens(r, "ana");
  assert.equal(k.origem, "pessoa");
  assert.ok(k.logoUri);
  // and presentation goes out with their design
  const html = readFileSync((await generateFile({ raiz: r, pessoa: "ana", formato: "html", conteudo: { modelo: "apresentacao", titulo: "X", secoes: [{ titulo: "A", paragrafos: ["b"] }] } })).caminho, "utf8");
  assert.match(html, /\.pg\.escuro\{background:#1E2A5A/);
  assert.match(html, /class="logo" src="data:image\/png/);
});

test("guardar_design: preview expires after an hour and person correction enters summary", () => {
  const r = makeRoot();
  const request = { raiz: r, pessoa: "ana", cores: { verde: "#202020", laranja: "#FFB000" }, fontes: { texto: "Verdana" }, marca: "Casa Alfa" };
  assert.match(saveDesign(request, 1000), /#202020/);
  assert.throws(() => saveDesign({ ...request, confirmado: true }, 1000 + 61 * 60 * 1000), /mostre o resumo/);
  saveDesign(request, 5000);
  saveDesign({ ...request, confirmado: true }, 6000);
  const k = readTokens(r, "ana");
  assert.equal(k.marca, "Casa Alfa");
  assert.equal(k.fontes.texto, "Verdana");
  assert.equal(k.cores.verde, "#202020");
  // fixing only one color keeps rest of what was stored
  const updated = { raiz: r, pessoa: "ana", cores: { laranja: "#00FFAA" } };
  saveDesign(updated, 7000); saveDesign({ ...updated, confirmado: true }, 8000);
  const k2 = readTokens(r, "ana");
  assert.equal(k2.cores.laranja, "#00FFAA");
  assert.equal(k2.cores.verde, "#202020");
  assert.equal(k2.marca, "Casa Alfa");
});

test("guardar_design validates color, font, brand, size and path before anything", async () => {
  const r = makeRoot();
  const g = (p) => saveDesign({ raiz: r, pessoa: "ana", ...p });
  assert.throws(() => g({}), /diga de onde vem o design/);
  assert.throws(() => g({ cores: { verde: "azul" } }), /#RRGGBB/);
  assert.throws(() => g({ cores: { verde: "#12345" } }), /#RRGGBB/);
  assert.throws(() => g({ cores: { verde: "#fff; x" } }), /#RRGGBB/);
  assert.throws(() => g({ cores: { rosa: "#FFFFFF" } }), /não existe/);
  assert.throws(() => g({ cores: [] }), /objeto/);
  assert.throws(() => g({ fontes: { texto: "a;b{}" } }), /nome de fonte/);
  assert.throws(() => g({ fontes: { texto: "x".repeat(41) } }), /nome de fonte/);
  assert.throws(() => g({ fontes: { tituloEstilo: "oblique" } }), /normal/);
  assert.throws(() => g({ marca: 5 }), /texto/);
  assert.throws(() => g({ cores: { verde: "#EEEEEE" } }), /não ficam legíveis/);
  assert.throws(() => g({ cores: { texto: "#FAFAFA" } }), /não ficam legíveis/);
  assert.throws(() => g({ logo: "arquivos/nao-existe.png" }), /não existe/);
  assert.throws(() => g({ logo: "Resources/design/logo.png" }), /só arquivos da sua pasta privada/);
  assert.throws(() => g({ logo: "../beto/arquivos/x.png" }), /só arquivos da sua pasta privada/);
  assert.throws(() => g({ logo: "arquivos/../../beto/arquivos/x.png" }), /fora do alcance/);
  assert.throws(() => g({ logo: putFile(r, "ana", "falso.png", "não é imagem") }), /imagem png, jpg ou webp/);
  assert.throws(() => g({ logo: putFile(r, "ana", "grande.png", Buffer.concat([readFileSync(LOGO), Buffer.alloc(5 * 1024 * 1024)])) }), /passa de 5 MB/);
  assert.throws(() => g({ exemplo: putFile(r, "ana", "x.pdf", "%PDF-1.4") }), /só PPTX tem tema/);
  assert.throws(() => g({ exemplo: putFile(r, "ana", "ruim.pptx", "texto") }), /não é um PPTX/);
  assert.throws(() => saveDesign({ raiz: r, pessoa: "../beto", cores: { verde: "#202020" } }), /pessoa inválida/);
  assert.throws(() => saveDesign({ raiz: r, pessoa: "Ana", cores: { verde: "#202020" } }), /pessoa inválida/);
  assert.ok(!existsSync(join(r, "privado", "ana", "design", "tokens.json")));
});

test("person never reads or writes another's design", async () => {
  const r = makeRoot();
  const anaFile = putFile(r, "ana", "recebido-2026-12-14-logo.png", readFileSync(LOGO));
  const betoFile = putFile(r, "beto", "recebido-2026-12-14-logo.png", readFileSync(LOGO));
  const request = (pessoa, logo) => ({ raiz: r, pessoa, cores: { verde: pessoa === "ana" ? "#202020" : "#003366" }, logo });
  saveDesign(request("ana", anaFile)); saveDesign({ ...request("ana", anaFile), confirmado: true });
  // beto cannot reach ana's file, neither by her path nor climbing folders.
  for (const path of [anaFile, "arquivos/../../ana/arquivos/recebido-2026-12-14-logo.png", "privado/ana/arquivos/recebido-2026-12-14-logo.png", "arquivos/../../ana/design/logo.png"]) {
    if (path === anaFile) continue;
    assert.throws(() => saveDesign({ raiz: r, pessoa: "beto", cores: { verde: "#003366" }, logo: path }), /fora do alcance|só arquivos|não existe/);
  }
  await assert.rejects(designFromSample({ raiz: r, pessoa: "beto", caminho: "arquivos/../../ana/design/tokens.json" }), /fora do alcance|não existe/);
  saveDesign(request("beto", betoFile)); saveDesign({ ...request("beto", betoFile), confirmado: true });
  assert.equal(readTokens(r, "ana").cores.verde, "#202020");
  assert.equal(readTokens(r, "beto").cores.verde, "#003366");
  assert.equal(JSON.parse(readFileSync(join(r, "privado", "beto", "design", "tokens.json"), "utf8")).logo, "privado/beto/design/logo.png");
  assert.match(await designFromSample({ raiz: r, pessoa: "beto" }), /#003366/);
  assert.doesNotMatch(await designFromSample({ raiz: r, pessoa: "beto" }), /#202020/);
});

test("symlink in design folder pointing outside does not count", { skip: process.platform === "win32" }, () => {
  const r = makeRoot();
  const outside = mkdtempSync(join(tmpdir(), "fora-"));
  mkdirSync(join(outside, "d"));
  writeFileSync(join(outside, "d", "tokens.json"), JSON.stringify({ cores: { verde: "#010101" } }));
  symlinkSync(join(outside, "d"), join(r, "privado", "ana", "design"));
  assert.equal(readTokens(r, "ana").origem, "padrao");
});

// By real MCP server: person comes from BRAIN_PESSOA, never from request.
async function call(r, person, calls) {
  const p = spawn(process.execPath, [join(raizDoMotor(), "ops", "company", "brain-mcp.mjs")], { env: { ...process.env, BRAIN_RAIZ: r, BRAIN_PESSOA: person }, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  try {
    const outputs = [];
    for (const [i, c] of calls.entries()) {
      p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "tools/call", params: { name: c[0], arguments: c[1] } }) + "\n");
      outputs.push((JSON.parse((await lines.next()).value)).result);
    }
    return outputs;
  } finally { p.kill(); }
}

test("MCP: guardar_design and design_do_exemplo, with yes in between, and right person", async () => {
  const r = makeRoot();
  const pptx = putFile(r, "ana", "recebido-2026-12-14-modelo.pptx", await testPptx());
  const [shown, preview, unconfirmed, done] = await call(r, "ana", [
    ["design_do_exemplo", { caminho: pptx }],
    ["guardar_design", { exemplo: pptx }],
    ["guardar_design", { exemplo: pptx, confirmado: false }],
    ["guardar_design", { exemplo: pptx, confirmado: true }],
  ]);
  assert.match(shown.content[0].text, /#1E2A5A/);
  assert.match(preview.content[0].text, /^PRÉVIA/);
  assert.match(unconfirmed.content[0].text, /^PRÉVIA/);
  assert.match(done.content[0].text, /Design guardado/);
  assert.equal(readTokens(r, "ana").origem, "pessoa");
  assert.equal(readTokens(r, "beto").origem, "padrao");
  const [foreign] = await call(r, "beto", [["guardar_design", { exemplo: pptx, confirmado: true }]]);
  assert.equal(foreign.isError, true);
  assert.equal(readTokens(r, "beto").origem, "padrao");
});
