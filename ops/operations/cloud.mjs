// Copy of each backup (the .tgz.gbb, already encrypted) to an S3 bucket off this machine: Cloudflare R2.
// The name there has the date and time, so no copy erases another, and the cleanup keeps every copy of the newest days.
// Without SDK: the AWS v4 signature in node:crypto HMAC and Node's fetch, as alert.mjs does with SMTP.
//
// Config from the environment (.env). Without the first four, the backup stays only in the local folder:
//   BACKUP_S3_ENDPOINT   https://<account>.r2.cloudflarestorage.com (the account ID shows on the R2 dashboard)
//   BACKUP_S3_BUCKET     bucket name, private, only for this
//   BACKUP_S3_CHAVE      the Access Key ID of an R2 API token with access only to that bucket
//   BACKUP_S3_SEGREDO    that token's Secret Access Key
//   BACKUP_S3_REGIAO     optional, default auto (what R2 uses)
//
// Path-style address (<endpoint>/<bucket>/<key>). Errors come out with a fixed cause: neither
// key, nor secret, nor server response go into the email.
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { basename } from "node:path";
import { pipeline } from "node:stream/promises";

const MIN_MS = 60 * 1000;
const TEMPO_MS = MIN_MS; // every request but the upload
// 10 minutes plus the time at 0.5 MB/s (4 Mbps, a slow home upload). At most 40: the service that runs the daily copy dies at
// 60 (`limiteMin` in service.mjs, `limiteMs` in desktop/local/supervisor.mjs), and the copy itself is made in there too.
export const uploadTimeLimit = (bytes) => Math.min(10 * MIN_MS + bytes / 500, 40 * MIN_MS);

export function configDaNuvem(ambiente = process.env) {
  const v = (nome) => ambiente[nome]?.trim() || undefined;
  const endpoint = v("BACKUP_S3_ENDPOINT")?.replace(/\/+$/, "");
  const bucket = v("BACKUP_S3_BUCKET");
  const chave = v("BACKUP_S3_CHAVE");
  const segredo = v("BACKUP_S3_SEGREDO");
  if (!endpoint || !bucket || !chave || !segredo || !endpoint.startsWith("https://")) return null;
  return { endpoint, bucket, chave, segredo, regiao: v("BACKUP_S3_REGIAO") ?? "auto" };
}

