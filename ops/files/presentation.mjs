// "apresentacao" template: PDF and HTML in 16:9 pages (1280 x 720), one idea per page.
// Pieces: cover, divider, number cards, columns, pairs, table, chart, price, photos and closing.
// Colors and fonts come from the requester's design (readTokens). The content arrives already validated by validateContent (files.mjs), with checkPages.
import { locale } from "../common/text.mjs";
import { esc, fmt, tableFormats, isNumericFormat, isNumber, chartSvg, tableTotals } from "./files.mjs";

const EMPHASIS = /\*([^*\n]+)\*/g;
// "O plano, linha a *linha*": the word between asterisks comes out in italic serif.
const emphasis = (s) => esc(s).replace(EMPHASIS, "<em>$1</em>");
// In a paragraph, "**excerpt**" comes out in bold.
const BOLD = /\*\*([^*\n]+)\*\*/g;
const bold = (s) => esc(s).replace(BOLD, "<strong>$1</strong>");
const withoutEmphasis = (s) => (typeof s === "string" ? s.replace(BOLD, "$1").replace(EMPHASIS, "$1") : s);

// Table rows per page; with a note or conclusion there is less room.
const ROWS_PER_PAGE = 13;

// Other formats (Word, spreadsheet, PowerPoint, A4 report) do not have the presentation pieces yet:
// they become items and paragraphs, so no content is lost.
export function asReport(c) {
  return {
    ...c,
    titulo: withoutEmphasis(c.titulo),
    ...(c.subtitulo ? { subtitulo: withoutEmphasis(c.subtitulo) } : {}),
    secoes: c.secoes.map(({ foto, fotoLado, mosaico, ...s }) => {
      const items = [...(s.itens ?? [])];
      for (const x of s.numeros ?? []) items.push(`${x.valor}: ${x.rotulo}${x.detalhe ? ` (${x.detalhe})` : ""}`);
      for (const x of s.colunas ?? []) items.push(`${x.rotulo ? `${x.rotulo}, ` : ""}${x.titulo}${x.texto ? `: ${x.texto}` : ""}`);
      for (const x of s.pares ?? []) items.push(`${x.termo}: ${x.texto}`);
      if (s.preco) for (const x of [...s.preco.linhas, s.preco.total]) items.push(`${x.rotulo}: ${x.valor}`);
      const paragraphs = (s.paragrafos ?? []).map(withoutEmphasis);
      const photos = [foto, fotoLado, ...(mosaico ?? [])].filter(Boolean);
      const captions = photos.map((f) => `Imagem${f.legenda ? `: ${f.legenda}` : ""}`);
      for (const t of [...captions, s.preco?.nota, s.tabela?.nota, s.conclusao]) if (t) paragraphs.push(t);
      const r = { ...s, ...(s.titulo ? { titulo: withoutEmphasis(s.titulo) } : {}) };
      if (items.length) r.itens = items;
      if (paragraphs.length) r.paragrafos = paragraphs;
      return r;
    }),
  };
}

// A long table becomes consecutive pages with the same title; result, total and note only on the last.
function splitPages(sections) {
  const pages = [];
  for (const s of sections) {
    const t = s.tabela;
    const maxRows = ROWS_PER_PAGE - (t?.nota ? 2 : 0) - (s.conclusao ? 2 : 0) - (s.paragrafos?.length ?? 0);
    if (!t || t.linhas.length <= maxRows) { pages.push(s); continue; }
    for (let i = 0; i < t.linhas.length; i += maxRows) {
      const isLast = i + maxRows >= t.linhas.length;
      const tabela = { ...t, linhas: t.linhas.slice(i, i + maxRows), destaques: (t.destaques ?? []).filter((d) => d >= i && d < i + maxRows).map((d) => d - i) };
      if (!isLast) { delete tabela.resultado; delete tabela.total; delete tabela.nota; }
      tabela.totaisDe = t;
      pages.push({ ...s, tabela, ...(i ? { paragrafos: undefined, titulo: s.titulo, continua: true } : {}), ...(isLast ? {} : { conclusao: undefined }) });
    }
  }
  return pages;
}

