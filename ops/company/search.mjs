// Word search (company agent spec, section 4): the brain folder, the text of project
// files (PDF, docx, xlsx, pptx, csv) and the conversation history. It uses Portuguese and English `tsvector` indexes in Postgres,
// the same criterion as the `mensagens` index. The folder index is rebuilt by the timer when the git HEAD changes.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { piecesForSearch } from "../files/documents.mjs";
import { PERFIL_REFLEXAO, lerPessoas } from "../people/person.mjs";
import { PASTAS_INTERNAS } from "../common/paths.mjs";
import { podeVer } from "./projects.mjs";
import { doAgenteNoPedido, restritoNoPedido } from "./agent-projects.mjs";
import { antesDaPerda } from "./lost-project.mjs";
import { RESPOSTA_COM_WHATSAPP } from "../connections/personal-whatsapp/trail.mjs";
import { semAcento as normalizar } from "../common/util.mjs";
import { fuso } from "../common/timezone.mjs";
import { FROM_STRANGERS } from "../open-source/store.mjs";

export const MAX_RESULTADOS = 10;
const MAX_TRECHO = 240;
const PASTAS = ["Spaces", "Projects", "Resources", "Skills", "Archives"];
const ARQUIVO_DE_RAIZ = /^[A-Z][A-Z_]*\.md$/;
const EXTENSOES = new Set(["md", "txt", "csv", "pdf", "docx", "xlsx", "pptx"]);
const PIECES_PER_INSERT = 500;
export const SEM_BANCO = "Não consegui buscar agora: o banco está fora do ar. Avise o dono.";

const extensao = (n) => n.split(".").pop().toLowerCase();

// The files search reaches: the same places as `ler`. Hidden folders and links stay out;
// `_indice.md` too (it is navigation and carries other projects' lines).
export function arquivosIndexaveis(raiz) {
  const achados = [];
  const andar = (rel) => {
    let itens;
    try { itens = readdirSync(join(raiz, rel), { withFileTypes: true }); } catch { return; }
    for (const d of itens) {
      if (d.name.startsWith(".")) continue;
      const caminho = `${rel}/${d.name}`;
      if (d.isDirectory()) andar(caminho);
      else if (d.isFile() && d.name !== "_indice.md" && EXTENSOES.has(extensao(d.name))) achados.push(caminho);
    }
  };
  for (const n of readdirSync(raiz, { withFileTypes: true })) {
    if (PASTAS_INTERNAS.includes(n.name)) continue;
    else if (n.isFile() && ARQUIVO_DE_RAIZ.test(n.name)) achados.push(n.name);
    else if (n.isDirectory() && PASTAS.includes(n.name)) andar(n.name);
  }
  return achados.sort();
}

