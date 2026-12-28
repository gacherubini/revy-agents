// GitHub reads through `gh`, without shell. Every failure throws Error with a short cause (never the whole stdout).
import { executar as executarPadrao } from "../claude-code/proc.mjs";
import { ambienteGit } from "../claude-code/safe-git.mjs";
import { MAX_DIFF_BYTES, MAX_FILE_BYTES, reviewEvent } from "./constants.mjs";

// Accepted branch name: no leading "-", no "..", only common ref characters.
export const VALID_REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]{1,200}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9._-]{1,100}$/;
// `isDraft` only exists on PRs: `gh search issues --json isDraft` fails with unknown field.
const FIELDS = { prs: "number,title,url,repository,author,isDraft", issues: "number,title,url,repository,author" };
export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/;
const REQUESTS_JQ = '.[] | select(.event == "review_requested") | [.requested_reviewer.login // "", .created_at] | @tsv';
const LOGIN_CACHE_MS = 3600_000;
const SHA40 = /^[0-9a-fA-F]{40}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const FAILED_CHECKS = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);

// `gh search` joins the arguments after `--` and quotes what has a space: the whole query as a single argument
// became a quoted phrase ("Invalid search query", 16 Dec). One argument per term; `field:"two words"` stays whole.
export function queryTerms(query) {
  return String(query).match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
}

function assertRepo(slug) {
  if (typeof slug !== "string" || !SLUG.test(slug)) throw new Error("GitHub: repositório inválido");
}
function assertPr(slug, number) {
  assertRepo(slug);
  if (!Number.isInteger(number) || number < 1) throw new Error("GitHub: número de PR inválido");
}
function assertId(id) {
  if (!Number.isInteger(id) || id < 1) throw new Error("GitHub: id de review inválido");
}
function cut(text, max) {
  if (Buffer.byteLength(text) <= max) return text;
  return Buffer.from(text).subarray(0, max).toString("utf8").replace(/�+$/, "");
}

// The comment line from the diff_hunk GitHub returns: the excerpt goes from the @@ header to the commented line,
// which is the last. A "-" line is on the old side (LEFT) and takes the old number; the others, the new number. Without a readable
// excerpt, null (the comment stays on the file).
export function lineFromHunk(hunk) {
  if (typeof hunk !== "string" || !hunk) return null;
  let oldLine = null, newLine = null, last = null;
  for (const rawLine of hunk.replace(/\r?\n$/, "").split("\n")) {
    const l = rawLine.replace(/\r$/, "");
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (header) { oldLine = Number(header[1]); newLine = Number(header[2]); last = null; continue; }
    if (newLine === null || l.startsWith("\\")) continue; // before the header, or "\ No newline at end of file"
    if (l.startsWith("-")) { last = oldLine; oldLine++; }
    else if (l.startsWith("+")) { last = newLine; newLine++; }
    else { last = newLine; oldLine++; newLine++; }
  }
  return Number.isInteger(last) && last > 0 ? last : null;
}

