// Conversation history in the database (database spec, section 2): each person sees only theirs.
// The dashboard sends the messages it has on every change, and they join those in the database (join-messages.mjs): saving from the screen
// never deletes what it did not know. A Telegram conversation comes in through the timer ('telegram' channel) and is read only on the dashboard.
// "Delete" only hides.
import { createHash } from "node:crypto";
import { erro as falha } from "../common/util.mjs";
import { juntarDados, planejar } from "./join-messages.mjs";

export const MAX_HIST = 20, MAX_MSGS = 100;
const MAX_TEXTO = 200_000, MAX_DADOS = 64_000, MAX_TITULO = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;
const CONTA = /^[a-z0-9][a-z0-9-]{0,30}$/; // the same name as in ops/claude-code/accounts.mjs

// Database rows -> the format the dashboard kept in the browser.
// `mids`: each message carries its stable id, which the screen uses to find this turn's question in what the server saved.
function montar(conversas, mensagens, { mids = false } = {}) {
  const por = new Map(conversas.map((c) => [c.id, { id: c.id, titulo: c.titulo, quando: c.atualizada.toISOString(), projeto: c.projeto ?? undefined, canal: c.canal, modelo: c.modelo ?? undefined, esforco: c.esforco ?? undefined, contaClaude: c.conta_claude ?? undefined, agente: c.agente ?? undefined, ...(c.has_older && { hasOlder: true }), ...(c.do_chat && { doChat: c.do_chat }), ...(c.titulo_proprio && { tituloProprio: true }), mensagens: [] }]));
  for (const m of mensagens) { const { daTela: _, ...dados } = m.dados; por.get(m.conversa)?.mensagens.push({ ...dados, ...(mids && { mid: Number(m.mid) }), role: m.papel, texto: m.texto }); }
  return [...por.values()];
}

// The list's order, and a page's start in it: the browser has the date only to the millisecond, so two chats of the same one go by id.
const NEWEST = "date_trunc('milliseconds', atualizada) desc, id desc";
const BEFORE = "($5::timestamptz is null or (date_trunc('milliseconds', c.atualizada), c.id) < ($5, $6::uuid))";
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
// "<quando>,<id>" of the oldest chat the page has.
function readBefore(before) {
  if (before === null) return [null, null];
  const [quando, id] = String(before).split(",");
  if (!ISO.test(quando) || Number.isNaN(Date.parse(quando)) || !UUID.test(id ?? "")) throw falha(400, "Conversa inválida.");
  return [quando, id.toLowerCase()];
}

// `semTarefas` (the agent with the tasks chat): the own conversation of a task born in a chat stays out while that chat exists, so
// it does not take the chats' place; `com` is the one the page has open: always comes, with its chat in `doChat` when it is a task one.
const SEM_TAREFAS = `select id, titulo, titulo_proprio, projeto, canal, modelo, esforco, conta_claude, agente, atualizada, do_chat, do_chat is null and n = $2 and older as has_older from (
    select c.*, k.origem as do_chat, row_number() over w as n, lead(true) over w as older
      from conversas c left join esteira_cards k on k.conversa = c.id
       and exists (select 1 from conversas o where o.id = k.origem and o.pessoa = c.pessoa and o.agente is not distinct from c.agente and not o.oculta)
     where c.pessoa = $1 and not c.oculta and c.agente is not distinct from $3 and ${BEFORE}
     window w as (partition by k.origem is null order by date_trunc('milliseconds', c.atualizada) desc, c.id desc)
  ) x where (do_chat is null and n <= $2) or id = $4 order by ${NEWEST}`;
