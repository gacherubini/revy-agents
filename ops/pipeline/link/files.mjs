// A card's folder on both sides. Home writes the plan, reports, screenshots and videos, and sends each one up before the card says it exists; the attachments and
// what the owner changed come down before a stage. Each side keeps the hash of what both last had: when only one changed, it is copied; when both did, home's stays,
// and the server's is kept beside it as `<name>.server`. The code never comes up.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, openSync, closeSync, readdirSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { pastaEsteira } from "../../common/paths.mjs";
import { gravarAtomico, lerJson } from "../../common/util.mjs";
import { atPlace, lerCard } from "../cards.mjs";

export const MAX_FILE = 200 * 1024 * 1024, PART = 4 * 1024 * 1024;
const LARGE = 8 * 1024 * 1024;
const MAX_FILES = 2000, MAX_DEPTH = 4;
// Of this computer only: the test browser's profile, the engine's skills, and what is being written now.
const LOCAL = new Set(["navegador-perfil", "skills-do-motor", "node_modules"]);
const SEGMENT = /^[^\p{C}<>:"/\\|?*.][^\p{C}<>:"/\\|?*]*$/u, PARTIAL = /\.(tmp|part)$/i;
const refuse = (status, message) => Object.assign(new Error(message), { status });

/** The segments of a path of the card's folder, or null: relative, with "/", nothing hidden, no reserved name. */
export function safePath(path) {
  const parts = typeof path === "string" && path.length <= 300 ? path.split("/") : [];
  const fine = parts.length && parts.length <= MAX_DEPTH && !LOCAL.has(parts[0]) && !PARTIAL.test(path) && parts.every((p) => SEGMENT.test(p) && !/[ .]$/.test(p) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p));
  return fine ? parts : null;
}
const folderOf = (raiz, card) => { if (!Number.isSafeInteger(card) || card <= 0) throw refuse(400, "not a card"); return join(pastaEsteira(raiz), String(card)); };
// Where the file is, or would be. A symbolic link anywhere on the way is refused: it could lead outside the folder.
function placeOf(raiz, card, path) {
  const parts = safePath(path), base = folderOf(raiz, card);
  if (!parts) throw refuse(400, "not a file of a card");
  for (let i = 0, at = base; i <= parts.length; at = join(at, parts[i++] ?? "")) {
    const s = lstatSync(at, { throwIfNoEntry: false });
    if (s?.isSymbolicLink()) throw refuse(400, "not a file of a card");
    if (i === parts.length) return at;
  }
}
const hashes = new Map(); // path -> { mtime, size, hash }
export async function hashFile(path) {
  const { mtimeMs: mtime, size } = statSync(path), known = hashes.get(path);
  if (known?.mtime === mtime && known.size === size) return known.hash;
  const h = createHash("sha256");
  await pipeline(createReadStream(path), h);
  const hash = h.digest("hex");
  hashes.delete(path); hashes.set(path, { mtime, size, hash });
  if (hashes.size > 5000) hashes.delete(hashes.keys().next().value);
  return hash;
}
/** The card's files: [{ path, size }]. Links, hidden and too large ones stay out. */
export function filesOf(raiz, card) {
  const base = folderOf(raiz, card), found = [];
  const walk = (folder, before) => {
    let list = [];
    try { list = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const e of list.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = before ? `${before}/${e.name}` : e.name;
      if (found.length >= MAX_FILES || !safePath(path)) continue;
      if (e.isDirectory()) walk(join(folder, e.name), path);
      else if (e.isFile()) { const { size } = statSync(join(folder, e.name), { throwIfNoEntry: false }) ?? {}; if (size <= MAX_FILE) found.push({ path, size }); }
    }
  };
  if (!lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()) walk(base, "");
  return found;
}
const manifest = async (raiz, card) => Object.fromEntries((await Promise.all(filesOf(raiz, card).map(async ({ path }) => [path, await hashFile(join(folderOf(raiz, card), path)).catch(() => null)]))).filter(([, h]) => h));