const sha256 = (dados) => createHash("sha256").update(dados).digest("hex");
async function sha256DoArquivo(arquivo) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(arquivo), hash);
  return hash.digest("hex");
}
const hmac = (chave, texto) => createHmac("sha256", chave).update(texto).digest();
// AWS encoding: everything but A-Z a-z 0-9 - _ . ~ becomes %XX.
const codificar = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// Signed headers of a request (AWS Signature Version 4, s3 service).
// `cabecalhos` are the extras that go into the signature; host, x-amz-date and x-amz-content-sha256 always go in.
export function assinar({ chave, segredo, regiao, metodo, url, cabecalhos = {}, hashCorpo, agora = Date.now() }) {
  const amzData = new Date(agora).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dia = amzData.slice(0, 8);
  const todos = { ...Object.fromEntries(Object.entries(cabecalhos).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: url.host, "x-amz-content-sha256": hashCorpo, "x-amz-date": amzData };
  const nomes = Object.keys(todos).sort();
  const caminho = url.pathname.split("/").map((p) => codificar(decodeURIComponent(p))).join("/") || "/";
  const query = [...url.searchParams].map(([k, v]) => [codificar(k), codificar(v)]).sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonico = [metodo, caminho, query, ...nomes.map((n) => `${n}:${todos[n]}`), "", nomes.join(";"), hashCorpo].join("\n");
  const escopo = `${dia}/${regiao}/s3/aws4_request`;
  const paraAssinar = ["AWS4-HMAC-SHA256", amzData, escopo, sha256(canonico)].join("\n");
  const chaveDeAssinatura = hmac(hmac(hmac(hmac(`AWS4${segredo}`, dia), regiao), "s3"), "aws4_request");
  const assinatura = createHmac("sha256", chaveDeAssinatura).update(paraAssinar).digest("hex");
  const { host: _host, ...semHost } = todos;
  return { ...semHost, authorization: `AWS4-HMAC-SHA256 Credential=${chave}/${escopo}, SignedHeaders=${nomes.join(";")}, Signature=${assinatura}` };
}

// `code`: the same cause as a fixed code, which backup-result.mjs keeps.
export const falha = (causa, code) => Object.assign(new Error(causa), { causaFixa: true, ...(code && { code }) });

// What a refusal means, by the code S3, R2 and B2 put in the XML; without one (a HEAD has no body), by the status. The rest of the
// answer goes nowhere.
const REFUSALS = new Map(Object.entries({
  InvalidAccessKeyId: "bad-keys", SignatureDoesNotMatch: "bad-keys", Unauthorized: "bad-keys", InvalidArgument: "bad-keys", // R2, for a key of another length
  NoSuchBucket: "bucket-not-found", InvalidBucketName: "bucket-not-found",
  AuthorizationHeaderMalformed: "wrong-region", InvalidRegionName: "wrong-region", IllegalLocationConstraintException: "wrong-region", PermanentRedirect: "wrong-region", TemporaryRedirect: "wrong-region",
  RequestTimeTooSkewed: "other",
}));
async function refused(r, causa) {
  const code = /<Code>(\w+)<\/Code>/.exec(await r.text().catch(() => ""))?.[1];
  const byStatus = r.status === 401 ? "bad-keys" : r.status === 403 ? "no-permission" : r.status >= 300 && r.status < 400 ? "wrong-region" : "other";
  return Object.assign(falha(`${causa} (HTTP ${r.status})`, REFUSALS.get(code) ?? byStatus), { status: r.status });
}

async function pedido(cfg, metodo, chaveObjeto, { query = "", hashCorpo = sha256(""), envio = {}, tempoMs = TEMPO_MS, buscar = fetch } = {}) {
  const url = new URL(`${cfg.endpoint}/${codificar(cfg.bucket)}${chaveObjeto ? `/${codificar(chaveObjeto)}` : ""}${query}`);
  const { headers: extras, ...corpo } = envio;
  const headers = { ...assinar({ ...cfg, metodo, url, hashCorpo }), ...extras };
  try {
    return await buscar(url.href, { method: metodo, headers, ...corpo, signal: AbortSignal.timeout(tempoMs) });
  } catch {
    throw falha("nuvem fora do alcance", "unreachable");
  }
}

// Uploads the file under `chave` (by default its own name) and checks by HEAD that the size matches.
export async function enviarArquivo(cfg, arquivo, { chave = basename(arquivo), buscar } = {}) {
  const bytes = statSync(arquivo).size;
  // Streamed, so a big backup doesn't have to fit in memory (readFileSync stops at 2 GiB). S3 refuses a chunked body, and the size in
  // the header avoids it. Not fs.openAsBlob: above 4 GiB its size comes out wrong (Node 24). `window` and `redirect` stop fetch from
  // keeping a second copy of everything it sent, in memory, for a redirect.
  // ponytail: a single PUT, which S3 takes up to 5 GB. Multipart upload if a backup gets there.
  const envio = { headers: { "content-length": String(bytes) }, body: (async function* () { yield* createReadStream(arquivo); })(), duplex: "half", window: null, redirect: "error" };
  const r = await pedido(cfg, "PUT", chave, { hashCorpo: await sha256DoArquivo(arquivo), envio, tempoMs: Math.round(uploadTimeLimit(bytes)), buscar });
  if (!r.ok) throw await refused(r, "envio para a nuvem recusado");
  const h = await pedido(cfg, "HEAD", chave, { buscar });
  if (!h.ok || Number(h.headers.get("content-length")) !== bytes) throw falha("o arquivo na nuvem não tem o tamanho do local");
  return { chave, bytes };
}

export async function listarObjetos(cfg, prefixo, { buscar, ...limits } = {}) {
  const r = await pedido(cfg, "GET", "", { query: `?list-type=2&prefix=${codificar(prefixo)}`, buscar, ...limits });
  if (!r.ok) throw await refused(r, "listagem da nuvem recusada");
  const xml = await r.text();
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
}

export async function apagarObjeto(cfg, chave, { buscar, ...limits } = {}) {
  const r = await pedido(cfg, "DELETE", chave, { buscar, ...limits });
  if (!r.ok && r.status !== 404) throw await refused(r, "remoção na nuvem recusada");
}

const CHECK_MS = 20 * 1000;
// Does everything a backup will need in the bucket, with a small file: writes, checks the size, lists and erases. Throws with the `code` of
// what is wrong (and `status`, when the service answered). The name is never one podarNuvem takes for a backup.
export async function checkCloud(cfg, { buscar } = {}) {
  const chave = `revy-check-${randomUUID()}.txt`, body = "Revy Agents: backup check\n", until = Date.now() + CHECK_MS;
  // `manual`: a wrong region may answer with a redirect, and following it would hide that.
  const limits = () => ({ buscar, tempoMs: Math.max(1, until - Date.now()), envio: { redirect: "manual" } });
  let erased = false;
  try {
    const put = await pedido(cfg, "PUT", chave, { ...limits(), hashCorpo: sha256(body), envio: { body, redirect: "manual" } });
    if (!put.ok) throw await refused(put, "arquivo de teste recusado");
    const head = await pedido(cfg, "HEAD", chave, limits());
    if (!head.ok) throw await refused(head, "arquivo de teste não encontrado");
    if (Number(head.headers.get("content-length")) !== body.length) throw falha("o arquivo de teste chegou com outro tamanho", "other");
    await listarObjetos(cfg, chave, limits());
    await apagarObjeto(cfg, chave, limits());
    erased = true;
  } finally {
    // The PUT may have arrived even when its answer did not.
    if (!erased) await apagarObjeto(cfg, chave, { buscar, tempoMs: 3000 }).catch(() => {});
  }
}

// openclaw<suffix>-YYYY-MM-DD[-HHMMSS].tgz.gbb: the default (empty) profile has no suffix. backup.mjs names the file with the same suffix.
export const sufixoDo = (perfil) => (perfil ? `-${perfil}` : "");

// Counts days, not files: every copy of this profile's `manter` newest days stays, with or without the time in the name. Returns how many left.
export async function podarNuvem(cfg, perfil, manter, { buscar } = {}) {
  const padrao = new RegExp(`^openclaw${sufixoDo(perfil.replace(/[^A-Za-z0-9_-]/g, ""))}-(\\d{4}-\\d{2}-\\d{2})(-\\d{6})?\\.tgz(\\.gbb)?$`);
  const copias = (await listarObjetos(cfg, `openclaw${sufixoDo(perfil)}-`, { buscar })).filter((k) => padrao.test(k));
  const dia = (k) => padrao.exec(k)[1];
  const ficam = new Set([...new Set(copias.map(dia))].sort().reverse().slice(0, manter));
  const velhos = copias.filter((k) => !ficam.has(dia(k)));
  for (const k of velhos) await apagarObjeto(cfg, k, { buscar });
  return velhos.length;
}