// Without `semTarefas`, `com` also comes when it is older than the `limite` newest (a link to an old chat): only this person's, of this
// agent and not deleted, like the others.
// `before` asks for the page that comes after that chat. The last chat of a page has `hasOlder` when there is another page.
// `semMensagens`: the list only (`comMensagens` the exceptions), each conversation's messages come by page (`pagina`). `mids`: with each message's `mid` (the dashboard).
export async function listar(banco, pessoa, { limite = MAX_HIST, agente = null, semTarefas = false, com = null, before = null, semMensagens = false, comMensagens = [], mids = false } = {}) {
  const pedida = UUID.test(com ?? "") ? com.toLowerCase() : null;
  const start = readBefore(before);
  const { rows: conversas } = semTarefas ? await banco.consultar(SEM_TAREFAS, [pessoa, limite, agente, pedida, ...start]) : await banco.consultar(
    `select id, titulo, titulo_proprio, projeto, canal, modelo, esforco, conta_claude, agente, atualizada, n = $2 and older as has_older from (
       select *, row_number() over w as n, lead(true) over w as older from conversas c where pessoa = $1 and not oculta and agente is not distinct from $3 and ${BEFORE}
       window w as (order by ${NEWEST})
     ) x where n <= $2 or id = $4 order by ${NEWEST}`,
    [pessoa, limite, agente === "revy" ? null : agente, pedida, ...start],
  );
  // `comMensagens`: with `semMensagens`, the conversations (ids) that still bring their last messages (the open one, the ones answering).
  const quais = semMensagens ? conversas.filter((c) => comMensagens.includes(c.id)).map((c) => c.id) : conversas.map((c) => c.id);
  if (!quais.length) return montar(conversas, []);
  const { rows: mensagens } = await banco.consultar(
    // The database keeps everything (Telegram only grows); the dashboard receives the last MAX_MSGS of each conversation.
    `select conversa, mid, papel, texto, dados from (
       select *, row_number() over (partition by conversa order by ordem desc) as n from mensagens where conversa = any($1::uuid[])
     ) x where n <= $2 order by conversa, ordem`,
    [quais, MAX_MSGS],
  );
  return montar(conversas, mensagens, { mids });
}

// One page of one of the person's conversations, oldest to newest: the newest `limite`, or those `antes` or `depois` a message, or
// `perto` of it (half before, the message and the rest after). The cursor is the message's `mid`, which survives the renumbering of
// `ordem` on save. null when the conversation is not the person's or is hidden; 409 when the cursor is not a message of it.
export const PAGINA = 50;
const MID = /^[1-9]\d{0,15}$/;
const lerMid = (v, frase) => { if (v === undefined || v === null) return null; if (!MID.test(String(v))) throw falha(400, frase); return String(v); };
const ordemDe = async (q, id, mid) => {
  const { rows } = await q("select ordem from mensagens where conversa = $1 and mid = $2", [id, mid]);
  if (!rows.length) throw falha(409, "Mensagem não encontrada.");
  return rows[0].ordem;
};
const daTela = (r) => { const { daTela: _, ...dados } = r.dados; return { ...dados, mid: Number(r.mid), role: r.papel, texto: r.texto }; };
export async function pagina(banco, pessoa, id, { antes = null, depois = null, perto = null, limite = PAGINA } = {}) {
  const [a, d, p] = [antes, depois, perto].map((v) => lerMid(v, "Mensagem inválida."));
  if ([a, d, p].filter(Boolean).length > 1) throw falha(400, "Mensagem inválida.");
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const conversa = id.toLowerCase(), n = Math.max(1, Math.min(MAX_MSGS, Math.trunc(Number(limite)) || PAGINA));
  const { rows } = await banco.consultar("select 1 from conversas where id = $1 and pessoa = $2 and not oculta", [conversa, pessoa]);
  if (!rows.length) return null;
  const q = (...x) => banco.consultar(...x), alvo = a ?? d ?? p ? await ordemDe(q, conversa, a ?? d ?? p) : null;
  // `k` rows from `alvo` (excluded or not) to one side, plus one to know whether there is more.
  const ler = async (lado, k, com = false) => {
    const sql = `select mid, papel, texto, dados from mensagens where conversa = $1${alvo === null ? "" : ` and ordem ${lado === "antes" ? "<" : ">"}${com ? "=" : ""} $2`} order by ordem ${lado === "antes" ? "desc" : "asc"} limit ${k + 1}`;
    const { rows: r } = await banco.consultar(sql, alvo === null ? [conversa] : [conversa, alvo]);
    const mais = r.length > k, fica = r.slice(0, k).map(daTela);
    return { mais, mensagens: lado === "antes" ? fica.reverse() : fica };
  };
  if (d) { const x = await ler("depois", n); return { mensagens: x.mensagens, maisAntigas: true, maisNovas: x.mais }; }
  if (p) {
    const cima = await ler("antes", Math.floor(n / 2)), baixo = await ler("depois", n - Math.floor(n / 2), true);
    return { mensagens: [...cima.mensagens, ...baixo.mensagens], maisAntigas: cima.mais, maisNovas: baixo.mais };
  }
  const x = await ler("antes", n);
  return { mensagens: x.mensagens, maisAntigas: x.mais, maisNovas: a !== null };
}

