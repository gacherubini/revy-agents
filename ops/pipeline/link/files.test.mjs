// The card's files between the two computers, over the real link, cut midway.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { atPlace, criarCard } from "../cards.mjs";
import { pastaDeTrabalho } from "../folder.mjs";
import { comBanco } from "../../tests/pipeline-fixture.mjs";
import { createComputers } from "./computers.mjs";
import { MAX_FILE, filesOf, homeFiles, safePath, serverFiles } from "./files.mjs";
import { connectHome } from "./home.mjs";
import { LINK_VERSION } from "./operations.mjs";
import { createLink } from "./server.mjs";

async function pair(t, banco, { cut = () => null } = {}) {
  const [there, here] = ["server", "home"].map((n) => mkdtempSync(join(tmpdir(), `files-${n}-`))), computers = createComputers({ banco });
  const { id, key } = await computers.connect({ ticket: computers.newTicket(), name: "Mac", platform: "darwin", version: LINK_VERSION });
  const files = serverFiles({ raiz: there, banco }), link = createLink({ banco, computers, services: files.services, files }), server = createServer((q, r) => link.handle(q, r));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  let n = 0;
  const home = connectHome({ url: `http://127.0.0.1:${server.address().port}`, key, retryMs: () => 5, fetch: async (url, o) => {
    const how = cut(++n, new URL(url), o); if (how === "before") throw new TypeError("fetch failed");
    const r = await fetch(url, o); if (how === "after") { await r.arrayBuffer(); throw new TypeError("terminated"); } return r; } });
  t.after(async () => { home.close(); link.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); });
  const card = await criarCard(atPlace(banco, id), { agente: "dev", pessoa: "ana", titulo: "x", pedido: "x", conversa: randomUUID() }), errors = [];
  const at = (raiz) => (path, content) => { const p = join(pastaDeTrabalho(raiz, card.numero), path); if (content === undefined) return existsSync(p) ? readFileSync(p, "utf8") : null; mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, content); return p; };
  return { id, card: card.numero, home, there: at(there), here: at(here), raiz: { there, here }, errors, sync: homeFiles({ raiz: here, link: home, onError: (e) => errors.push(e) }) };
}

test("only plain files of the card's folder have a name that crosses", () => {
  for (const p of ["spec.md", "anexos/tela 1.png", "prints/a/b.png", "vídeos/é.mp4"]) assert.ok(safePath(p), p);
  for (const p of ["", "/etc/x", "../x", "a/../../x", "a//b", "a\\b", "C:\\x", ".env", "a/.git/config", "navegador-perfil/x", "skills-do-motor/a", "x.part", "nul", "con.txt", "a:b", "a\n", "a/b/c/d/e", "x ", "x.", null, 3]) assert.equal(safePath(p), null, String(p));
});

comBanco("what a stage writes goes up, and what the person attached comes down", async (t, banco) => {
  const p = await pair(t, banco), large = randomBytes(9 * 1024 * 1024 + 17).toString("latin1");
  p.here("spec.md", "plan"); p.here("prints/a.png", "png"); p.here("videos/v.mp4", large); p.here("vazio.md", ""); p.here(".env", "no"); p.here("navegador-perfil/x", "no");
  await p.sync.up(p.card);
  assert.equal(p.there("videos/v.mp4"), null, "a large one does not hold the others");
  await p.sync.up(p.card, { large: true });
  assert.deepEqual(filesOf(p.raiz.there, p.card).map((f) => f.path), ["prints/a.png", "spec.md", "vazio.md", "videos/v.mp4"]);
  assert.equal(p.there("videos/v.mp4"), large);
  p.there("anexos/tela.png", "attached"); p.there("spec.md", "changed by the owner");
  await p.sync.down(p.card);
  assert.deepEqual([p.here("anexos/tela.png"), p.here("spec.md"), p.errors], ["attached", "changed by the owner", []]);
  rmSync(p.here("prints/a.png", "x")); await p.sync.up(p.card);
  assert.equal(p.there("prints/a.png"), null, "removed at home, removed there");
});

comBanco("both sides changed: home's stays and the server's is kept beside it", async (t, banco) => {
  const p = await pair(t, banco);
  p.here("decisoes.md", "one"); await p.sync.up(p.card);
  p.here("decisoes.md", "home"); p.there("decisoes.md", "server");
  await p.sync.down(p.card);
  assert.equal(p.here("decisoes.md"), "home");
  await p.sync.up(p.card); await p.sync.down(p.card);
  assert.deepEqual([p.there("decisoes.md"), p.there("decisoes.md.server"), p.here("decisoes.md.server")], ["home", "server", "server"]);
});

comBanco("cut in the middle of a large file: it continues, and arrives whole", async (t, banco) => {
  let puts = 0;
  const p = await pair(t, banco, { cut: (n, url, o) => (o.method === "PUT" ? (++puts % 3 === 1 ? "after" : puts % 3 === 2 ? "before" : null) : null) }), large = randomBytes(10 * 1024 * 1024).toString("latin1");
  p.here("videos/v.mp4", large); await p.sync.up(p.card, { large: true });
  assert.equal(p.there("videos/v.mp4"), large);
  assert.deepEqual(readdirSync(join(pastaDeTrabalho(p.raiz.there, p.card), "videos")), ["v.mp4"], "no half file left");
});

comBanco("a file of another card, of another computer, or through a link is refused", async (t, banco) => {
  const p = await pair(t, banco), other = await criarCard(banco, { agente: "dev", pessoa: "ana", titulo: "x", pedido: "x", conversa: randomUUID() });
  const ask = (q, o) => p.home.request(`/link/file?${new URLSearchParams(q)}`, o);
  writeFileSync(join(pastaDeTrabalho(p.raiz.there, other.numero), "spec.md"), "not yours");
  for (const card of [other.numero, 0, -1, "1/../2", ""]) await assert.rejects(ask({ card, path: "spec.md" }), (e) => [400, 404].includes(e.status), String(card));
  await assert.rejects(p.home.ask("files.list", [other.numero]), (e) => e.status === 404);
  await assert.rejects(p.home.ask("files.remove", [other.numero, "spec.md", "x"]), (e) => e.status === 404);
  for (const path of ["../../config/cliente.json", ".env", "/etc/passwd"]) await assert.rejects(ask({ card: p.card, path }), (e) => e.status === 400, path);
  const outside = mkdtempSync(join(tmpdir(), "files-out-")), hash = "a".repeat(64); writeFileSync(join(outside, "secret"), "secret");
  p.there("spec.md", "x"); symlinkSync(outside, join(pastaDeTrabalho(p.raiz.there, p.card), "anexos"));
  await assert.rejects(ask({ card: p.card, path: "anexos/secret" }), (e) => e.status === 400);
  await assert.rejects(ask({ card: p.card, path: "anexos/new", hash, at: 0, size: 1 }, { method: "PUT", body: "x" }), (e) => e.status === 400);
  assert.deepEqual([readdirSync(outside), Object.keys(await p.home.ask("files.list", [p.card]))], [["secret"], ["spec.md"]]);
  await assert.rejects(ask({ card: p.card, path: "big", hash, at: 0, size: MAX_FILE + 1 }, { method: "PUT", body: "x" }), (e) => e.status === 400);
});
