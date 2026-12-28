// Reads the source of an event routine and returns items { id, titulo, url, resumo, github? }. Third-party data (title,
// subject, body) is only loaded as text, never interpreted. A read failure throws: the caller counts the failure.
import { LOGIN } from "./github.mjs";
import { repoValido } from "../pipeline/config.mjs";
import { criarLeituras } from "../connections/composio-mcp.mjs";
import { lerResposta } from "../connections/collection-sources.mjs";
import { chamarComposio as chamarComposioPadrao } from "../connections/composio.mjs";
import { contasPermitidas as contasPermitidasPadrao } from "../connections/composio-owners.mjs";

const MAX_TITLE = 200, MAX_ID = 200, MAX_VALUE = 300;
const cut = (v, n) => String(v).replace(/[\r\n]+/g, " ").trim().slice(0, n);
const primitive = (v) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean") ? v : null;

const DEPENDABOTS = /^(dependabot|renovate|github-actions)$/i;
const isBot = (a) => a?.is_bot === true || a?.type === "Bot" || /\[bot\]$/i.test(a?.login ?? "") || /^app\//i.test(a?.login ?? "") || DEPENDABOTS.test(a?.login ?? "");
const REVIEW_REQUESTED = /(?:^|\s)review-requested:(\S+)/;

function fromGitHub(b, moment = null) {
  const slug = b?.repository?.nameWithOwner, numero = b?.number;
  if (typeof slug !== "string" || !slug || !Number.isInteger(numero)) return null;
  const autor = typeof b.author?.login === "string" ? b.author.login : "";
  const base = `${slug}#${numero}`;
  // `herdaDe`: the queue treats an already seen `slug#n` (previous format) as seen also for the id with moment.
  const id = moment ? { id: `${base}@${moment}`, herdaDe: base } : { id: base };
  return { ...id, titulo: cut(b.title ?? "", MAX_TITLE), url: typeof b.url === "string" ? b.url : null, resumo: { autor }, github: { slug, numero, autor } };
}

// Login of the query's `review-requested:` ("@me" is the server gh login); null if there is none or it cannot be known.
async function requestedLogin(query, github) {
  const m = REVIEW_REQUESTED.exec(query);
  if (!m) return null;
  const v = m[1] === "@me" ? await github.eu?.() : m[1];
  // Without the "@me" login every id would come out as slug#n and open PRs would become new: the whole read fails.
  if (m[1] === "@me" && !v) throw new Error("GitHub: não consegui saber o login do gh para o review-requested");
  return typeof v === "string" && LOGIN.test(v) ? v : null;
}

// The repo the search is restricted to: the executor's, on a "review" delivery routine (the worktree is of that repo). The stored trigger
// does not change (nor the base hash): `repo:` only goes in at search time.
export function searchRepo(cron) {
  if (cron?.entrega !== "review" || cron?.executor?.tipo !== "claude-code") return null;
  return repoValido(cron.executor.repo) === cron.executor.repo ? cron.executor.repo : null;
}

async function listFromGitHub({ gatilho: g, github, soDoRepo }) {
  // One more repo: in the query: GitHub joins it with a repo: the query already has (both apply); delivery checks again.
  const query = soDoRepo ? `${g.consulta} repo:${soDoRepo}` : g.consulta;
  let rawItems = await github.buscar(g.alvo, query);
  if (g.semRascunho) rawItems = rawItems.filter((b) => b?.isDraft !== true);
  if (g.semBot) rawItems = rawItems.filter((b) => !isBot(b?.author));
  const login = g.alvo === "prs" ? await requestedLogin(g.consulta, github) : null;
  const items = [];
  for (const b of rawItems) {
    let moment = null;
    if (login && typeof b?.repository?.nameWithOwner === "string" && Number.isInteger(b?.number)) {
      // The timeline failed: the item stays out of this query (without id, not marked seen) and the others go on.
      try { moment = await github.momentoDoPedido(b.repository.nameWithOwner, b.number, login); } catch { continue; }
    }
    const item = fromGitHub(b, moment);
    if (item) items.push(item);
  }
  return items;
}

// Path "a.b.c" inside an object; "" is the object itself.
const valueAt = (obj, fieldPath) => fieldPath === "" ? obj : fieldPath.split(".").reduce((o, k) => (o !== null && typeof o === "object" ? o[k] : undefined), obj);

async function fromComposio({ raiz, pessoa, gatilho: g, chamarComposio, contasPermitidas }) {
  const accounts = await contasPermitidas(raiz, pessoa, g.toolkit);
  const wanted = String(g.conta).toLowerCase();
  const account = accounts.find((c) => c.id === g.conta || String(c.apelido ?? "").toLowerCase() === wanted);
  if (!account) throw new Error("a conta da fonte não está liberada para esta pessoa");
  const chamar = chamarComposio({ raiz });
  if (!chamar) throw new Error("Composio não está em modo leitura");
  const { executar } = criarLeituras({ tools: [g.tool], chamar, conta: account.id });
  const { d } = lerResposta(await executar(g.tool, g.args), `a fonte ${g.toolkit}`);
  const list = valueAt(d, g.lista);
  if (!Array.isArray(list)) throw new Error("a resposta da fonte não trouxe a lista");
  const items = [];
  for (const raw of list) {
    const rawId = primitive(valueAt(raw, g.campoId));
    if (rawId === null || rawId === "") continue;
    const resumo = {};
    for (const fieldPath of g.resumo) {
      const v = primitive(valueAt(raw, fieldPath));
      if (v !== null) resumo[fieldPath] = cut(v, MAX_VALUE);
    }
    const first = g.resumo.length ? resumo[g.resumo[0]] : "";
    items.push({ id: cut(rawId, MAX_ID), titulo: first ? cut(first, MAX_TITLE) : "", url: null, resumo });
  }
  return items;
}

export async function readSource({ raiz, pessoa, gatilho, github, soDoRepo = null, chamarComposio = chamarComposioPadrao, contasPermitidas = contasPermitidasPadrao }) {
  if (soDoRepo !== null && repoValido(soDoRepo) !== soDoRepo) throw new Error("repositório da busca inválido");
  if (gatilho?.tipo === "github") return listFromGitHub({ gatilho, github, soDoRepo });
  if (gatilho?.tipo === "composio") return fromComposio({ raiz, pessoa, gatilho, chamarComposio, contasPermitidas });
  throw new Error("tipo de fonte desconhecido");
}