export function cabecaDoGit(raiz) {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: raiz, encoding: "utf8", timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

// The pieces of a file change all together: a search never sees half of the old ones and half of the new ones. The lock is because the
// timer and the first search can index the same file at the same time. The name of a sheet can be found; the number of a page
// can't, because "clause 12" would find page 12.
async function savePieces(banco, { path, signature, pieces, truncated }) {
  await banco.transacao(async (q) => {
    await q("select pg_advisory_xact_lock(hashtext('search_pieces'), hashtext($1))", [path]);
    await q("delete from search_pieces where path = $1", [path]);
    for (let i = 0; i < pieces.length; i += PIECES_PER_INSERT) {
      const some = pieces.slice(i, i + PIECES_PER_INSERT), clean = (t) => t?.replaceAll("\u0000", "") ?? null;
      await q(
        `insert into search_pieces (path, signature, piece, place, line, text, truncated, words)
         select $1, $2, $3 + n - 1, place, line, text, $8 and $3 + n = $9, to_tsvector('portuguese', concat_ws(' ', sheet, text))
         from unnest($4::text[], $5::text[], $6::int[], $7::text[]) with ordinality as p (place, sheet, line, text, n)`,
        [path, signature, i, some.map((p) => clean(p.place)), some.map((p) => clean(p.sheet)), some.map((p) => p.line), some.map((p) => clean(p.text)), truncated, pieces.length],
      );
    }
  });
}

// Brings the index up to date. If HEAD is the same already indexed, does nothing. Otherwise sweeps the folder and extracts text
// only from files whose size or date changed; what vanished leaves the index. A file that does not open (scanned,
// protected PDF) stays out and does not stop the run; one too large to open leaves an empty row, for the search to say so.
// A run cut midway goes on from the files still missing: HEAD is only noted at the end.
export async function atualizarIndice({ raiz, banco, cabeca = cabecaDoGit(raiz) }) {
  const estado = (await banco.consultar("select head from search_state")).rows[0]?.head;
  if (cabeca && estado === cabeca) return { pulado: true, indexados: 0, removidos: 0 };
  const conhecidos = new Map((await banco.consultar("select distinct path, signature from search_pieces")).rows.map((r) => [r.path, r.signature]));
  const agora = arquivosIndexaveis(raiz);
  let indexados = 0;
  for (const path of agora) {
    const st = statSync(join(raiz, path));
    const signature = `${st.size}:${Math.floor(st.mtimeMs)}`;
    if (conhecidos.get(path) === signature) continue;
    let read;
    try { read = await piecesForSearch({ raiz, pessoa: PERFIL_REFLEXAO, caminho: path }); } catch (e) { read = { pieces: e?.tooLarge ? [{ place: null, line: null, text: "" }] : [], truncated: true }; }
    await savePieces(banco, { path, signature, ...read });
    if (read.pieces.length) indexados++;
  }
  const presentes = new Set(agora);
  const sumidos = [...conhecidos.keys()].filter((c) => !presentes.has(c));
  if (sumidos.length) await banco.consultar("delete from search_pieces where path = any($1::text[])", [sumidos]);
  // Without git (test root) HEAD is empty: the index is marked done and the next run sweeps again.
  await banco.consultar("insert into search_state (head) values ($1) on conflict (id) do update set head = $1", [cabeca ?? ""]);
  return { pulado: false, indexados, removidos: sumidos.length };
}

// The first line that has some of the words (by prefix, since Portuguese inflects); if none, the first.
function trechoDe(texto, consulta) {
  const termos = normalizar(consulta).split(/[^a-z0-9]+/).filter((t) => t.length >= 2).map((t) => t.slice(0, Math.max(4, t.length - 2)));
  const linhas = texto.split("\n");
  let i = linhas.findIndex((l) => { const n = normalizar(l); return termos.some((t) => n.includes(t)); });
  if (i < 0) i = linhas.findIndex((l) => l.trim());
  if (i < 0) return { linha: 1, trecho: "" };
  let limpa = linhas[i].replace(/\s+/g, " ").trim();
  // A paragraph is a single line: with the word far ahead, the snippet starts a little before it.
  const normal = normalizar(limpa), at = Math.min(...termos.map((t) => normal.indexOf(t)).filter((n) => n >= 0));
  if (at < Infinity && at > MAX_TRECHO - 40) limpa = `…${limpa.slice(at - 80)}`;
  return { linha: i + 1, trecho: limpa.length > MAX_TRECHO ? `${limpa.slice(0, MAX_TRECHO)}…` : limpa };
}

// AND between words; if nothing has all, OR.
// Keep Portuguese ranking first within each match tier, then add English-only matches.
const LANGUAGES = ["portuguese", "english"];
const CONSULTA_E = (language) => `plainto_tsquery('${language}', $1)`;
const CONSULTA_OU = (language) => `replace(${CONSULTA_E(language)}::text, ' & ', ' | ')::tsquery`;

// Where the search looks until the first full read ends: the index of before migration 047, one row with the beginning of each file.
const OLD_INDEX = `(select caminho as path, 0 as piece, null::text as place, case when caminho ~* '\\.(md|txt|csv)$' then 1 end as line, texto as text,
  to_tsvector('portuguese', texto) as words, to_tsvector('english', texto) as words_en from busca_arquivos)`;

// The files with the words, each with its best piece: the one that has them all, if there is one. With `every`, only files that have
// all the words, even if far apart, in different pieces.
const filesWith = (index, every, language) => {
  const words = language === "portuguese" ? "words" : "words_en";
  return `
  with found as materialized (select path, piece, ${words} as words from ${index} i where ${words} @@ ${CONSULTA_OU(language)}),
  asked as (select distinct unnest(string_to_array(${CONSULTA_E(language)}::text, ' & '))::tsquery as word),
  files as (select path from found ${every ? "join asked on words @@ word group by path having count(distinct word) = (select count(*) from asked)" : ""}),
  best as (select distinct on (path) path, piece, words @@ ${CONSULTA_E(language)} as together, ts_rank(words, ${CONSULTA_OU(language)}) as score
           from found where path in (select path from files) order by path, together desc, score desc, piece)
  select path, piece from best order by together desc, score desc, path`;
};

const position = (place, line) => [place, line && `linha ${line}`].filter(Boolean).join(", ");

async function nosArquivos({ raiz, pessoa, banco, texto, complete }) {
  const index = complete ? "search_pieces" : OLD_INDEX;
  for (const every of [true, false]) {
    // Every file found, without its text, from a single query: what the person or agent does not see, ahead, does not hide what they do see.
    const vistos = [];
    for (const language of LANGUAGES) {
      for (const r of (await banco.consultar(filesWith(index, every, language), [texto])).rows) {
        // The old index is no longer kept up to date: a file that is gone doesn't count.
        if (!vistos.some((v) => v.path === r.path) && podeVer(raiz, pessoa, r.path) && (complete || existsSync(join(raiz, r.path)))) vistos.push(r);
        if (vistos.length === MAX_RESULTADOS) break;
      }
      if (vistos.length === MAX_RESULTADOS) break;
    }
    if (vistos.length) {
      const { rows } = await banco.consultar(
        `select path, place, line, text from ${index} i join unnest($1::text[], $2::int[]) with ordinality as v (path, piece, n) using (path, piece) order by n`,
        [vistos.map((r) => r.path), vistos.map((r) => r.piece)],
      );
      return rows.map((r) => {
        const { linha, trecho } = trechoDe(r.text, texto);
        // A line only where it exists in the real file; in a PDF the text is extracted and the line would say nothing.
        const where = position(r.place, r.line && r.line + linha - 1);
        return `${r.path}${where && ` (${where})`}: ${trecho}`;
      });
    }
  }
  return [];
}

// What the person sees and the index does not have whole: without this, "not found" would pass for a search of everything.
async function tooLargeNotice({ raiz, pessoa, banco }) {
  const { rows } = await banco.consultar("select path, place, line, text from search_pieces where truncated order by path");
  const files = rows.filter((r) => podeVer(raiz, pessoa, r.path)).map((r) => {
    const until = position(r.place, r.line && r.line + r.text.split("\n").length - 1);
    return `${r.path} (${!r.text ? "nada entrou" : until ? `entrou até ${until}` : "entrou só o começo"})`;
  });
  return files.length ? `\n(grandes demais para a busca ler inteiros: ${files.slice(0, MAX_RESULTADOS).join("; ")}${files.length > MAX_RESULTADOS ? `; e mais ${files.length - MAX_RESULTADOS}` : ""})` : "";
}

const ehDono = (raiz, pessoa) => lerPessoas(raiz)[pessoa]?.dono === true;
const dia = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: fuso() }).format(d);

