import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, truncateSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apagarObjeto, assinar, checkCloud, configDaNuvem, enviarArquivo, listarObjetos, podarNuvem, uploadTimeLimit } from "./cloud.mjs";

const VAZIO = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const CHAVES = { chave: "AKIAIOSFODNN7EXAMPLE", segredo: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", regiao: "us-east-1" };
const QUANDO = Date.parse("2013-05-24T00:00:00Z");

// AWS documentation examples ("Signature Calculations for the Authorization Header", S3).
test("signs like AWS examples: GET with Range and listing with query", () => {
  const get = assinar({ ...CHAVES, metodo: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"), cabecalhos: { range: "bytes=0-9" }, hashCorpo: VAZIO, agora: QUANDO });
  assert.match(get.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  const lista = assinar({ ...CHAVES, metodo: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J"), hashCorpo: VAZIO, agora: QUANDO });
  assert.match(lista.authorization, /Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/);
  assert.equal(get["x-amz-date"], "20130524T000000Z");
});

test("config from environment: without four variables null, default region auto, endpoint without trailing slash", () => {
  assert.equal(configDaNuvem({}), null);
  assert.equal(configDaNuvem({ BACKUP_S3_ENDPOINT: "https://x", BACKUP_S3_BUCKET: "b", BACKUP_S3_CHAVE: "k" }), null);
  assert.deepEqual(configDaNuvem({ BACKUP_S3_ENDPOINT: " https://fly.storage.tigris.dev/ ", BACKUP_S3_BUCKET: "brain-backup", BACKUP_S3_CHAVE: "k", BACKUP_S3_SEGREDO: "s" }), {
    endpoint: "https://fly.storage.tigris.dev", bucket: "brain-backup", chave: "k", segredo: "s", regiao: "auto",
  });
  assert.equal(configDaNuvem({ BACKUP_S3_ENDPOINT: "http://x", BACKUP_S3_BUCKET: "b", BACKUP_S3_CHAVE: "k", BACKUP_S3_SEGREDO: "s" }), null, "só https");
});

const CFG = { endpoint: "https://s3.exemplo", bucket: "brain-backup", chave: "k", segredo: "s", regiao: "auto" };

// A fake in-memory S3: PUT stores, HEAD says size, GET lists, DELETE erases.
function s3Falso({ falharPut = false, tamanhoErrado = false } = {}) {
  const objetos = new Map();
  const pedidos = [];
  const buscar = async (url, op) => {
    const u = new URL(url);
    pedidos.push({ metodo: op.method, caminho: u.pathname, query: u.search, auth: op.headers.authorization });
    const chave = decodeURIComponent(u.pathname.split("/").slice(2).join("/"));
    if (op.method === "PUT") {
      if (falharPut) return new Response("<Error/>", { status: 403 });
      objetos.set(chave, Buffer.from(await new Response(op.body).arrayBuffer()));
      return new Response("", { status: 200 });
    }
    if (op.method === "HEAD") return objetos.has(chave) ? new Response(null, { status: 200, headers: { "content-length": String(objetos.get(chave).length + (tamanhoErrado ? 1 : 0)) } }) : new Response(null, { status: 404 });
    if (op.method === "DELETE") { objetos.delete(chave); return new Response(null, { status: 204 }); }
    const prefixo = u.searchParams.get("prefix") ?? "";
    const chaves = [...objetos.keys()].filter((k) => k.startsWith(prefixo)).map((k) => `<Contents><Key>${k}</Key></Contents>`).join("");
    return new Response(`<ListBucketResult>${chaves}</ListBucketResult>`, { status: 200 });
  };
  return { objetos, pedidos, buscar };
}

test("uploads file with its name, signed, and checks size that landed", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "nuvem-"));
  const arquivo = join(pasta, "openclaw-vanusa-2026-10-26.tgz");
  writeFileSync(arquivo, "conteudo-do-backup");
  const s3 = s3Falso();
  const r = await enviarArquivo(CFG, arquivo, { buscar: s3.buscar });
  assert.deepEqual(r, { chave: "openclaw-vanusa-2026-10-26.tgz", bytes: 18 });
  assert.equal(s3.objetos.get("openclaw-vanusa-2026-10-26.tgz").toString(), "conteudo-do-backup");
  assert.deepEqual(s3.pedidos.map((p) => [p.metodo, p.caminho]), [["PUT", "/brain-backup/openclaw-vanusa-2026-10-26.tgz"], ["HEAD", "/brain-backup/openclaw-vanusa-2026-10-26.tgz"]]);
  assert.ok(s3.pedidos.every((p) => p.auth.startsWith("AWS4-HMAC-SHA256 Credential=k/")));
});

// S3 refuses a chunked upload, so the size has to go in the header. A real server, because the fake never sees what fetch writes.
test("upload streams the file with its size in Content-Length, never chunked, and holds little of it in memory", async (t) => {
  const arquivo = join(mkdtempSync(join(tmpdir(), "nuvem-")), "openclaw-2026-10-26.tgz.gbb"), size = 200 * 1024 * 1024;
  writeFileSync(arquivo, "");
  truncateSync(arquivo, size);
  let put, received = 0, peak = 0;
  const before = process.memoryUsage().external;
  const server = createServer((req, res) => {
    if (req.method === "HEAD") return res.writeHead(200, { "content-length": received }).end();
    put = req.headers;
    req.on("data", (d) => { received += d.length; peak = Math.max(peak, process.memoryUsage().external - before); }).on("end", () => res.end());
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const r = await enviarArquivo({ ...CFG, endpoint: `http://127.0.0.1:${server.address().port}` }, arquivo);
  assert.equal(r.bytes, size);
  assert.equal(received, size);
  assert.equal(put["content-length"], String(size));
  assert.equal(put["transfer-encoding"], undefined);
  assert.ok(peak < size / 2, `${Math.round(peak / 2 ** 20)} MB held`);
});

test("upload time limit grows with the size and leaves 20 of the daily copy's 60 minutes; the other requests get 1 minute", async (t) => {
  const MIN = 60_000, MB = 1e6;
  assert.equal(uploadTimeLimit(0), 10 * MIN);
  assert.equal(uploadTimeLimit(300 * MB), 20 * MIN);
  assert.equal(uploadTimeLimit(900 * MB), 40 * MIN);
  assert.equal(uploadTimeLimit(5000 * MB), 40 * MIN);
  // What each request really gets.
  const arquivo = join(mkdtempSync(join(tmpdir(), "nuvem-")), "openclaw-2026-10-26.tgz.gbb");
  writeFileSync(arquivo, "");
  truncateSync(arquivo, 30 * MB);
  const limits = t.mock.method(AbortSignal, "timeout");
  await enviarArquivo(CFG, arquivo, { buscar: s3Falso().buscar });
  assert.deepEqual(limits.mock.calls.map((c) => c.arguments[0]), [11 * MIN, MIN]);
});

test("refused upload or different size becomes failure with fixed cause, no secret in message", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "nuvem-"));
  const arquivo = join(pasta, "openclaw-vanusa-2026-10-26.tgz");
  writeFileSync(arquivo, "x");
  await assert.rejects(enviarArquivo({ ...CFG, segredo: "SEGREDO" }, arquivo, { buscar: s3Falso({ falharPut: true }).buscar }), (e) => e.causaFixa && e.message === "envio para a nuvem recusado (HTTP 403)" && !/SEGREDO/.test(e.message));
  await assert.rejects(enviarArquivo(CFG, arquivo, { buscar: s3Falso({ tamanhoErrado: true }).buscar }), { message: "o arquivo na nuvem não tem o tamanho do local" });
  await assert.rejects(enviarArquivo(CFG, arquivo, { buscar: async () => { throw new Error("ENOTFOUND s3.exemplo"); } }), { message: "nuvem fora do alcance" });
});

test("listar returns prefix keys; podar deletes only oldest beyond those kept", async () => {
  const s3 = s3Falso();
  for (const d of ["2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23"]) s3.objetos.set(`openclaw-vanusa-${d}.tgz`, Buffer.from("x"));
  s3.objetos.set("openclaw-outro-2026-10-01.tgz", Buffer.from("x"));
  s3.objetos.set("openclaw-vanusa-nota.txt", Buffer.from("x"));
  assert.equal((await listarObjetos(CFG, "openclaw-vanusa-", { buscar: s3.buscar })).length, 5);
  const removidos = await podarNuvem(CFG, "vanusa", 2, { buscar: s3.buscar });
  assert.equal(removidos, 2);
  assert.deepEqual([...s3.objetos.keys()].sort(), ["openclaw-outro-2026-10-01.tgz", "openclaw-vanusa-2026-10-22.tgz", "openclaw-vanusa-2026-10-23.tgz", "openclaw-vanusa-nota.txt"]);
  await apagarObjeto(CFG, "nao-existe.tgz", { buscar: s3.buscar });
});

test("podar recognizes encrypted backup (.tgz.gbb) along old .tgz", async () => {
  const s3 = s3Falso();
  for (const n of ["2026-10-20.tgz", "2026-10-21.tgz.gbb", "2026-10-22.tgz.gbb", "2026-10-23.tgz.gbb"]) s3.objetos.set(`openclaw-vanusa-${n}`, Buffer.from("x"));
  assert.equal(await podarNuvem(CFG, "vanusa", 2, { buscar: s3.buscar }), 2);
  assert.deepEqual([...s3.objetos.keys()].sort(), ["openclaw-vanusa-2026-10-22.tgz.gbb", "openclaw-vanusa-2026-10-23.tgz.gbb"]);
});

test("podar with default (empty) profile finds openclaw-AAAA-MM-DD, without double dash", async () => {
  const s3 = s3Falso();
  for (const n of ["2026-10-20.tgz", "2026-10-21.tgz.gbb", "2026-10-22.tgz.gbb", "2026-10-23.tgz.gbb"]) s3.objetos.set(`openclaw-${n}`, Buffer.from("x"));
  s3.objetos.set("openclaw-vanusa-2026-10-01.tgz.gbb", Buffer.from("x"));
  assert.equal(await podarNuvem(CFG, "", 2, { buscar: s3.buscar }), 2);
  assert.deepEqual([...s3.objetos.keys()].sort(), ["openclaw-2026-10-22.tgz.gbb", "openclaw-2026-10-23.tgz.gbb", "openclaw-vanusa-2026-10-01.tgz.gbb"]);
});

test("podar counts days: every copy of the newest days stays, old names without time included, other files and profiles untouched", async () => {
  const ours = (prefix) => ["2026-10-20.tgz.gbb", "2026-10-21-023000.tgz.gbb", "2026-10-21-180000.tgz.gbb", "2026-10-22.tgz.gbb", "2026-10-22-091500.tgz.gbb", "2026-10-23-023000.tgz.gbb", "2026-10-23-023100.tgz.gbb", "2026-10-23-235959.tgz.gbb"].map((n) => prefix + n);
  const others = ["openclaw-notes.txt", "openclaw-2026-10-01-old.tgz.gbb", "openclaw-other-notes.txt", "photos-2026-10-01.tgz.gbb"];
  for (const [profile, prefix, neighbour] of [["", "openclaw-", "openclaw-other-"], ["other", "openclaw-other-", "openclaw-"]]) {
    const s3 = s3Falso();
    for (const k of [...ours(prefix), ...ours(neighbour), ...others]) s3.objetos.set(k, Buffer.from("x"));
    assert.equal(await podarNuvem(CFG, profile, 2, { buscar: s3.buscar }), 3);
    assert.deepEqual([...s3.objetos.keys()].sort(), [...ours(prefix).slice(3), ...ours(neighbour), ...others].sort());
  }
});

// What each service answers, by the code in its XML (AWS S3, R2 and B2 error lists).
const refusal = (status, code) => new Response(code ? `<?xml version="1.0"?><Error><Code>${code}</Code><Message>SECRET-MESSAGE</Message></Error>` : null, { status });

test("checking the cloud writes a small file, checks its size, lists and erases it; nothing is left", async () => {
  const s3 = s3Falso();
  await checkCloud(CFG, { buscar: s3.buscar });
  assert.deepEqual(s3.pedidos.map((p) => p.metodo), ["PUT", "HEAD", "GET", "DELETE"]);
  assert.equal(s3.objetos.size, 0);
  // The cleanup of old backups never takes it for one.
  const name = decodeURIComponent(s3.pedidos[0].caminho.split("/").pop());
  s3.objetos.set(name, Buffer.from("x"));
  assert.equal(await podarNuvem(CFG, "", 1, { buscar: s3.buscar }), 0);
  assert.ok(s3.objetos.has(name));
});

test("each refusal of the cloud has its own code, taken from the service's code and never from its text", async () => {
  const cases = [
    [403, "InvalidAccessKeyId", "bad-keys"], [403, "SignatureDoesNotMatch", "bad-keys"], [401, "Unauthorized", "bad-keys"], [400, "InvalidArgument", "bad-keys"], [401, null, "bad-keys"],
    [404, "NoSuchBucket", "bucket-not-found"], [400, "InvalidBucketName", "bucket-not-found"],
    [403, "AccessDenied", "no-permission"], [403, null, "no-permission"],
    [400, "AuthorizationHeaderMalformed", "wrong-region"], [400, "InvalidRegionName", "wrong-region"], [301, "PermanentRedirect", "wrong-region"], [301, null, "wrong-region"],
    [403, "RequestTimeTooSkewed", "other"], [503, "SlowDown", "other"], [404, null, "other"], [500, "constructor", "other"],
  ];
  for (const [status, code, expected] of cases) {
    await assert.rejects(checkCloud(CFG, { buscar: async () => refusal(status, code) }), (e) => {
      assert.deepEqual([e.code, e.status], [expected, status], `${status} ${code}`);
      assert.doesNotMatch(e.message, /SECRET-MESSAGE/);
      return true;
    });
  }
  await assert.rejects(checkCloud(CFG, { buscar: async () => { throw new TypeError("fetch failed"); } }), { code: "unreachable" });
});

test("a check that stops midway still tries to erase its file, and a key that can't erase is refused", async () => {
  for (const [method, response, code] of [["HEAD", () => refusal(403), "no-permission"], ["GET", () => refusal(403, "AccessDenied"), "no-permission"], ["DELETE", () => refusal(403, "AccessDenied"), "no-permission"], ["HEAD", () => new Response(null, { status: 200, headers: { "content-length": "1" } }), "other"]]) {
    const s3 = s3Falso(), asked = [];
    await assert.rejects(checkCloud(CFG, { buscar: async (url, op) => { asked.push(op.method); return op.method === method ? response() : s3.buscar(url, op); } }), { code });
    assert.equal(asked.at(-1), "DELETE", method);
    assert.equal(s3.objetos.size, method === "DELETE" ? 1 : 0, method);
  }
});

test("the whole check has 20 seconds, however slow each answer is", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const limits = t.mock.method(AbortSignal, "timeout"), s3 = s3Falso();
  await checkCloud(CFG, { buscar: async (url, op) => { t.mock.timers.tick(6000); return s3.buscar(url, op); } });
  assert.deepEqual(limits.mock.calls.map((c) => c.arguments[0]), [20_000, 14_000, 8000, 2000]);
});
