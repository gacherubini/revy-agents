// What one person did, for the Activity tab of the People screen: conversations, tasks, routines and actions, joined from what the
// database already keeps (`turnos`, `conversas`, `esteira_cards`, `registro_uso`). Only the title of a conversation leaves here, never the
// text of a message; a deleted conversation comes without title. Who may read it is checked by server.mjs: only the owner.
import { diaLocal } from "../common/timezone.mjs";
import { periodWindow } from "./reading.mjs";

export const ACTIVITY_DAYS = Object.freeze([7, 30]);
const CHAT = ["painel", "telegram", "whatsapp"];

// The row of the day a reply belongs to, or null when it is shown elsewhere (a task stage) or nowhere (the system by itself).
// A call to another agent belongs to the conversation it came from.
function rowKey(t) {
  const day = diaLocal(t.quando.getTime());
  if (t.da_tarefa) return null;
  if (t.canal === "rotina") return `${day}|rotina|${t.rotina ?? t.conversa ?? t.agente}`;
  if (CHAT.includes(t.canal) || (t.canal === "agente" && t.conversa)) return `${day}|conversa|${t.conversa ?? `${t.canal}|${t.agente}`}`;
  return null;
}

// Which row each app call belongs to. The usage log does not say the conversation: the call belongs to the reply of the same agent that was
// running at that moment. With replies of two conversations at the same time it cannot be known, and the call goes to neither.
function appsByRow(turns, uses) {
  const apps = new Map(), byAgent = Map.groupBy(turns, (t) => t.agente);
  for (const [agent, calls] of Map.groupBy(uses, (u) => u.agente ?? "revy")) {
    const waiting = byAgent.get(agent) ?? [];
    let next = 0, running = [];
    for (const u of calls) {
      const at = u.quando.getTime();
      while (next < waiting.length && waiting[next].quando.getTime() <= at) running.push(waiting[next++]);
      running = running.filter((t) => t.quando.getTime() + (t.duracao_ms ?? 0) >= at);
      const keys = new Set(running.map(rowKey)), [key] = keys;
      if (keys.size !== 1 || key === null) continue;
      if (!apps.has(key)) apps.set(key, new Set());
      apps.get(key).add(u.tipo === "script" ? "script" : u.alvo);
    }
  }
  return apps;
}

// One row per conversation (or routine) and day, with the time and the result of its last reply.
function repliesRows(turns, uses, routineName) {
  const rows = new Map(), apps = appsByRow(turns, uses);
  for (const t of turns) {
    const key = t.canal === "agente" ? null : rowKey(t);
    if (key === null) continue;
    const routine = t.canal === "rotina", before = rows.get(key);
    rows.set(key, {
      tipo: routine ? "rotina" : "conversa", quando: t.quando.toISOString(), agente: t.agente,
      titulo: (routine && routineName(t.rotina)) || t.titulo || null, ...(!routine && { canal: t.canal }),
      n: (before?.n ?? 0) + 1, falhas: (before?.falhas ?? 0) + (t.resultado === "falhou" ? 1 : 0), ms: t.duracao_ms,
      ...(t.resultado === "falhou" && { falhou: true, motivo: t.motivo, erro: t.erro }), usou: [...(apps.get(key) ?? [])],
    });
  }
  return [...rows.values()];
}

// What went out or changed something in an app. The same action repeated on the same day, to the same destination, is one row.
function actionRows(uses) {
  const rows = new Map();
  for (const u of uses) {
    if (u.modo !== "escrita" || !(u.passou || u.resultado !== "ok" || u.tipo === "script") || /^brain(_|$)/.test(u.alvo)) continue;
    const key = [diaLocal(u.quando.getTime()), u.agente, u.tipo, u.alvo, u.passou, u.resultado, u.destino, u.conta].join("|");
    rows.set(key, {
      tipo: "acao", quando: u.quando.toISOString(), agente: u.agente ?? "revy", alvo: u.alvo, script: u.tipo === "script",
      resultado: u.resultado, passou: u.passou, destino: u.destino, conta: u.conta, n: (rows.get(key)?.n ?? 0) + 1,
    });
  }
  return [...rows.values()];
}

/** Newest first. `routineName(id)`: the name the routine has today, or null. */
export async function personActivity(database, { person, days, now, routineName = () => null }) {
  const since = new Date(periodWindow({ periodo: days, agora: now }).de).toISOString();
  const [turns, tasks, uses] = await Promise.all([
    database.consultar(`select t.quando, t.duracao_ms, t.agente, t.canal, t.conversa, t.rotina, t.resultado, t.motivo, t.erro, c.titulo,
        exists (select 1 from esteira_cards k where k.conversa = t.conversa) as da_tarefa
      from turnos t left join conversas c on c.id = t.conversa and c.pessoa = t.pessoa and not c.oculta
      where t.pessoa = $1 and t.quando >= $2 order by t.quando, t.id`, [person, since]),
    database.consultar(`select numero, agente, titulo, estado, coalesce(fim, atualizado) as quando from esteira_cards
      where pessoa = $1 and coalesce(fim, atualizado) >= $2`, [person, since]),
    database.consultar(`select tipo, alvo, modo, resultado, quando, passou, conta, destino, agente from registro_uso
      where pessoa = $1 and quando >= $2 order by quando, id`, [person, since]),
  ]).then((all) => all.map((r) => r.rows));
  return [
    ...repliesRows(turns, uses, routineName), ...actionRows(uses),
    ...tasks.map((t) => ({ tipo: "tarefa", quando: t.quando.toISOString(), agente: t.agente, titulo: t.titulo, numero: Number(t.numero), estado: t.estado })),
  ].sort((a, b) => b.quando.localeCompare(a.quando));
}