async function nasConversas({ raiz, pessoa, banco, texto }) {
  const dono = ehDono(raiz, pessoa);
  // An agent that does not see all projects finds only its own conversation, and of a project it sees: another agent's would tell the rest.
  const pares = restritoNoPedido(raiz) ? (await banco.consultar("select distinct agente, projeto from conversas")).rows.filter((c) => doAgenteNoPedido(raiz, c)) : null;
  if (pares && !pares.length) return [];
  // And one started after it lost a project: an earlier one may have what it read. The peers are all of the same agent.
  let corte;
  try { corte = pares ? antesDaPerda(raiz, pares[0].agente) : { perdeu: 0, cortadas: [] }; } catch { return []; }
  for (const buildQuery of [CONSULTA_E, CONSULTA_OU]) {
    const found = [];
    for (const language of LANGUAGES) {
      const consulta = buildQuery(language), vector = `to_tsvector('${language}', m.texto)`;
      const { rows } = await banco.consultar(
        `select m.conversa, m.ordem, m.texto, c.titulo, c.pessoa, c.atualizada from mensagens m join conversas c on c.id = m.conversa
       where ${vector} @@ ${consulta} and not c.oculta and ($2::boolean or c.pessoa = $3) and not ${RESPOSTA_COM_WHATSAPP} and not ${FROM_STRANGERS}
         and ($4::jsonb is null or $4::jsonb @> jsonb_build_array(jsonb_build_object('agente', c.agente, 'projeto', c.projeto)))
         and c.criada > to_timestamp($5::float8 / 1000) and not c.id::text = any($6::text[])
       order by ts_rank(${vector}, ${consulta}) desc, c.atualizada desc limit ${MAX_RESULTADOS}`,
        [texto, dono, pessoa, pares && JSON.stringify(pares), corte.perdeu, corte.cortadas],
      );
      for (const row of rows) {
        if (!found.some((r) => r.conversa === row.conversa && r.ordem === row.ordem)) found.push(row);
        if (found.length === MAX_RESULTADOS) break;
      }
      if (found.length === MAX_RESULTADOS) break;
    }
    if (found.length) {
      return found.map((r) => `conversa "${r.titulo || "sem título"}" (${dia(r.atualizada)}${dono ? `, ${r.pessoa}` : ""}): ${trechoDe(r.texto, texto).trecho}`);
    }
  }
  return [];
}