function tableHtml(t) {
  const formats = tableFormats(t.totaisDe ?? t);
  const n = (j, v) => (isNumericFormat(formats[j]) || isNumber(v) ? ' class="n"' : "");
  const highlighted = new Set(t.destaques ?? []);
  const last = t.linhas.length - 1;
  const body = t.linhas.map((l, i) => {
    const cssClass = t.resultado && i === last ? "resultado" : highlighted.has(i) ? "destaque" : "";
    return `<tr${cssClass ? ` class="${cssClass}"` : ""}>${l.map((v, j) => `<td${n(j, v)}>${esc(fmt(v, formats[j]))}</td>`).join("")}</tr>`;
  }).join("");
  const totals = t.total ? tableTotals(t.totaisDe ?? t) : null;
  const foot = totals ? `<tfoot><tr>${totals.map((v, j) => (j === 0 ? "<td>Total</td>" : `<td${n(j, v)}>${v === null ? "" : esc(fmt(v, formats[j]))}</td>`)).join("")}</tr></tfoot>` : "";
  return `${t.legenda ? `<p class="legenda">${esc(t.legenda)}</p>` : ""}<table><thead><tr>${t.colunas.map((c, j) => `<th scope="col"${isNumericFormat(formats[j]) ? ' class="n"' : ""}>${esc(c)}</th>`).join("")}</tr></thead><tbody>${body}</tbody>${foot}</table>${t.nota ? `<p class="nota">${esc(t.nota)}</p>` : ""}`;
}

function blockHtml(s, k) {
  if (s.tabela) return tableHtml(s.tabela);
  if (s.grafico) return `<figure>${s.grafico.titulo || s.grafico.legenda ? `<figcaption>${esc(s.grafico.titulo ?? s.grafico.legenda)}</figcaption>` : ""}${chartSvg(s.grafico, k)}</figure>`;
  if (s.numeros) return `<div class="numeros" style="--n:${s.numeros.length}">${s.numeros.map((x) => `<div class="cartao${x.destaque ? " destaque" : ""}"><p class="valor">${esc(x.valor)}</p><p class="nome">${esc(x.rotulo)}</p>${x.detalhe ? `<p class="detalhe">${esc(x.detalhe)}</p>` : ""}</div>`).join("")}</div>`;
  if (s.colunas) return `<div class="colunas" style="--n:${s.colunas.length}">${s.colunas.map((x) => `<div class="coluna">${x.rotulo ? `<p class="rot">${esc(x.rotulo)}</p>` : ""}<p class="nome">${esc(x.titulo)}</p>${x.texto ? `<p class="detalhe">${esc(x.texto)}</p>` : ""}</div>`).join("")}</div>`;
  if (s.mosaico) return `<div class="mosaico m${s.mosaico.length}">${s.mosaico.map((f) => `<div class="tile"><img src="${f.uri}" alt="${esc(f.legenda ?? "")}">${f.legenda ? `<p class="leg">${esc(f.legenda)}</p>` : ""}</div>`).join("")}</div>`;
  if (s.pares) return `<dl class="pares">${s.pares.map((x) => `<div><dt>${esc(x.termo)}</dt><dd>${esc(x.texto)}</dd></div>`).join("")}</dl>`;
  if (s.preco) {
    const priceRow = (x) => `<div class="linha"><span>${esc(x.rotulo)}</span><span>${esc(x.valor)}</span></div>`;
    return `<div class="preco">${s.preco.linhas.map(priceRow).join("")}<div class="linha total"><span>${esc(s.preco.total.rotulo)}</span><span>${esc(s.preco.total.valor)}</span></div>${s.preco.nota ? `<p class="detalhe">${esc(s.preco.nota)}</p>` : ""}</div>`;
  }
  return "";
}