export function createGitHub({ executar = executarPadrao, agora = Date.now } = {}) {
  async function gh(args) {
    let r;
    try { r = await executar("gh", args, { ambiente: ambienteGit({ GIT_TERMINAL_PROMPT: "0" }), tempo: 30_000 }); }
    catch { throw new Error("GitHub: não consegui rodar o gh"); }
    if (r.timeout) throw new Error("GitHub: o gh demorou demais");
    if (r.status !== 0) {
      const cause = String(r.stderr ?? "").split("\n")[0].trim().slice(0, 120);
      throw new Error(`GitHub: o gh saiu com erro (${r.status})${cause ? `: ${cause}` : ""}`);
    }
    return String(r.stdout ?? "");
  }

  async function buscar(target, query) {
    if (!Object.hasOwn(FIELDS, target)) throw new Error('GitHub: o alvo precisa ser "prs" ou "issues"');
    const output = await gh(["search", target, "--json", FIELDS[target], "--limit", "50", "--", ...queryTerms(query)]);
    let list;
    try { list = JSON.parse(output); } catch { throw new Error("GitHub: resposta do gh não é JSON"); }
    if (!Array.isArray(list)) throw new Error("GitHub: resposta do gh não é uma lista");
    return list;
  }

  let cached = null; // { login, ate }
  async function eu() {
    if (cached && agora() < cached.ate) return cached.login;
    let login = "";
    try { login = (await gh(["api", "user", "--jq", ".login"])).trim(); } catch { return null; }
    if (!login) return null;
    cached = { login, ate: agora() + LOGIN_CACHE_MS };
    return login;
  }

  async function baseDoRepo(slug) {
    if (typeof slug !== "string" || !SLUG.test(slug)) throw new Error("GitHub: repositório inválido");
    const base = (await gh(["repo", "view", slug, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"])).trim();
    if (!VALID_REF.test(base)) throw new Error("GitHub: branch padrão inválido");
    return base;
  }

  // ISO of the last `review_requested` for `login` on the PR, or null if there was none (a request to a team, for example).
  // One call per PR; `--jq` runs per page, so the result already comes in "login<TAB>when" lines.
  async function momentoDoPedido(slug, number, login) {
    if (typeof slug !== "string" || !SLUG.test(slug)) throw new Error("GitHub: repositório inválido");
    if (!Number.isInteger(number) || number < 1) throw new Error("GitHub: número de PR inválido");
    if (typeof login !== "string" || !LOGIN.test(login)) throw new Error("GitHub: login inválido");
    const output = await gh(["api", `repos/${slug}/issues/${number}/timeline`, "--paginate", "--jq", REQUESTS_JQ]);
    let latest = null;
    for (const line of output.split("\n")) {
      const [who, when] = line.replace(/\r$/, "").split("\t");
      if (!when || who.toLowerCase() !== login.toLowerCase() || Number.isNaN(Date.parse(when))) continue;
      if (latest === null || Date.parse(when) > Date.parse(latest)) latest = when;
    }
    return latest;
  }

  async function lerPR(slug, n) {
    assertPr(slug, n);
    const output = await gh(["pr", "view", String(n), "--repo", slug, "--json", "state,title,author,baseRefName,headRefOid,url,files"]);
    let j;
    try { j = JSON.parse(output); } catch { throw new Error("GitHub: resposta do gh não é JSON"); }
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("GitHub: resposta do gh não é um objeto");
    const arquivos = Array.isArray(j.files) ? j.files.map((f) => f?.path).filter((c) => typeof c === "string") : [];
    return { estado: j.state, titulo: j.title, autor: j.author?.login ?? "", base: j.baseRefName, cabeca: j.headRefOid, url: j.url, arquivos };
  }

  async function diff(slug, n) {
    assertPr(slug, n);
    return cut(await gh(["pr", "diff", String(n), "--repo", slug]), MAX_DIFF_BYTES);
  }

  // File content at the PR head, or null (invalid path/sha, large or binary file). Nothing invalid reaches gh.
  async function arquivoNaCabeca(slug, filePath, sha) {
    assertRepo(slug);
    if (typeof sha !== "string" || !SHA40.test(sha)) return null;
    if (typeof filePath !== "string" || !filePath || filePath.startsWith("/") || CONTROL_CHARS.test(filePath) || filePath.includes("\\")) return null;
    const parts = filePath.split("/");
    if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
    const url = `repos/${slug}/contents/${parts.map(encodeURIComponent).join("/")}?ref=${sha}`;
    const text = await gh(["api", url, "-H", "Accept: application/vnd.github.raw"]);
    if (Buffer.byteLength(text) > MAX_FILE_BYTES || text.includes("\0")) return null;
    return text;
  }

  // A pending review only shows to its author; filtering by login here is defense.
  async function pendenteDe(slug, n, login) {
    assertPr(slug, n);
    if (typeof login !== "string" || !LOGIN.test(login)) throw new Error("GitHub: login inválido");
    const output = await gh(["api", `repos/${slug}/pulls/${n}/reviews`, "--paginate", "--jq", '.[] | select(.state == "PENDING") | [.id, .user.login, .commit_id] | @tsv']);
    for (const line of output.split("\n")) {
      const [id, who, commit] = line.replace(/\r$/, "").split("\t");
      if (!id || !who || who.toLowerCase() !== login.toLowerCase() || !/^\d+$/.test(id)) continue;
      return { id: Number(id), commit: commit ?? "" };
    }
    return null;
  }

  async function comentariosDoPendente(slug, n, id) {
    assertPr(slug, n);
    assertId(id);
    const base = `repos/${slug}/pulls/${n}/reviews/${id}`;
    const corpo = (await gh(["api", base, "--jq", ".body"])).trim();
    // GitHub does not return line/original_line/side in comments of /reviews/<id>/comments (neither pending nor
    // submitted): only position and diff_hunk. The line comes from the diff excerpt, which ends at the commented line.
    const output = await gh(["api", `${base}/comments`, "--paginate", "--jq", ".[] | {caminho: .path, linha: .line, original: .original_line, trecho: .diff_hunk, texto: .body} | @json"]);
    const comentarios = [];
    for (const line of output.split("\n")) {
      if (!line.trim()) continue;
      let c;
      try { c = JSON.parse(line); } catch { throw new Error("GitHub: comentário do gh não é JSON"); }
      if (!c || typeof c !== "object") throw new Error("GitHub: comentário do gh inválido");
      const number = [c.linha, c.original].find((n) => Number.isInteger(n) && n > 0) ?? lineFromHunk(c.trecho);
      comentarios.push({ caminho: c.caminho, linha: number, texto: c.texto });
    }
    return { corpo, comentarios };
  }

  // Only write. Throws on error; the message does not carry gh output. The event is what the owner chose, from the closed list
  // (constants.mjs); any other value becomes COMMENT.
  async function enviarPendente(slug, n, id, event = "COMMENT") {
    assertPr(slug, n);
    assertId(id);
    try { await gh(["api", "-X", "POST", `repos/${slug}/pulls/${n}/reviews/${id}/events`, "-f", `event=${reviewEvent(event)}`]); }
    catch (e) { throw new Error(String(e.message).startsWith("GitHub: o gh demorou") ? "GitHub: o gh demorou demais ao enviar o review" : "GitHub: não consegui enviar o review"); }
  }

  // How the PR head checks stand, read only: check runs (GitHub Actions and apps) and the old statuses (commit
  // status). { pendentes, falharam, total }. An unfinished check run (queued, in_progress, waiting...) and a
  // "pending" status count as pending; failure, timeout, cancelled and "error" as failed.
  async function checksDaCabeca(slug, sha) {
    assertRepo(slug);
    if (typeof sha !== "string" || !SHA40.test(sha)) throw new Error("GitHub: sha inválido");
    const runs = await gh(["api", `repos/${slug}/commits/${sha}/check-runs`, "--paginate", "--jq", '.check_runs[] | [.status, (.conclusion // "")] | @tsv']);
    const status = await gh(["api", `repos/${slug}/commits/${sha}/status`, "--jq", ".statuses[] | .state"]);
    let pendentes = 0, falharam = 0, total = 0;
    for (const line of runs.split("\n")) {
      const [state, conclusion] = line.replace(/\r$/, "").split("\t");
      if (!state) continue;
      total++;
      if (state !== "completed") pendentes++;
      else if (FAILED_CHECKS.has(conclusion)) falharam++;
    }
    for (const line of status.split("\n")) {
      const state = line.trim();
      if (!state) continue;
      total++;
      if (state === "pending") pendentes++;
      else if (state === "failure" || state === "error") falharam++;
    }
    return { pendentes, falharam, total };
  }

  return { buscar, eu, baseDoRepo, momentoDoPedido, lerPR, diff, arquivoNaCabeca, pendenteDe, comentariosDoPendente, enviarPendente, checksDaCabeca };
}

// Shape of a GitHub token (ghp_, gho_, github_pat_..., or the old hex): only letters, numbers and _. Nothing breaking lines or shell.
export const GH_TOKEN_SHAPE = /^[A-Za-z0-9_]{20,255}$/;
const NOT_LOGGED_IN = "o gh do servidor não está logado";

// The server `gh` token, for the GH_TOKEN of the routine's claude (rodarRotina). gh output never goes into the error
// message: stdout is the token and stderr may quote it. The error is always the same, without `cause`.
export async function serverToken({ executar = executarPadrao } = {}) {
  let r;
  try { r = await executar("gh", ["auth", "token"], { ambiente: ambienteGit({ GIT_TERMINAL_PROMPT: "0" }), tempo: 30_000 }); } catch { r = null; }
  const token = r && !r.timeout && r.status === 0 ? String(r.stdout ?? "").trim() : "";
  if (!GH_TOKEN_SHAPE.test(token)) throw new Error(NOT_LOGGED_IN);
  return token;
}