// `onde`: "empresa" (folder and files), "conversas", or empty for both. Database down becomes a sentence, not an error.
export async function buscar({ raiz, pessoa, abrirBanco, texto, onde }) {
  const termo = String(texto ?? "").trim();
  if (!termo) throw new Error("texto: diga o que buscar");
  if (onde !== undefined && onde !== null && onde !== "" && !["empresa", "conversas"].includes(onde)) throw new Error('onde: use "empresa" ou "conversas" (ou deixe vazio para os dois)');
  let arquivos = [], conversas = [], notice = "";
  try {
    const banco = await abrirBanco();
    if (onde !== "conversas") {
      let complete = (await banco.consultar("select 1 from search_state")).rowCount > 0;
      // Index never built, not even the one of before: the timer has not run yet, and "not found" would be a lie.
      if (!complete && !(await banco.consultar("select 1 from busca_estado where chave = 'cabeca'")).rowCount) {
        await atualizarIndice({ raiz, banco });
        complete = true;
      }
      arquivos = await nosArquivos({ raiz, pessoa, banco, texto: termo, complete });
      if (complete) notice = await tooLargeNotice({ raiz, pessoa, banco });
    }
    if (onde !== "empresa") conversas = await nasConversas({ raiz, pessoa, banco, texto: termo });
  } catch (e) {
    if (e?.status === 503) return SEM_BANCO;
    throw e;
  }
  // Interleaves (files first) up to the cap, so one source does not hide the other.
  const todos = [];
  for (let i = 0; todos.length < MAX_RESULTADOS && (i < arquivos.length || i < conversas.length); i++) {
    if (arquivos[i]) todos.push(arquivos[i]);
    if (conversas[i] && todos.length < MAX_RESULTADOS) todos.push(conversas[i]);
  }
  if (!todos.length) return `Não achei "${termo}". Sem resultado, não há fonte para citar.${notice}`;
  return todos.map((l) => `- ${l}`).join("\n") + notice;
}
