// Looks for an app to become a source: first the official MCP registry (only the server of the domain owner),
// then Composio. Also keeps the app logo in the workspace estado/marcas/fontes/ (outside git).
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { erro, gravarAtomico } from '../common/util.mjs';
import { nomeToolkit } from './composio.mjs';
import { arquivoConexao, NOMES_DO_PAINEL, pastaConexoes } from "../common/paths.mjs";
import { buscaPublica } from "../common/public-address.mjs";

const REGISTRO = 'https://registry.modelcontextprotocol.io/v0/servers';
const INTERMEDIARIOS = ['smithery.ai', 'pipeworx.io', 'usefulapi.com', 'mcp.ai', 'composio.dev', 'zapier.com', 'pipedream.com', 'apify.com'];
const limpo = t => String(t ?? '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const sub = (host, dominio) => host === dominio || host.endsWith('.' + dominio);

// "app.linear/linear" -> linear.app: the reverse namespace says who published.
export const dominioDoNome = nome => { const p = String(nome).split('/')[0].split('.'); return p.length >= 2 && !(p[0] === 'io' && p[1] === 'github') ? p.reverse().join('.') : null; };

export function filtrarRegistro(servidores, digitado) {
  const alvo = limpo(digitado), vistos = new Set(), achados = [];
  for (const { server: s } of servidores ?? []) {
    const dominio = dominioDoNome(s?.name);
    if (!alvo || !dominio || vistos.has(s.name) || INTERMEDIARIOS.some(i => sub(dominio, i)) || !limpo(dominio).includes(alvo)) continue;
    const remotos = (s.remotes ?? []).filter(r => ['streamable-http', 'sse'].includes(r?.type) && /^https:\/\//.test(r.url ?? '') && sub(new URL(r.url).hostname, dominio));
    const remoto = remotos.find(r => r.type === 'streamable-http') ?? remotos[0];
    if (!remoto) continue;
    vistos.add(s.name);
    const icone = (s.icons ?? []).find(i => /^https:\/\/.+\.(svg|png)(\?.*)?$/i.test(i?.src ?? '') || /^image\/(svg\+xml|png)$/.test(i?.mimeType ?? ''))?.src;
    const base = dominio.split('.')[0].replace(/[^a-z0-9]/g, '_'), nosso = /^(composio|brain|timesheet|playwright|whatsapp)/.test(base) || NOMES_DO_PAINEL.has(base);
    achados.push({ id: (nosso ? 'app_' : '') + base, nome: s.title ?? dominio.split('.')[0].replace(/^./, c => c.toUpperCase()), url: remoto.url, dominio, ...(icone && /^https:/.test(icone) ? { icone } : {}) });
  }
  return achados.sort((a, b) => (limpo(b.dominio.split('.')[0]) === alvo) - (limpo(a.dominio.split('.')[0]) === alvo))[0] ?? null;
}

const VALIDADE = 7 * 86_400_000, chave = nome => limpo(nome);
const arquivoCache = raiz => arquivoConexao(raiz, 'registro-cache');
const lerCache = raiz => { try { return JSON.parse(readFileSync(arquivoCache(raiz), 'utf8')) ?? {}; } catch { return {}; } };
const gravarCache = (raiz, c) => { try { mkdirSync(pastaConexoes(raiz), { recursive: true }); writeFileSync(arquivoCache(raiz), JSON.stringify(c)); } catch {} };

// The first query of a name takes 10-33 s on the registry server; then ~1 s. A single attempt, 45 s;
// only repeats (once) if the answer arrived with an empty/invalid body, never after timing out.
export async function buscarNoRegistro({ nome, raiz, agora = Date.now, buscar = fetch, pausa = ms => new Promise(ok => setTimeout(ok, ms)) }) {
  const k = chave(nome), cache = raiz ? lerCache(raiz) : {};
  if (cache[k] && agora() - cache[k].em < VALIDADE) return cache[k].resultado;
  for (let i = 0; i < 2; i++) {
    if (i) await pausa(600);
    let j;
    try {
      const r = await buscar(`${REGISTRO}?search=${encodeURIComponent(nome)}&limit=50&version=latest`, { signal: AbortSignal.timeout(45_000) });
      j = JSON.parse(await r.text());
    } catch (e) { if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || !(e instanceof SyntaxError)) break; }
    if (Array.isArray(j?.servers)) {
      const resultado = filtrarRegistro(j.servers, nome);
      if (raiz) gravarCache(raiz, { ...cache, [k]: { em: agora(), resultado } });
      return resultado;
    }
  }
  throw erro(502, 'O catálogo de apps não respondeu agora. Tente de novo em instantes.');
}

const resultadoDe = r => { const t = r?.structuredContent ?? r?.content?.find(c => c.type === 'text')?.text; try { return typeof t === 'string' ? JSON.parse(t) : t; } catch { return null; } };
// Composio has no stable name search: asks by the nickname and accepts only an answer that recognizes it.
export async function buscarNaComposio({ nome, chamar }) {
  const base = String(nome).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  for (const slug of new Set([base.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), base.replace(/[^a-z0-9]/g, '')])) {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(slug)) continue;
    try {
      const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: [{ name: slug, action: 'list' }] });
      const v = resultadoDe(r)?.data?.results?.[slug];
      if (!r?.isError && v && typeof v === 'object' && !v.error && typeof v.status === 'string' && !/not.?found|unknown|invalid/i.test(v.status + (v.message ?? ''))) return { id: slug, nome: nomeToolkit(slug) === slug ? slug.replace(/^./, c => c.toUpperCase()) : nomeToolkit(slug) };
    } catch {}
  }
  return null;
}
const acharRedirect = v => { if (!v || typeof v !== 'object') return null; for (const [k, x] of Object.entries(v)) { if (/^redirect_?url$/i.test(k) && typeof x === 'string' && /^https:\/\//.test(x)) return x; const a = acharRedirect(x); if (a) return a; } return null; };
// `semLogin`: the app only gets in with the person's developer app (semLoginPronto, composio-apps.mjs).
export async function conectarNaComposio({ toolkit, chamar, apelido, semLogin = false }) {
  const r = await chamar('COMPOSIO_MANAGE_CONNECTIONS', { toolkits: [{ name: toolkit, action: 'add', ...(apelido ? { alias: apelido } : {}) }] });
  const url = r?.isError ? null : acharRedirect(resultadoDe(r));
  if (!url && semLogin) throw erro(409, `A Composio não tem o seu app de desenvolvedor do ${nomeToolkit(toolkit)}. Cadastre no painel dela e tente de novo.`);
  if (!url) throw erro(502, 'A Composio não devolveu o endereço de login. Tente de novo.');
  return url;
}

// Logos: the registry one, otherwise the icon of the domain itself. Size limit as in composio.mjs.
export const MAX_BRAND = 200_000;
const TIPOS = [[/^image\/svg\+xml/, 'svg'], [/^image\/png/, 'png'], [/^image\/(x-icon|vnd\.microsoft\.icon)/, 'ico']], EXTENSIONS = TIPOS.map(([, e]) => e);
export const pastaFontes = raiz => join(raiz, 'estado', 'marcas', 'fontes');
const brandFile = (raiz, id, e) => join(pastaFontes(raiz), `${id}.${e}`);
/** The address of the logo. It changes with the image (`v`), because the browser keeps it for a day. */
export function marcaDaFonte(raiz, id) {
  if (!/^[a-z][a-z0-9_]{0,40}$/.test(id)) return undefined;
  for (const e of EXTENSIONS) {
    const s = statSync(brandFile(raiz, id, e), { throwIfNoEntry: false });
    if (s) return `/marcas/fontes/${id}.${e}?v=${Math.trunc(s.mtimeMs).toString(36)}`;
  }
}
export const deleteBrand = (raiz, id) => { for (const e of EXTENSIONS) rmSync(brandFile(raiz, id, e), { force: true }); };
export function saveBrand(raiz, id, { dados, tipo }) {
  const file = brandFile(raiz, id, tipo);
  // The same image keeps its address: writing it again would make every browser fetch it again.
  if (!(existsSync(file) && readFileSync(file).equals(dados))) gravarAtomico(file, dados);
  for (const e of EXTENSIONS) if (e !== tipo) rmSync(brandFile(raiz, id, e), { force: true });
  return marcaDaFonte(raiz, id);
}
/** A body of up to `max` bytes. Past that the download stops, and `whole` is false. */
export async function readUpTo(r, max) {
  if (!r.body) { const data = Buffer.from(await r.arrayBuffer()); return { data, whole: data.length <= max }; }
  const pieces = []; let size = 0;
  for await (const piece of r.body) { pieces.push(piece); size += piece.length; if (size > max) break; }
  return { data: Buffer.concat(pieces).subarray(0, max), whole: size <= max };
}
/** An image of an accepted type and weight: { dados, tipo }, or null. */
export async function fetchBrand(buscar, url, opcoes) {
  const r = await buscar(url, opcoes), tipo = TIPOS.find(([re]) => re.test(r.headers.get('content-type') ?? ''))?.[1];
  if (!r.ok || !tipo) { r.body?.cancel().catch(() => {}); return null; }
  const { data: dados, whole } = await readUpTo(r, MAX_BRAND);
  return whole && dados.length ? { dados, tipo } : null;
}
export async function baixarMarcaFonte({ raiz, id, icone, dominio, buscar: pedir }) {
  if (marcaDaFonte(raiz, id)) return marcaDaFonte(raiz, id);
  const buscar = buscaPublica({ buscar: pedir });
  const candidatos = [icone];
  try {
    const html = (await readUpTo(await buscar(`https://${dominio}/`, { signal: AbortSignal.timeout(5000) }), 500_000)).data.toString();
    const href = /<link[^<>]+rel=["'](?:shortcut )?icon["'][^<>]*>/i.exec(html)?.[0].match(/href=["']([^"']+)["']/i)?.[1];
    if (href) candidatos.push(new URL(href, `https://${dominio}/`).href);
  } catch {}
  candidatos.push(`https://${dominio}/favicon.ico`);
  for (const url of candidatos.filter(u => typeof u === 'string' && /^https:\/\//.test(u))) {
    try {
      const marca = await fetchBrand(buscar, url, { signal: AbortSignal.timeout(5000) });
      if (marca) return saveBrand(raiz, id, marca);
    } catch {}
  }
}