// The person's conversations in a project, of any agent, without messages. Only those each agent's list still
// shows (its MAX_HIST newest).
export async function doProjeto(banco, pessoa, projeto) {
  const { rows } = await banco.consultar(
    `select id, titulo, agente, atualizada from (
       select *, row_number() over (partition by agente order by atualizada desc) as n from conversas where pessoa = $1 and not oculta
     ) x where projeto = $2 and n <= $3 order by atualizada desc`,
    [pessoa, projeto, MAX_HIST],
  );
  return rows.map((c) => ({ id: c.id, titulo: c.titulo, agente: c.agente, quando: new Date(c.atualizada).toISOString() }));
}

// One-line preview of the last message: simple markdown goes, spaces collapse, the text is cut here.
export const MAX_PREVIA = 140;
export function previa(texto) {
  const t = String(texto ?? "")
    .replace(/```[^\n]*\n?/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\s+/g, " ").trim();
  return t.length > MAX_PREVIA ? t.slice(0, MAX_PREVIA - 1).trimEnd() + "…" : t;
}

// The search field above the chat list: the person's chats of one agent, old ones too, newest first, with every word in one message or
// in the title. Each language finds a word by its own endings, and the last word may be half typed. The title also matches by the
// letters inside it, without accents. A deleted chat, and with `semTarefas` a task's own conversation, stays out as in `listar`.
const LANGUAGES = ["portuguese", "english"];
const WORDS = (language) => `(nullif(plainto_tsquery('${language}', $3)::text, '') || ':*')::tsquery`;
const HAS_WORDS = (column) => `(${LANGUAGES.map((l) => `coalesce(to_tsvector('${l}', ${column}) @@ ${WORDS(l)}, false)`).join(" or ")})`;
const ACCENTS = ["áàâãäéèêëíìîïóòôõöúùûüçñ", "aaaaaeeeeiiiiooooouuuucn"];
// What ts_headline puts around a word it found, and splitting at both leaves the found words in the odd places.
const FOUND = ["\u0001", "\u0002"];
const SEARCH = `select id, titulo, atualizada, ${`case ${LANGUAGES.map((l) => `when to_tsvector('${l}', texto) @@ ${WORDS(l)} then ts_headline('${l}', texto, ${WORDS(l)}, $7)`).join(" ")} end`} as piece from (
    select c.id, c.titulo, c.atualizada, m.texto
      from conversas c
      left join (select conversa, max(ordem) as ordem from mensagens where ${LANGUAGES.map((l) => `to_tsvector('${l}', texto) @@ ${WORDS(l)}`).join(" or ")} group by conversa) f on f.conversa = c.id
      left join mensagens m on m.conversa = f.conversa and m.ordem = f.ordem
     where c.pessoa = $1 and not c.oculta and c.agente is not distinct from $2
       and (f.conversa is not null or ${HAS_WORDS("c.titulo")} or strpos(translate(lower(c.titulo), '${ACCENTS[0]}', '${ACCENTS[1]}'), $4) > 0)
       and not ($5 and exists (select 1 from esteira_cards k join conversas o on o.id = k.origem where k.conversa = c.id and o.pessoa = c.pessoa and o.agente is not distinct from c.agente and not o.oculta))
     order by ${NEWEST} limit $6
  ) x order by ${NEWEST}`;
export async function searchChats(banco, pessoa, text, { agente = null, semTarefas = false, limite = MAX_HIST } = {}) {
  const words = String(text ?? "").replace(/[\s\u0000-\u001f]+/g, " ").trim().slice(0, 200);
  if (words.length < 2) return { chats: [], more: false };
  const letters = words.toLowerCase().replace(/./gu, (l) => ACCENTS[1][ACCENTS[0].indexOf(l)] ?? l);
  const { rows } = await banco.consultar(SEARCH, [pessoa, agente === "revy" ? null : agente, words, letters, semTarefas, limite + 1, `StartSel=${FOUND[0]}, StopSel=${FOUND[1]}, MaxWords=18, MinWords=8`]);
  const chats = rows.slice(0, limite).map((c) => ({ id: c.id, titulo: c.titulo, quando: c.atualizada.toISOString(), piece: c.piece ? previa(c.piece).split(/[\u0001\u0002]/) : [] }));
  return { chats, more: rows.length > limite };
}

// The last message of each of the person's agents (from the most recent non-hidden conversation with a message), in a single query.
// Revy is the null agent in the database. Returns { [agent]: { quando, texto, minha } }; nothing else of the conversation goes out.
// "Your week" in My profile: per agent (null is Revy), how many of the person's conversations had movement since `desde` and the
// title of the newest.
export async function semana(banco, pessoa, desde) {
  const { rows } = await banco.consultar(
    `select agente, count(*)::int as conversas, (array_agg(titulo order by atualizada desc))[1] as ultima, max(atualizada) as quando
     from conversas where pessoa = $1 and not oculta and atualizada >= $2 group by agente order by max(atualizada) desc`,
    [pessoa, new Date(desde)],
  );
  return rows.map((r) => ({ agente: r.agente ?? "revy", conversas: r.conversas, ultima: r.ultima ?? "" }));
}

// The routine that had nothing to tell ends with NADA A ENVIAR (crons.mjs, eNada): it is an internal note, the previous conversation counts.
export async function ultimasPorAgente(banco, pessoa) {
  const { rows } = await banco.consultar(
    `select distinct on (coalesce(c.agente, 'revy')) coalesce(c.agente, 'revy') as agente, c.atualizada, m.papel, left(m.texto, 1000) as texto
     from conversas c join lateral (select papel, texto from mensagens where conversa = c.id order by ordem desc limit 1) m on true
     where c.pessoa = $1 and not c.oculta and m.texto !~* '^[[:space:]*"''\\x60]*nada a enviar[[:space:]*"''.\\x60]*$'
     order by coalesce(c.agente, 'revy'), c.atualizada desc`,
    [pessoa],
  );
  return Object.fromEntries(rows.map((r) => [r.agente, { quando: r.atualizada.toISOString(), texto: previa(r.texto), minha: r.papel === "user" }]));
}

// Every agent that ever had a conversation, of any person, hidden ones too: their id cannot go to a new agent.
export async function agentes(banco) {
  const { rows } = await banco.consultar("select distinct agente from conversas where agente is not null");
  return rows.map((r) => r.agente);
}

// Checks what came from the browser: the database only keeps what the dashboard knows how to draw.
export function validar(entrada) {
  if (!entrada || typeof entrada !== "object") throw falha(400, "Conversa inválida.");
  const { id, titulo = "", projeto = null, modelo = null, esforco = null, contaClaude = null, agente = null, mensagens, tirar = [], desde = null, imported = null } = entrada;
  if (typeof id !== "string" || !UUID.test(id)) throw falha(400, "Conversa inválida.");
  if (typeof titulo !== "string") throw falha(400, "Título inválido.");
  if (projeto !== null && projeto !== undefined && (typeof projeto !== "string" || !SLUG.test(projeto))) throw falha(400, "Projeto inválido.");
  // Model and effort only as a conversation label; what really checks the choice is sending.
  for (const v of [modelo, esforco]) if (v !== null && (typeof v !== "string" || !/^[a-z0-9.:/-]{1,80}$/i.test(v))) throw falha(400, "Modelo inválido.");
  if (contaClaude !== null && (typeof contaClaude !== "string" || !CONTA.test(contaClaude))) throw falha(400, "Conta do Claude inválida.");
  if (agente !== null && (typeof agente !== "string" || !SLUG.test(agente))) throw falha(400, "Agente inválido.");
  if (imported !== null && (typeof imported.from !== "string" || !imported.from || imported.from.length > 200 || !(imported.when === null || (Number.isFinite(imported.when) && imported.when > 0)))) throw falha(400, "Conversa inválida.");
  // MAX_MSGS is what one save sends, not the conversation: with `desde`, the screen sends only its tail.
  if (!Array.isArray(mensagens) || mensagens.length > MAX_MSGS) throw falha(400, "Mensagens inválidas.");
  if (!Array.isArray(tirar) || tirar.length > MAX_MSGS || tirar.some((t) => typeof t !== "string" || t.length > MAX_TEXTO)) throw falha(400, "Mensagens inválidas.");
  const linhas = mensagens.map((m, ordem) => {
    if (!m || typeof m !== "object" || !["user", "assistant"].includes(m.role) || typeof m.texto !== "string" || m.texto.length > MAX_TEXTO) throw falha(400, "Mensagens inválidas.");
    const { role, texto, daTela: _, mid: _mid, ...dados } = m;
    if (JSON.stringify(dados).length > MAX_DADOS) throw falha(400, "Mensagem grande demais.");
    return { ordem, papel: role, texto, dados };
  });
  return { id: id.toLowerCase(), titulo: titulo.replace(/\s+/g, " ").trim().slice(0, MAX_TITULO), projeto: projeto || null, modelo, esforco, contaClaude, agente: agente === "revy" ? null : agente, linhas, tirar, desde: lerMid(desde, "Mensagens inválidas."), importedAt: imported && new Date(Math.min(imported.when ?? Infinity, Date.now())) };
}

// `daTela` (time): the message came from the screen before the server recorded the same exchange, as on Stop, where it does not wait for the
// reply. For JANELA_DA_TELA, `registrar` completes that row instead of repeating. Does not come out of `listar`.
const JANELA_DA_TELA = 2 * 60_000;
const canonico = (v) => (Array.isArray(v) ? v.map(canonico) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonico(v[k])])) : v);
const iguais = (a, b) => JSON.stringify(canonico(a)) === JSON.stringify(canonico(b));

// Writes the `planejar` plan, only what changed. The conversation row is already locked by the caller's upsert.
// `banco` may be only the tail after the row at `base` (its `ordem`): nothing up to it is touched. Returns the `mid` of each one that arrived.
async function gravarPlano(q, id, banco, chegou, { lista, saem }, { servidor = false, base = null } = {}) {
  const pares = lista.filter((x) => x.i !== undefined && x.j !== undefined);
  const { rows } = pares.length ? await q("select ordem, dados from mensagens where conversa = $1 and ordem = any($2::int[])", [id, pares.map((x) => banco[x.i].ordem)]) : { rows: [] };
  const inteiros = new Map(rows.map((r) => [r.ordem, r.dados])), mudam = [], movem = [], entram = [];
  let ultima = base ?? (banco[0]?.ordem ?? 0) - 1;
  const mids = [];
  lista.forEach((x, k) => {
    const s = chegou[x.j], respondida = lista[k + 1]?.papel === "assistant";
    if (x.i === undefined) { ultima += 1; mids[x.j] = { ordem: ultima }; entram.push({ ...s, ordem: ultima, dados: servidor ? s.dados : { ...s.dados, daTela: Date.now() } }); return; }
    const d = banco[x.i];
    if (x.j !== undefined) mids[x.j] = { mid: d.mid };
    if (s) {
      const antes = inteiros.get(d.ordem), dados = juntarDados(antes, s.dados), texto = x.texto ?? d.texto;
      // Stopped when the reply was already whole in the database: it stays as complete.
      if (x.texto === d.texto && s.texto !== d.texto && antes.parado !== true && !d.texto.includes("_Parado a pedido")) delete dados.parado;
      // No reply: the screen marks the question that failed; with the reply right after, the mark no longer counts.
      if (servidor || (respondida && s.dados.naoLida !== true)) { delete dados.naoLida; delete dados.motivo; }
      else if (s.dados.naoLida === true && !respondida) { dados.naoLida = true; if (s.dados.motivo) dados.motivo = s.dados.motivo; }
      if (servidor) delete dados.daTela;
      if (texto !== d.texto || !iguais(antes, dados)) mudam.push({ ordem: d.ordem, texto, dados });
    }
    if (d.ordem > ultima) ultima = d.ordem; else { ultima += 1; movem.push({ de: d.ordem, para: ultima }); }
  });
  if (saem.length) await q("delete from mensagens where conversa = $1 and ordem = any($2::int[])", [id, saem.map((i) => banco[i].ordem)]);
  if (mudam.length) await q("update mensagens m set texto = x.texto, dados = x.dados from jsonb_to_recordset($2::jsonb) as x(ordem int, texto text, dados jsonb) where m.conversa = $1 and m.ordem = x.ordem", [id, JSON.stringify(mudam)]);
  if (movem.length) {
    // In two steps, through the negative: the key (conversation, order) cannot repeat in the middle of the swap.
    await q("update mensagens m set ordem = -x.para - 1 from jsonb_to_recordset($2::jsonb) as x(de int, para int) where m.conversa = $1 and m.ordem = x.de", [id, JSON.stringify(movem)]);
    await q("update mensagens set ordem = -ordem - 1 where conversa = $1 and ordem < 0", [id]);
  }
  const { rows: novas } = entram.length ? await q(
    "insert into mensagens (conversa, ordem, papel, texto, dados) select $1, x.ordem, x.papel, x.texto, x.dados from jsonb_to_recordset($2::jsonb) as x(ordem int, papel text, texto text, dados jsonb) returning ordem, mid",
    [id, JSON.stringify(entram)],
  ) : { rows: [] };
  const porOrdem = new Map(novas.map((r) => [r.ordem, r.mid]));
  return mids.map((v) => Number(v.mid ?? porOrdem.get(v.ordem)));
}
// The heavy fields stay in the database: alignment only needs the text and marks.
const LEVES = "mid, ordem, papel, texto, dados - '{passos,trace,prints,pensamento,aprovacoes}'::text[] as dados";

// `inteira`: replaces everything with what came. Only for whoever owns the whole conversation (the demo), never for the screen.
// `desde` (a message's `mid`): the screen sends only what comes after it, and the join only reads the database after it, so a long
// conversation costs the same as a short one. Without it, the whole conversation is read. Returns the `mid` of each message sent.
// `imported` ({ from, when }): a chat of another assistant (site/public/chat-import.mjs). It keeps its date and its name, and the same chat
// for the same agent is always the same row, so importing a newer file adds to it.
const importedId = (...key) => createHash("sha256").update(JSON.stringify(key)).digest("hex").replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-8$3-8$4-$5");
export async function salvar(banco, pessoa, entrada, { inteira = false } = {}) {
  const c = validar(entrada?.imported ? { ...entrada, id: importedId(pessoa, entrada.agente === "revy" ? null : entrada.agente ?? null, entrada.imported.from) } : entrada);
  return banco.transacao(async (q) => {
    // Another person's or a Telegram conversation does not change: the update does not match and nothing comes back.
    const { rows } = await q(
      `insert into conversas (id, pessoa, titulo, projeto, modelo, esforco, conta_claude, agente, atualizada, titulo_proprio) values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()), $9::timestamptz is not null)
       on conflict (id) do update set titulo = case when conversas.titulo_proprio then conversas.titulo else excluded.titulo end, conta_claude = coalesce(excluded.conta_claude, conversas.conta_claude), oculta = false, ${c.importedAt ? "atualizada = greatest(conversas.atualizada, excluded.atualizada)" : "projeto = excluded.projeto, modelo = excluded.modelo, esforco = excluded.esforco, atualizada = now()"}
       where conversas.pessoa = excluded.pessoa and conversas.canal = 'painel'
       returning atualizada`,
      [c.id, pessoa, c.titulo, c.projeto, c.modelo, c.esforco, c.contaClaude, c.agente, c.importedAt],
    );
    if (!rows.length) throw falha(404, "Conversa não encontrada.");
    if (inteira) await q("delete from mensagens where conversa = $1", [c.id]);
    const base = c.desde !== null && !inteira ? await ordemDe(q, c.id, c.desde) : null;
    const { rows: gravadas } = base === null ? await q(`select ${LEVES} from mensagens where conversa = $1 order by ordem`, [c.id])
      : await q(`select ${LEVES} from mensagens where conversa = $1 and ordem > $2 order by ordem`, [c.id, base]);
    const mids = await gravarPlano(q, c.id, gravadas, c.linhas, planejar(gravadas, c.linhas, { tirar: c.tirar }), { base, servidor: c.importedAt !== null });
    return { id: c.id, quando: rows[0].atualizada.toISOString(), mids };
  });
}

// The same title the dashboard gives: the start of the first question.
const tituloDe = (texto) => { const t = texto.replace(/\s+/g, " ").trim(); return t ? t.slice(0, 40) + (t.length > 40 ? "…" : "") : "Conversa"; };

// The server writes the exchange as soon as the agent answers, without waiting for the browser: a phone with the screen
// off or a closed tab lost the conversation. Appends at the end; the dashboard's next save completes the rows
// with steps and screenshots. What the screen wrote before (Stop) or was left unanswered (`naoLida`) at the end of the conversation is
// completed, not repeated. Another person's or a Telegram conversation does not change and returns null.
// `opcoes.titulo` only counts on creation: a conversation opened by a routine is born with its name (the entry `titulo` is
// ignored here, as it always was).
export async function registrar(banco, pessoa, entrada, { titulo = null } = {}) {
  const c = validar(entrada);
  return banco.transacao(async (q) => {
    const { rows } = await q(
      `insert into conversas (id, pessoa, titulo, projeto, modelo, esforco, conta_claude, agente) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (id) do update set atualizada = now(), oculta = false, modelo = coalesce(excluded.modelo, conversas.modelo), esforco = coalesce(excluded.esforco, conversas.esforco), conta_claude = coalesce(excluded.conta_claude, conversas.conta_claude)
       where conversas.pessoa = excluded.pessoa and conversas.canal = 'painel'
       returning id`,
      [c.id, pessoa, (typeof titulo === "string" && titulo.replace(/\s+/g, " ").trim().slice(0, MAX_TITULO)) || tituloDe(c.linhas.find((l) => l.papel === "user")?.texto ?? ""), c.projeto, c.modelo, c.esforco, c.contaClaude, c.agente],
    );
    if (!rows.length) return null;
    const { rows: ultimas } = await q(`select * from (select ${LEVES} from mensagens where conversa = $1 order by ordem desc limit ${MAX_MSGS}) x order by ordem`, [c.id]);
    const solta = (m) => (m.papel === "user" && m.dados.naoLida === true) || Date.now() - m.dados.daTela < JANELA_DA_TELA;
    const fim = ultimas.slice(ultimas.findLastIndex((m) => !solta(m)) + 1);
    if (fim.length) {
      const plano = planejar(fim, c.linhas, { servidor: true });
      // A leftover screen reply that is not of this exchange: it is another exchange with the same question, and this one goes whole at the end.
      if (plano.pares && !plano.sozinhas.some((m) => m.papel === "assistant")) { await gravarPlano(q, c.id, fim, c.linhas, plano, { servidor: true }); return { id: c.id }; }
    }
    if (c.linhas.length) await q(
      `insert into mensagens (conversa, ordem, papel, texto, dados)
       select $1, coalesce((select max(ordem) from mensagens where conversa = $1), -1) + 1 + x.ordem, x.papel, x.texto, x.dados
       from jsonb_to_recordset($2::jsonb) as x(ordem int, papel text, texto text, dados jsonb)`,
      [c.id, JSON.stringify(c.linhas)],
    );
    return { id: c.id };
  });
}

// One of the person's conversations (null if not theirs), with the owning agent: the agent never changes after creation.
export async function daPessoa(banco, id, pessoa) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { rows } = await banco.consultar("select id, titulo, projeto, canal, modelo, esforco, conta_claude, agente, criada, oculta from conversas where id = $1 and pessoa = $2", [id.toLowerCase(), pessoa]);
  return rows[0] ? { ...rows[0], agente: rows[0].agente ?? null } : null;
}

// Rename: the title the owner wrote, of a conversation of theirs. It is marked as own: the dashboard save (which sends the
// start of the first question) no longer swaps it. 404 if the conversation is not theirs.
// `de`: only renames if the title is still that one (the pipeline swaps the card name without overwriting what the owner wrote).
export async function renomear(banco, pessoa, id, titulo, { de = null } = {}) {
  if (typeof id !== "string" || !UUID.test(id)) throw falha(400, "Conversa inválida.");
  if (typeof titulo !== "string") throw falha(400, "Título inválido.");
  const limpo = titulo.replace(/\s+/g, " ").trim();
  if (!limpo || limpo.length > MAX_TITULO || /[\u0000-\u001f\u007f]/.test(limpo)) throw falha(400, `Escreva um título de 1 a ${MAX_TITULO} caracteres.`);
  const { rows } = await banco.consultar("update conversas set titulo = $3, titulo_proprio = true where id = $1 and pessoa = $2 and ($4::text is null or titulo = $4) returning titulo", [id.toLowerCase(), pessoa, limpo, typeof de === "string" ? de : null]);
  if (!rows.length) throw falha(404, "Conversa não encontrada.");
  return { id: id.toLowerCase(), titulo: rows[0].titulo };
}

export async function ocultar(banco, pessoa, ids) {
  if (!Array.isArray(ids) || ids.length > 200 || ids.some((i) => typeof i !== "string" || !UUID.test(i))) throw falha(400, "Conversas inválidas.");
  const { rowCount } = await banco.consultar("update conversas set oculta = true where pessoa = $1 and id = any($2::uuid[])", [pessoa, ids.map((i) => i.toLowerCase())]);
  return { ocultas: rowCount };
}

// Conversation owner, for live steps and approvals: null when it does not exist yet.
export async function donaDe(banco, id) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { rows } = await banco.consultar("select pessoa from conversas where id = $1", [id.toLowerCase()]);
  return rows[0]?.pessoa ?? null;
}

// Window of a messenger conversation, Telegram or WhatsApp (ms): when it opened, when the next one of the same person and channel opened, and the channel (daConversaDoZap filters requests by it). null if not theirs or not from zap.
export async function janelaDoZap(banco, pessoa, id) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { rows } = await banco.consultar(
    `select (extract(epoch from criada) * 1000)::bigint as criada,
            (select (extract(epoch from min(o.criada)) * 1000)::bigint from conversas o where o.pessoa = c.pessoa and o.canal = c.canal and o.criada > c.criada) as proxima,
            c.canal as canal
     from conversas c where c.id = $1 and c.pessoa = $2 and c.canal in ('telegram', 'whatsapp')`,
    [id.toLowerCase(), pessoa],
  );
  return rows[0] ? { criada: Number(rows[0].criada), proxima: rows[0].proxima === null ? null : Number(rows[0].proxima), canal: rows[0].canal } : null;
}

// The last messages of a conversation, only if it belongs to the person: role and text, oldest to newest. Attachments, steps,
// screenshots and the rest of `dados` do not come out. It is what the engine sends the model when its session is gone (conversation-history.mjs).
export async function historico(banco, pessoa, id, { limite = 40 } = {}) {
  if (typeof id !== "string" || !UUID.test(id) || typeof pessoa !== "string" || !pessoa) return [];
  const { rows } = await banco.consultar(
    `select m.papel, m.texto from mensagens m join conversas c on c.id = m.conversa
     where c.id = $1 and c.pessoa = $2 order by m.ordem desc limit $3`,
    [id.toLowerCase(), pessoa, Math.max(1, Math.min(200, Number(limite) || 40))],
  );
  return rows.reverse().map((r) => ({ papel: r.papel, texto: r.texto }));
}

// What the dashboard uses, bound to a database opened on demand (bancoPreguicoso): the database is only touched when there is a request.
// Claude account renamed (or removed, `para` null): the conversations on it follow the new name.
export async function trocarContaClaude(banco, de, para) {
  const { rowCount } = await banco.consultar("update conversas set conta_claude = $2 where conta_claude = $1", [de, para]);
  return rowCount ?? 0;
}

export function criarConversas(abrirBanco) {
  return {
    listar: async (pessoa, opcoes) => listar(await abrirBanco(), pessoa, opcoes),
    search: async (pessoa, text, opcoes) => searchChats(await abrirBanco(), pessoa, text, opcoes),
    pagina: async (pessoa, id, opcoes) => pagina(await abrirBanco(), pessoa, id, opcoes),
    doProjeto: async (pessoa, projeto) => doProjeto(await abrirBanco(), pessoa, projeto),
    salvar: async (pessoa, entrada) => salvar(await abrirBanco(), pessoa, entrada),
    registrar: async (pessoa, entrada, opcoes) => registrar(await abrirBanco(), pessoa, entrada, opcoes),
    ultimasPorAgente: async (pessoa) => ultimasPorAgente(await abrirBanco(), pessoa),
    agentes: async () => agentes(await abrirBanco()),
    semana: async (pessoa, desde) => semana(await abrirBanco(), pessoa, desde),
    ocultar: async (pessoa, ids) => ocultar(await abrirBanco(), pessoa, ids),
    renomear: async (pessoa, id, titulo, opcoes) => renomear(await abrirBanco(), pessoa, id, titulo, opcoes),
    daPessoa: async (id, pessoa) => daPessoa(await abrirBanco(), id, pessoa),
    historico: async (pessoa, id, opcoes) => historico(await abrirBanco(), pessoa, id, opcoes),
    donaDe: async (id) => donaDe(await abrirBanco(), id),
    janelaDoZap: async (pessoa, id) => janelaDoZap(await abrirBanco(), pessoa, id),
    trocarContaClaude: async (de, para) => trocarContaClaude(await abrirBanco(), de, para),
  };
}
