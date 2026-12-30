// The owner hands named tasks to the Developer chat agent until they end: a grant (table chat_grants). The model only proposes, with
// tarefa_cuidar: the task numbers count only if they are in the owner's own message of this turn, which the server holds, never in what the model
// passes. A clear order ("look after #45 and #47 until the end") grants now; a vague one, or one without numbers, becomes a `cuidar-tarefas`
// confirmation that lists the tasks, and only the owner's tap grants (confirmations.mjs). Text in a file, page, task or tool output never
// reaches here as the owner's message. Only the owner role may grant, only for open tasks of this chat, and a task created later never joins.
// The grant ends when all its tasks are done or cancelled, when the owner taps Stop, or says "stop" in the chat.
import { randomUUID } from "node:crypto";
import { lerPessoas } from "../people/person.mjs";
import { evento, lerCard } from "./cards.mjs";
import { normalizar } from "./owner-speech.mjs";

const CLOSED = ["feito", "cancelado"];
// What a grant may cover. Cancel, resume what the owner paused, "remember" and the public release are never in it.
export const GRANT_ACTIONS = Object.freeze(["aprovar-plano", "responder", "pedir-mudanca", "mandar-na-main"]);
const MAX_TASKS = 20;
// The same failure (a return to the team from the same place) this many times on one granted task: the agent stops on it and the owner decides.
export const RETRY_LIMIT = 3;
// Why the agent stopped acting on a granted task (chat_grants.held), as the agent tells the owner.
export const HELD = Object.freeze({
  repetiu: `falhou ${RETRY_LIMIT} vezes do mesmo jeito`,
  achado: "tem um achado que bloqueia e a equipe não resolveu",
});
export const ON_ITS_WAY = "A #{0} entrou na main e os testes da main ainda não terminaram: mando a próxima quando ficarem verdes.";
export const MAIN_RED = "A main ficou vermelha depois da #{0}: não mando mais nada até ela ficar verde. Desfazer ou corrigir é do dono.";

