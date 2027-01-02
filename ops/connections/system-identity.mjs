// Who is the system behind an address: the name and the logo it gives on its MCP (`serverInfo`) or on its site.
// Everything here was written by someone outside: a name leaves as clean text, an image within the limits of source-search.mjs, and only
// public addresses are read, even when the address the owner typed is on their own network.
import { buscaPublica } from '../common/public-address.mjs';
import { ehObjeto } from '../common/util.mjs';
import { MAX_BRAND, fetchBrand, marcaDaFonte, readUpTo, saveBrand } from './source-search.mjs';
import { cleanName } from './system-name.mjs';

const MAX_PAGE = 500_000, MAX_ICONS = 20, VECTOR = 1e9;

// What a page is called when nobody named the system: a login, an error, a template.
const GENERIC = /^(log ?-?in|log ?-?on|sign ?-?(in|up)|entrar|acess(ar|o)|autentica(r|ção)|autorizar|authorize|iniciar sess[ãa]o|home|in[íi]cio|index|dashboard|painel|welcome|bem[- ]vindo|document|untitled|sem título|app|(loading|carregando|redirecting|redirecionando|just a moment|aguarde)\b.*|(erro?r?|http)?[ :-]*[45]\d\d\b.*|erro|error|(page |página )?(not found|não encontrada)|access denied|acesso negado|forbidden|unauthorized|(vite|react|next|create|nuxt|angular)\b.*\b(app|react|vue|svelte|ts|sample))$/i;
// "Entrar | Almoxa" is Almoxa: the parts that name nothing go out.
function siteName(text) {
  const name = cleanName(text, 200), parts = name.split(/ [|·•–—-] /), real = parts.filter((p) => !GENERIC.test(p.trim()));
  return cleanName(real.length === parts.length ? name : real.join(' - '));
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,4}));/gi, (all, dec, hex, word) => {
  const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
  return code === null ? ENTITIES[word.toLowerCase()] ?? all : code <= 0x10FFFF ? String.fromCodePoint(code) : '';
});
// These expressions read a page that may be made to be slow: each one stops at the next "<" or at a fixed size.
const tagsOf = (html, tag) => [...html.matchAll(new RegExp(`<${tag}\\s([^<>]{1,4000})`, 'gi'))].map(([, inside]) => Object.fromEntries(
  [...inside.matchAll(/(?<![a-z:-])([a-z:-]{1,20})\s{0,5}=\s{0,5}(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gi)].map(([, name, a, b, c]) => [name.toLowerCase(), decode(a ?? b ?? c)])));

const related = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

// The width, read from the file itself: who sends it may say anything about it. 0 when it is not an image.
function widthOf({ dados, tipo }) {
  if (tipo === 'svg') return /<svg[\s>]/i.test(dados.toString('utf8')) ? VECTOR : 0;
  if (dados.length >= 24 && dados.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return dados.readUInt32BE(16);
  if (dados.length < 22 || dados.readUInt32LE(0) !== 0x10000) return 0;
  const count = Math.min(dados.readUInt16LE(4), Math.floor((dados.length - 6) / 16));
  return Math.max(0, ...Array.from({ length: count }, (_, i) => dados[6 + 16 * i] || 256));
}
const biggest = (images) => images.toSorted((a, b) => b.width - a.width)[0];

// Puts in `images` each one that could be read. `get`: the guarded fetch.
const download = (icons, { base, get, signal, images }) => Promise.all([...new Set(icons)].slice(0, MAX_ICONS).map(async (src) => {
  try {
    if (typeof src !== 'string' || src.length > MAX_BRAND * 3 + 100) return;
    const url = new URL(src, base), image = await fetchBrand(url.protocol === 'data:' ? fetch : get, url.href, { signal }), width = image ? widthOf(image) : 0;
    if (width) images.push({ ...image, width });
  } catch { /* without this one */ }
}));

// Fills `site`, { nome, images }, as the answers arrive: whoever waits takes what is there when the time is over.
async function readSite(home, { buscar, signal }, site) {
  let at = new URL(home);
  // Sent to another site (an identity provider, a parking page), it is no longer this system that is talking.
  const here = buscaPublica({ buscar, soHttps: true, allow: (u) => related(u.hostname, new URL(home).hostname) && Boolean(at = u) });
  const get = buscaPublica({ buscar, soHttps: true }), images = site.images;
  let html = '';
  try {
    const r = await here(home, { headers: { accept: 'text/html' }, signal }), type = r.headers.get('content-type') ?? '';
    if (r.ok && /^(text\/html|application\/xhtml)/i.test(type)) html = new TextDecoder(/charset="?([\w-]+)/i.exec(type)?.[1]).decode((await readUpTo(r, MAX_PAGE)).data);
    else r.body?.cancel().catch(() => {});
  } catch { /* no page: there may still be an icon */ }
  const base = at, links = tagsOf(html, 'link').filter((l) => l.href && l.rel), metas = tagsOf(html, 'meta');
  const meta = (name) => metas.find((m) => (m.property ?? m.name)?.toLowerCase() === name)?.content;
  const title = /<title(?:\s[^<>]{0,500})?>([^<]{0,2000})/i.exec(html)?.[1];
  site.nome = [meta('og:site_name'), meta('application-name'), decode(title ?? '')].map(siteName).find(Boolean) ?? null;
  async function readManifest() {
    const href = links.find((l) => /^manifest$/i.test(l.rel))?.href;
    if (!href) return;
    try {
      const address = new URL(href, base), r = await get(address.href, { signal });
      const { data, whole } = await readUpTo(r, MAX_PAGE), manifest = r.ok && whole ? JSON.parse(data) : null;
      if (!ehObjeto(manifest)) return;
      site.nome = [manifest.name, manifest.short_name].map(siteName).find(Boolean) ?? site.nome;
      await download((Array.isArray(manifest.icons) ? manifest.icons : []).filter((i) => i?.purpose !== 'monochrome').map((i) => i?.src), { base: address, get, signal, images });
    } catch { /* without the manifest */ }
  }
  await Promise.all([
    readManifest(),
    download(links.filter((l) => /(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/i.test(l.rel)).map((l) => l.href), { base, get, signal, images }),
    download(['/favicon.ico'], { base: home, get: here, signal, images }),
  ]);
}

/**
 * { nome, marca }, each one null when nobody says it. Never throws; past `prazoMs`, it gives what it has by then. The image is saved.
 * `loginPage`: where the person signs in, only when the MCP's own address says so (descobrir). `siteName`: the name already read from the site.
 * `isWanted()`: asked right before saving the image; the system may have been disconnected meanwhile.
 */
export async function findIdentity({ raiz, id, url, loginPage, serverInfo, siteName: known, buscar, prazoMs = 2000, isWanted = () => true }) {
  const info = ehObjeto(serverInfo) ? serverInfo : {}, title = cleanName(info.title), had = marcaDaFonte(raiz, id);
  const stop = new AbortController(), signal = stop.signal, own = [], sites = [];
  // The logo is always on a white square: the version made for a dark background would vanish.
  const icons = (Array.isArray(info.icons) ? info.icons : []).filter((i) => i?.theme !== 'dark' && /^(https|data):/i.test(i?.src));
  const work = [download(icons.map((i) => i.src), { get: buscaPublica({ buscar, soHttps: true }), signal, images: own })];
  if (!(title || known) || !had) {
    for (const home of new Set([url, loginPage].filter(Boolean).map((u) => new URL('/', u).href))) {
      const site = { nome: null, images: [] };
      sites.push(site); work.push(readSite(home, { buscar, signal }, site));
    }
  }
  let clock;
  await Promise.race([Promise.allSettled(work), new Promise((ok) => { clock = setTimeout(ok, prazoMs); })]);
  clearTimeout(clock); stop.abort();
  const image = biggest(own) ?? (had ? null : sites.map((s) => biggest(s.images)).find(Boolean));
  try { if (image && isWanted()) saveBrand(raiz, id, image); } catch (e) { console.error(`Painel: a logo de ${id} não foi gravada: ${e.message}`); }
  return { nome: title || known || sites.find((s) => s.nome)?.nome || cleanName(info.name) || null, marca: marcaDaFonte(raiz, id) ?? null };
}