const diagonal = (cssClass) => `<svg class="diagonal ${cssClass}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="100" x2="100" y2="0"/></svg>`;

export function presentationHtml(c, k) {
  const f = k.fontes, colors = k.cores;
  const face = (name, file, style, weight) => (file ? `@font-face{font-family:"${name}";src:url(${file.uri}) format("${file.formato}");font-weight:${weight};font-style:${style}}` : "");
  const fonts = [face(f.texto, k.fonteTexto, "normal", "300 800"), face(f.titulo, k.fonteTitulo, "italic", "400")].filter(Boolean).join("\n");
  const footerText = c.rodape ?? [k.marca, c.rotulo?.split("·")[0].trim() || withoutEmphasis(c.titulo)].filter(Boolean).join(" · ");
  const logo = k.logoUri ? `<img class="logo" src="${k.logoUri}" alt="${esc(k.marca ?? "")}">` : "";

  const cover = `<section class="pg capa escuro">
<div class="capa-topo">${logo}${c.data ? `<span>${esc(c.data)}</span>` : ""}</div>
<div class="capa-meio">${c.rotulo ? `<p class="rotulo">${esc(c.rotulo)}</p>` : ""}<h1>${emphasis(c.titulo)}</h1>${c.subtitulo ? `<p class="sub">${emphasis(c.subtitulo)}</p>` : ""}</div>
<div class="capa-pe">${(c.detalhes ?? []).map((d) => `<div><p class="rot">${esc(d.rotulo)}</p><p>${esc(d.texto)}</p></div>`).join("")}${c.autor ? `<div><p class="rot">&nbsp;</p><p>${esc(c.autor)}</p></div>` : ""}</div>
${diagonal("capa-linha")}</section>`;

  let pageNumber = 1;
  const body = splitPages(c.secoes).map((s) => {
    pageNumber++;
    const footer = `<footer><span>${esc(footerText)}</span><span>${String(pageNumber).padStart(2, "0")}</span></footer>`;
    if (s.tipo === "divisoria") {
      return `<section class="pg divisoria escuro"><div class="div-meio">${s.rotulo ? `<p class="rotulo">${esc(s.rotulo)}</p>` : ""}<span class="traco"></span><h2>${emphasis(s.titulo)}</h2><span class="traco"></span></div>${footer}</section>`;
    }
    if (s.foto) {
      return `<section class="pg foto-inteira escuro"><img class="fundo" src="${s.foto.uri}" alt="${esc(s.foto.legenda ?? "")}"><div class="veu"></div><div class="sobre">${s.rotulo ? `<p class="rotulo">${esc(s.rotulo)}</p>` : ""}${s.titulo ? `<h2>${emphasis(s.titulo)}</h2>` : ""}${s.foto.legenda ? `<p class="leg">${esc(s.foto.legenda)}</p>` : ""}</div>${footer}</section>`;
    }
    if (s.fotoLado) {
      const f = s.fotoLado, onRight = f.lado === "direita";
      const paragraphs = (s.paragrafos ?? []).map((p) => `<p class="texto">${bold(p)}</p>`).join("");
      const items = s.itens ? `<ul>${s.itens.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
      return `<section class="pg foto-lado${onRight ? " invertida" : ""}"><div class="foto"><img src="${f.uri}" alt="${esc(f.legenda ?? "")}">${f.legenda ? `<p class="leg">${esc(f.legenda)}</p>` : ""}</div><div class="painel"><span class="traco"></span>${s.rotulo ? `<p class="rotulo">${esc(s.rotulo)}</p>` : ""}${s.titulo ? `<h2>${emphasis(s.titulo)}</h2>` : ""}${paragraphs}${items}</div>${footer}</section>`;
    }
    const type = s.mosaico ? "com-mosaico" : s.tabela ? "com-tabela" : s.grafico ? "com-grafico" : s.numeros ? "com-numeros" : s.pares ? "com-pares" : s.colunas ? "com-colunas" : s.preco ? "com-preco" : "so-texto";
    const paragraphs = (s.paragrafos ?? []).map((p) => `<p class="texto">${bold(p)}</p>`).join("");
    const items = s.itens ? `<ul>${s.itens.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
    const hasBlock = type !== "so-texto";
    // With a block, the paragraph sits against the title and the block goes down; with only text, the text goes down.
    const heading = `<div class="cabeca">${s.rotulo ? `<p class="rotulo">${esc(s.rotulo)}</p>` : ""}${s.titulo ? `<h2>${emphasis(s.titulo)}${s.continua ? ' <span class="cont">(continuação)</span>' : ""}</h2>` : ""}${hasBlock ? paragraphs : ""}</div>`;
    return `<section class="pg ${type}${s.escuro ? " escuro" : ""}">${heading}<div class="corpo">${hasBlock ? "" : paragraphs}${items}${blockHtml(s, k)}</div>${s.conclusao ? `<p class="conclusao">${esc(s.conclusao)}</p>` : ""}${footer}</section>`;
  }).join("\n");

  const closing = c.encerramento;
  const closingHtml = closing ? `<section class="pg encerramento">${logo}<div class="enc-meio"><h2>${emphasis(closing.titulo)}</h2><span class="regua"></span>${closing.nome ? `<p class="nome">${esc(closing.nome)}</p>` : ""}${(closing.linhas ?? []).map((l) => `<p class="detalhe">${esc(l)}</p>`).join("")}</div>${diagonal("enc-linha")}</section>` : "";

  return `<!doctype html>
<html lang="${locale()}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<meta name="viewport" content="width=1280">
<title>${esc(withoutEmphasis(c.titulo))}</title>
<style>
${fonts}
@page{size:1280px 720px;margin:0}
*{box-sizing:border-box}
body{margin:0;background:#d9d9d6;color:${colors.texto};font:400 15px/1.55 "${f.texto}",system-ui,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
p{margin:0}
em{font-family:"${f.titulo}","Iowan Old Style",serif;font-style:italic;font-weight:400;letter-spacing:0}
.pg{position:relative;width:1280px;height:720px;margin:24px auto;overflow:hidden;background:${colors.superficie};padding:84px 96px 76px;display:flex;flex-direction:column;break-after:page;box-shadow:0 10px 40px rgba(0,0,0,.12)}
.pg.escuro{background:${colors.verde};color:#fff}
.escuro .logo{filter:brightness(0) invert(1)}
.rotulo{font-size:12px;color:${colors.verdeMedio};margin-bottom:14px}
.escuro .rotulo{color:rgba(255,255,255,.72)}
h1,h2{margin:0;font-weight:400;letter-spacing:-.01em;color:${colors.verde};text-wrap:balance}
.escuro h1,.escuro h2{color:#fff}
h2{font-size:38px;line-height:1.18;max-width:30ch}
.cabeca .texto{margin-top:20px;font-size:15px}
strong{font-weight:600}
h2 em{font-size:1.06em}
h2 .cont{font-size:14px;color:${colors.textoSecundario};letter-spacing:0}
.corpo{flex:1;display:flex;flex-direction:column;justify-content:flex-end;gap:20px;margin-top:32px;min-height:0}
.com-tabela .corpo,.com-grafico .corpo,.com-numeros .corpo,.com-mosaico .corpo,.com-colunas .corpo,.so-texto .corpo{justify-content:flex-start}
.texto{font-size:16px;line-height:1.6;max-width:64ch}
.escuro .texto{color:rgba(255,255,255,.88)}
ul{margin:0;padding:0;list-style:none;columns:2;column-gap:48px;max-width:980px}
li{font-size:14px;padding:8px 0;border-top:1px solid ${colors.borda};break-inside:avoid}
.escuro li{border-color:rgba(255,255,255,.18)}
footer{position:absolute;left:96px;right:96px;bottom:32px;display:flex;justify-content:space-between;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:${colors.textoSecundario}}
.escuro footer{color:rgba(255,255,255,.5)}
.conclusao{margin-top:20px;background:${colors.verde};color:#fff;padding:14px 20px;font-size:13px;line-height:1.5}
.escuro .conclusao{background:rgba(255,255,255,.08)}
.legenda{font-size:12px;color:${colors.textoSecundario}}
table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
th{background:${colors.verde};color:#fff;text-align:left;padding:9px 12px;font-size:10px;font-weight:500;text-transform:uppercase;letter-spacing:.14em}
td{padding:7px 12px;border-bottom:1px solid ${colors.borda};vertical-align:top}
tr.destaque td{font-weight:600;background:${colors.fundo}}
tr.resultado td,tfoot td{font-weight:600;background:${colors.verde};color:#fff;border-bottom:0}
.n{text-align:right}
.nota{font-size:11px;font-style:italic;color:${colors.textoSecundario};line-height:1.5;margin-top:4px}
figure{margin:0;max-width:880px}
figcaption{font-size:11px;text-transform:uppercase;letter-spacing:.14em;color:${colors.textoSecundario};margin-bottom:8px}
.numeros{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:16px}
.cartao{background:${colors.fundo};border-top:3px solid ${colors.laranja};padding:26px 24px 30px;min-height:220px}
.cartao .valor{font:italic 400 54px/1.05 "${f.titulo}","Iowan Old Style",serif;color:${colors.texto};margin-bottom:22px;white-space:nowrap}
.cartao.destaque{background:${colors.verde};color:#fff}
.cartao.destaque .valor{color:${colors.laranja}}
.nome{font-size:15px;font-weight:500;margin-bottom:6px}
.detalhe{font-size:13px;line-height:1.5;color:${colors.textoSecundario}}
.escuro .detalhe,.cartao.destaque .detalhe{color:rgba(255,255,255,.7)}
.colunas{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:24px}
.coluna{border-top:1px solid ${colors.textoSecundario};padding-top:14px}
.coluna .detalhe{font-size:14px}
.escuro .coluna{border-color:rgba(255,255,255,.4)}
.coluna .rot,.capa-pe .rot{font-size:11px;color:${colors.verdeMedio};margin-bottom:6px}
.com-pares{display:grid;grid-template-columns:38% 1fr;grid-template-rows:1fr;column-gap:56px}
.com-pares .cabeca{align-self:start}
.com-pares .corpo{margin-top:0;justify-content:center}
.pares{margin:0;display:grid;gap:0}
.pares div{display:grid;grid-template-columns:170px 1fr;gap:24px;padding:14px 0;border-top:1px solid ${colors.borda}}
.pares dt{font-size:15px;font-weight:500}
.pares dd{margin:0;font-size:13px;line-height:1.5;color:${colors.textoSecundario}}
.preco{max-width:640px}
.preco .linha{display:flex;justify-content:space-between;align-items:baseline;padding:12px 0;border-top:1px solid ${colors.borda};font-size:14px}
.escuro .preco .linha{border-color:rgba(255,255,255,.3)}
.preco .total{font-size:20px;border-bottom:1px solid ${colors.borda}}
.escuro .preco .total{border-bottom-color:rgba(255,255,255,.3)}
.preco .total span:last-child{font-size:52px;font-weight:300;letter-spacing:-.02em}
.preco .detalhe{margin-top:14px}
.foto-inteira{padding:0}
.foto-inteira .fundo{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.foto-inteira .veu{position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.62),rgba(0,0,0,0) 55%)}
.foto-inteira .sobre{position:absolute;left:96px;right:96px;bottom:84px;color:#fff}
.foto-inteira .sobre h2{font-size:42px;max-width:24ch}
.foto-inteira .rotulo{color:rgba(255,255,255,.8)}
.leg{font-size:12px;line-height:1.4;color:rgba(255,255,255,.88)}
.foto-inteira .leg{margin-top:12px}
.foto-inteira footer{z-index:1}
.foto-lado{padding:0;flex-direction:row}
.foto-lado.invertida{flex-direction:row-reverse}
.foto-lado .foto{position:relative;flex:0 0 62%;height:100%}
.foto-lado .foto img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.foto-lado .foto .leg{position:absolute;left:32px;bottom:28px;right:32px;text-shadow:0 1px 6px rgba(0,0,0,.6)}
.foto-lado .painel{flex:1;display:flex;flex-direction:column;justify-content:center;padding:84px 56px 76px}
.foto-lado .traco{margin:0 0 22px}
.foto-lado h2{font-size:32px;max-width:none}
.foto-lado .texto{font-size:14px;margin-top:18px;max-width:none}
.foto-lado ul{columns:1;margin-top:20px}
.foto-lado li{border:0;padding:3px 0;font-size:13px}
.foto-lado li::before{content:"— ";color:${colors.laranja}}
.foto-lado footer{left:calc(62% + 56px);right:56px}
.foto-lado.invertida footer{left:56px;right:calc(62% + 56px)}
.mosaico{flex:1;min-height:0;display:grid;gap:12px;grid-template-columns:1fr 1fr;grid-template-rows:1fr}
.mosaico.m3{grid-template-columns:1.5fr 1fr;grid-template-rows:1fr 1fr}
.mosaico.m3 .tile:first-child{grid-row:span 2}
.mosaico.m4{grid-template-rows:1fr 1fr}
.tile{position:relative;overflow:hidden;min-height:0}
.tile img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.tile .leg{position:absolute;left:0;right:0;bottom:0;padding:22px 14px 10px;background:linear-gradient(to top,rgba(0,0,0,.55),rgba(0,0,0,0))}
.com-mosaico .conclusao{margin-top:16px}
.capa{padding:72px 96px}
.capa-topo{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:rgba(255,255,255,.75)}
.capa .logo{height:22px;width:auto}
.capa-meio{margin-top:auto}
.capa h1{font-size:58px;font-weight:300;line-height:1.08;max-width:20ch}
.capa .sub{font-size:18px;margin-top:18px;color:rgba(255,255,255,.85)}
.capa-pe{display:flex;gap:56px;margin-top:64px;font-size:13px;color:rgba(255,255,255,.85);min-height:20px}
.capa-pe .rot{color:rgba(255,255,255,.72);text-transform:uppercase;letter-spacing:.14em;font-size:10px}
.diagonal{position:absolute;pointer-events:none}
.diagonal line{stroke-width:1;vector-effect:non-scaling-stroke}
.capa-linha{right:0;bottom:0;width:46%;height:72%}
.capa-linha line{stroke:rgba(255,255,255,.22)}
.divisoria .div-meio{margin:auto 0}
.traco{display:block;width:44px;height:2px;background:${colors.laranja};margin:22px 0}
.divisoria h2{font:italic 400 66px/1.1 "${f.titulo}","Iowan Old Style",serif;color:${colors.laranja};max-width:20ch}
.encerramento{padding:72px 96px}
.encerramento .logo{height:18px;width:auto;align-self:flex-start}
.enc-meio{margin:auto 0}
.encerramento h2{font-size:38px;max-width:22ch}
.regua{display:block;width:420px;height:1px;background:${colors.textoSecundario};margin:48px 0 24px}
.encerramento .nome{font-size:18px;font-weight:400;color:${colors.verde}}
.enc-linha{right:0;bottom:0;width:22%;height:40%}
.enc-linha line{stroke:${colors.verde}}
@media print{body{background:none}.pg{margin:0;box-shadow:none}}
</style></head>
<body>
${cover}
${body}
${closingHtml}
</body></html>
`;
}