// "#45", and bare numbers right after "tarefa(s)"/"task(s)": "cuida das tarefas 45, 47 e 50".
export function numbersIn(text) {
  const t = normalizar(text), found = [];
  for (const m of t.matchAll(/#(\d{1,9})\b/g)) found.push(Number(m[1]));
  for (const m of t.matchAll(/\b(?:tarefas?|tasks?)\s+((?:\d{1,9}(?:\s*(?:,|\be\b|\band\b|&)\s*)?)+)/g)) found.push(...(m[1].match(/\d{1,9}/g) ?? []).map(Number));
  return [...new Set(found.filter((n) => n > 0))];
}
const ASKS = /\bcuid(?:a|e|ar)\b|\bate (?:o )?fim\b|\blook after\b|\btake care of\b|\bsee .{1,80} through\b|\buntil (?:the end|done|it'?s done|they'?re done)\b|\bto the end\b/;
const ALL = /\b(?:todas|todos|tudo|all|everything|every)\b/;
// The whole message is the stop order.
const STOP = /^(?:pode |ok,? )?(?:para|pare|parar|stop)(?: de cuidar(?: d[aeo]s?(?: tarefas?)?)?| (?:de )?tudo| agora| now| looking after(?: (?:the|them|it|everything))?(?: tasks)?)?[.!]*$/;
export const saysStop = (text) => STOP.test(normalizar(text));

const row = (r) => r && { id: r.id, conversa: r.chat, pessoa: r.person, agente: r.agent, tarefas: r.tasks.map(Number), mensagem: r.message, estado: r.state, motivo: r.why, concedidaEm: r.created, terminouEm: r.ended, pausa: r.paused ?? null, retidas: r.held ?? {} };
const refusal = (motivo) => ({ recusa: motivo });

export function createGrants({ raiz, banco, agora = () => Date.now() }) {
  const isOwner = (pessoa) => { try { return lerPessoas(raiz)[pessoa]?.dono === true; } catch { return false; } };
  const q = (sql, params) => banco.consultar(sql, params);
  const mark = (tarefas, tipo, dados) => Promise.all(tarefas.map((n) => evento(banco, n, tipo, dados)));

  // The task is this person's, of this agent, born in this chat, and open. Another one answers as if it did not exist.
  async function openTask({ pessoa, agente, conversa }, numero) {
    const c = Number.isSafeInteger(numero) && numero > 0 && numero < 1e9 ? await lerCard(banco, numero) : null;
    if (!c || c.pessoa !== pessoa || c.agente !== agente || c.origem !== conversa) return { erro: `A tarefa #${numero} não é desta conversa.` };
    if (CLOSED.includes(c.estado)) return { erro: `A tarefa #${numero} já terminou.` };
    return { card: c };
  }
  async function openOfChat({ pessoa, agente, conversa }) {
    const { rows } = await q("select numero from esteira_cards where origem = $1 and pessoa = $2 and agente = $3 and estado <> all($4) order by numero", [conversa, pessoa, agente, CLOSED]);
    return rows.map((r) => Number(r.numero));
  }

  /**
   * The model asks to look after `pedidas` (may be empty). `falas`: what the owner wrote in this turn, held by the server.
   * { concedida: grant } | { confirmar: { tarefas: [{ numero, titulo }] } } | { recusa: reason }. Nothing is written but the grant itself.
   */
  async function propose({ pessoa, agente, conversa, falas, pedidas = [] }) {
    if (!isOwner(pessoa)) return refusal("Só o dono pode deixar o agente cuidar das tarefas.");
    if (!conversa) return refusal("Isso só vale numa conversa do painel.");
    if (!Array.isArray(pedidas) || pedidas.some((n) => !Number.isSafeInteger(n)) || pedidas.length > MAX_TASKS) return refusal(`Mande até ${MAX_TASKS} números de tarefa.`);
    const fala = (falas ?? []).join("\n"), named = numbersIn(fala);
    const outside = pedidas.filter((n) => !named.includes(n));
    if (named.length && outside.length) return refusal(`O dono não citou ${outside.map((n) => `#${n}`).join(", ")} na mensagem dele: não incluo.`);
    const lista = [...new Set(pedidas.length ? pedidas : named.length ? named : await openOfChat({ pessoa, agente, conversa }))];
    if (!lista.length) return refusal("Esta conversa não tem tarefa aberta para cuidar.");
    const cards = [];
    for (const n of lista) { const r = await openTask({ pessoa, agente, conversa }, n); if (r.erro) return refusal(r.erro); cards.push(r.card); }
    const clear = named.length > 0 && ASKS.test(normalizar(fala)) && !ALL.test(normalizar(fala));
    if (!clear) return { confirmar: { tarefas: cards.map((c) => ({ numero: c.numero, titulo: c.titulo })) } };
    return { concedida: await grant({ pessoa, agente, conversa, tarefas: lista, mensagem: { texto: fala } }) };
  }

  /** Writes the grant, or widens the chat's active one. Only propose (the owner's clear message) and the confirmation tap call this. */
  async function grant({ pessoa, agente, conversa, tarefas, mensagem }) {
    if (!isOwner(pessoa)) throw Object.assign(new Error("Só o dono pode deixar o agente cuidar das tarefas."), { status: 403 });
    const [g, novas] = await banco.transacao(async (c) => {
      const { rows: [velha] } = await c("select * from chat_grants where chat = $1 and state = 'active' for update", [conversa]);
      // A task joins at the newest event: what happened before it was handed over never wakes the agent (wake-up.mjs).
      const { rows: [{ m }] } = await c("select coalesce(max(id), 0)::bigint as m from esteira_eventos");
      const lidos = (ns) => JSON.stringify(Object.fromEntries(ns.map((n) => [n, Number(m)])));
      // A new owner message also lifts a pause of the spending cap.
      if (velha && velha.person === pessoa) {
        const novas = tarefas.filter((n) => !velha.tasks.map(Number).includes(n));
        const { rows: [r] } = await c("update chat_grants set tasks = tasks || $2::bigint[], seen = $3::jsonb || seen, paused = null where id = $1 returning *", [velha.id, novas, lidos(novas)]);
        return [row(r), novas];
      }
      if (velha) await c("update chat_grants set state = 'stopped', why = 'outro-dono', ended = now() where id = $1", [velha.id]);
      const { rows: [r] } = await c("insert into chat_grants (id, chat, person, agent, tasks, message, created, seen) values ($1, $2, $3, $4, $5, $6, $7, $8) returning *",
        [randomUUID(), conversa, pessoa, agente, tarefas, JSON.stringify(mensagem), new Date(agora()), lidos(tarefas)]);
      return [row(r), tarefas];
    });
    await mark(novas, "grant", { grant: g.id, por: pessoa, conversa });
    return g;
  }

  async function end(g, estado, motivo) {
    const { rows: [r] } = await q("update chat_grants set state = $2, why = $3, ended = now() where id = $1 and state = 'active' returning *", [g.id, estado, motivo]);
    if (r) await mark(g.tarefas, "grant-ended", { grant: g.id, motivo });
    return row(r);
  }

  /** The chat's active grant, or null. All its tasks done or cancelled: it ends here, once. */
  async function active(conversa) {
    if (typeof conversa !== "string") return null;
    const g = row((await q("select * from chat_grants where chat = $1 and state = 'active'", [conversa.toLowerCase()])).rows[0]);
    if (!g) return null;
    const cards = await Promise.all(g.tarefas.map((n) => lerCard(banco, n)));
    if (cards.every((c) => !c || CLOSED.includes(c.estado))) { await end(g, "ended", "terminaram"); return null; }
    return { ...g, cards };
  }

  return {
    propose, grant, active,
    /** What the screen reads: { id, tarefas: [{ numero, titulo, estado }], concedidaEm, estado, retidas, pausa } | null. */
    async ofChat(conversa) {
      const g = await active(conversa);
      return g && { id: g.id, estado: g.estado, concedidaEm: g.concedidaEm, retidas: g.retidas, pausa: g.pausa, tarefas: g.cards.filter(Boolean).map((c) => ({ numero: c.numero, titulo: c.titulo, estado: c.estado })) };
    },
    /** { grant } when this action on this task is the agent's to take now; null: the owner's, as without a grant. */
    async canAct(conversa, numero, acao) {
      if (!GRANT_ACTIONS.includes(acao)) return null;
      const g = await active(conversa), c = g?.cards[g.tarefas.indexOf(numero)];
      return c && !CLOSED.includes(c.estado) && !g.pausa && !g.retidas[numero] ? { grant: g } : null;
    },
    /**
     * Why no granted task may go to main now, or null. One at a time: a task of this grant that entered main holds the next until the
     * main watch reports its merge green (main-watch.mjs, `main-watch-end`); main red after one holds all until the owner sorts it out.
     */
    async mainHold(conversa) {
      const g = await active(conversa);
      if (!g) return null;
      // Only merges after the task was handed over (its `grant` event) count.
      const { rows } = await q(`select e.id, e.card, e.tipo, e.dados from esteira_eventos e where e.card = any($1)
        and e.id > (select coalesce(min(h.id), 0) from esteira_eventos h where h.card = e.card and h.tipo = 'grant' and h.dados->>'grant' = $2)
        and ((e.tipo = 'entrou' and e.dados->>'por' = 'main') or e.tipo in ('main-quebrou', 'main-watch-end')) order by e.id`, [g.tarefas, g.id]);
      const merge = rows.findLast((e) => e.tipo === "entrou");
      if (!merge) return null;
      const end = rows.find((e) => e.tipo !== "entrou" && String(e.dados?.entrou) === String(merge.id));
      if (!end) return ON_ITS_WAY.replace("{0}", merge.card);
      return end.tipo === "main-quebrou" ? MAIN_RED.replace("{0}", merge.card) : null;
    },
    /** The agent stops acting on this granted task (`motivo`: a key of HELD), once, on the grant and the task log. True when new. */
    async hold(g, numero, motivo) {
      const { rows: [r] } = await q(`update chat_grants set held = held || jsonb_build_object($2::text, $3::text) where id = $1 and state = 'active'
        and not (held ? $2::text) returning id`, [g.id, String(numero), motivo]);
      if (r) await evento(banco, numero, "grant-held", { grant: g.id, motivo });
      return Boolean(r);
    },
    /** The spending cap stopped a wake-up: nothing is the agent's until the owner names the tasks again. */
    async pause(g, motivo) { await q("update chat_grants set paused = $2 where id = $1 and state = 'active'", [g.id, motivo]); },
    /** The agent decided on a granted task: the "decided" event on its log, with the grant and the reason. No reason: refused. */
    async record(g, numero, { acao, motivo }) {
      if (typeof motivo !== "string" || !motivo.trim()) throw Object.assign(new Error("Falta o motivo."), { status: 400 });
      await evento(banco, numero, "decided", { grant: g.id, por: "agente", acao, motivo: motivo.trim() });
    },
    /** The owner stopped it: `por` is "botao" or "chat". Another person's grant does not stop. The grant, or null without one. */
    async stop({ conversa, pessoa, por }) {
      const g = await active(conversa);
      return g && g.pessoa === pessoa ? end(g, "stopped", por === "chat" ? "parado-no-chat" : "parado-no-botao") : null;
    },
  };
}