// ---- the server's side
export function serverFiles({ raiz, banco }) {
  const turns = new Map();
  // One write at a time per card: a repeated part must not mix with the one still being written.
  const inTurn = (card, fn) => { const p = (turns.get(card) ?? Promise.resolve()).then(fn, fn); const kept = p.catch(() => {}); turns.set(card, kept); kept.then(() => { if (turns.get(card) === kept) turns.delete(card); }); return p; };
  async function mine(computer, card) {
    const c = Number.isSafeInteger(card) && card > 0 ? await lerCard(atPlace(banco, computer.id), card) : null;
    if (c?.computer !== computer.id) throw refuse(404, "this card does not run here");
  }
  async function put(card, path, { hash, was, at, size }, body) {
    const target = placeOf(raiz, card, path), part = `${target}.${hash.slice(0, 16)}.part`;
    const now = existsSync(target) ? await hashFile(target) : null;
    if (now === hash) { rmSync(part, { force: true }); return { done: true }; }
    mkdirSync(join(target, ".."), { recursive: true });
    const has = statSync(part, { throwIfNoEntry: false })?.size ?? 0;
    // Home asks where to continue: the answer to the last part may have been lost.
    if (at !== has) return { at: has };
    if (at === 0) await writeFile(part, body); else await appendFile(part, body);
    if (at + body.length < size) return { at: at + body.length };
    if (at + body.length !== size || (await hashFile(part)) !== hash) { rmSync(part, { force: true }); return { at: 0 }; }
    if (now !== null && now !== was) renameSync(target, `${target}.server`);
    renameSync(part, target);
    return { done: true };
  }
  return {
    services: {
      "files.list": async (c, card) => { await mine(c, card); return manifest(raiz, card); },
      "files.remove": async (c, card, path, was) => { await mine(c, card); const p = placeOf(raiz, card, path); if (existsSync(p) && (await hashFile(p)) === was) rmSync(p); return null; },
    },
    async handle(computer, request, response, url) {
      const card = Number(url.searchParams.get("card")), path = url.searchParams.get("path");
      await mine(computer, card);
      const target = placeOf(raiz, card, path);
      if (request.method === "GET") {
        const s = statSync(target, { throwIfNoEntry: false });
        if (!s?.isFile() || s.size > MAX_FILE) throw refuse(404, "not found");
        response.writeHead(200, { "content-type": "application/octet-stream", "content-length": s.size, "cache-control": "no-store" });
        await pipeline(createReadStream(target), response);
        return;
      }
      const hash = url.searchParams.get("hash") ?? "", at = Number(url.searchParams.get("at")), size = Number(url.searchParams.get("size")), parts = [];
      if (!/^[0-9a-f]{64}$/.test(hash) || ![at, size].every((n) => Number.isSafeInteger(n) && n >= 0) || size > MAX_FILE || at > size) throw refuse(400, "malformed");
      let got = 0;
      for await (const p of request) { if ((got += p.length) > PART) throw refuse(413, "too large"); parts.push(p); }
      const answer = await inTurn(card, () => put(card, path, { hash, was: url.searchParams.get("was"), at, size }, Buffer.concat(parts)));
      response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(answer));
    },
  };
}

// ---- home's side. `link`: home.mjs ({ ask, request }).
export function homeFiles({ raiz, link, onError = () => {} }) {
  const turns = new Map(), stateFile = (card) => join(raiz, "estado", "link", "files", `${card}.json`), bases = new Map();
  const both = (card) => bases.get(card) ?? bases.set(card, lerJson(stateFile(card), {})).get(card);
  const inTurn = (card, fn) => { const p = (turns.get(card) ?? Promise.resolve()).then(fn, fn); const kept = p.catch(() => {}); turns.set(card, kept); kept.then(() => { if (turns.get(card) === kept) turns.delete(card); }); return p; };
  const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
  async function send(card, path, hash, was) {
    const from = placeOf(raiz, card, path), { size } = statSync(from), buffer = Buffer.alloc(Math.min(PART, size) || 1);
    for (let at = 0, tries = 0; ;) {
      const fd = openSync(from, "r"); let n;
      try { n = readSync(fd, buffer, 0, buffer.length, at); } finally { closeSync(fd); }
      const r = await link.request(`/link/file?${query({ card, path, hash, was, at, size })}`, { method: "PUT", body: buffer.subarray(0, n), headers: { "content-type": "application/octet-stream" } });
      if (r.done) return;
      // The file changed while it went up, or the server lost its part: from the start, a few times.
      if (r.at <= at && ++tries > 5) throw new Error(`could not send ${path}`);
      at = r.at;
    }
  }
  // Only what changed since the last time: cheap enough to run before each thing the card says. The large ones (videos) go in a turn of their own (`large`), so
  // nobody waits for them.
  const up = (card, { large = false } = {}) => inTurn(large ? `${card} large` : card, async () => {
    const base = both(card), size = new Map(filesOf(raiz, card).map((f) => [f.path, f.size])), now = await manifest(raiz, card);
    let changed = false;
    for (const [path, hash] of Object.entries(now)) {
      if (base[path] === hash || large !== size.get(path) > LARGE) continue;
      try { await send(card, path, hash, base[path]); base[path] = hash; changed = true; }
      catch (e) { if (e?.status === 503 || e?.status === 401) throw e; onError(e); }
    }
    for (const path of Object.keys(base)) if (!now[path] && safePath(path) && !existsSync(join(folderOf(raiz, card), path))) { await link.ask("files.remove", [card, path, base[path]]); delete base[path]; changed = true; }
    if (changed) gravarAtomico(stateFile(card), JSON.stringify(base));
  });
  const down = (card) => inTurn(card, async () => {
    const base = both(card), there = await link.ask("files.list", [card]), now = await manifest(raiz, card);
    let changed = false;
    for (const [path, hash] of Object.entries(there)) {
      if (now[path] === hash) { if (base[path] !== hash) { base[path] = hash; changed = true; } continue; }
      // Removed or changed here: `up` settles it. Never over what a stage wrote.
      if (hash === base[path] || (now[path] && now[path] !== base[path])) continue;
      const target = placeOf(raiz, card, path), part = `${target}.${hash.slice(0, 16)}.part`;
      try {
        const r = await link.request(`/link/file?${query({ card, path })}`, { raw: true, timeout: 600_000 });
        mkdirSync(join(target, ".."), { recursive: true });
        await pipeline(r.body, createWriteStream(part));
        if ((await hashFile(part)) !== hash) throw new Error(`${path} came different`);
        renameSync(part, target); base[path] = hash; changed = true;
      } catch (e) { rmSync(part, { force: true }); if (e?.status === 503 || e?.status === 401) throw e; onError(e); }
    }
    if (changed) gravarAtomico(stateFile(card), JSON.stringify(base));
  });
  return { up, down, forget(card) { bases.delete(card); rmSync(stateFile(card), { force: true }); } };
}
