// A task that waits for others to be on main. It stays in the queue with the reason (place.mjs waitReason) and a date that never comes, so nothing runs and
// nothing is asked of the owner; the server frees it when all of them went in. Works for a card on the person's computer too: only the server writes here.
import { randomUUID } from "node:crypto";
import { evento, lerCard, mudar } from "./cards.mjs";
import { tasksOfWait, waitReason } from "./place.mjs";

export const NEVER = new Date("9999-12-31T00:00:00Z");
const LANDED = ["feito", "conferir"];
export const landed = (c) => LANDED.includes(c?.estado);
const listOf = (numbers) => numbers.map((n) => `#${n}`).join(", ");

/** Does waiting for `on` close a circle back to `numero`? */
export async function closesCircle(banco, numero, on) {
  const seen = new Set(), next = [...on];
  while (next.length) {
    const n = next.pop();
    if (n === numero) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    next.push(...tasksOfWait((await lerCard(banco, n))?.motivo));
  }
  return false;
}

/** Puts a stopped or queued card to wait. null: it moved after the read. `retomar`: goes back in the same session. */
export async function holdForTasks(banco, card, on, { retomar = false } = {}) {
  const c = await mudar(banco, card.numero, { estado: "na-fila", etapa: card.etapa && card.etapa !== "aprovacao" ? card.etapa : "grill", motivo: waitReason(on), retomarEm: NEVER,
    retomar, volta: 0, semProgresso: 0, falhas: {}, despacho: randomUUID() }, { despacho: card.despacho ?? undefined, de: [card.estado] });
  if (c) await evento(banco, card.numero, "task-wait", { on });
  return c;
}

/** Ends the wait and leaves the card in the queue. The message goes first in the same transaction: the stage opens already knowing. */
export async function endWait(banco, card, { text = null } = {}) {
  return banco.transacao(async (consultar) => {
    const db = { consultar };
    const c = await mudar(db, card.numero, { retomarEm: null, motivo: null, despacho: randomUUID() }, { despacho: card.despacho ?? undefined, de: ["na-fila"] });
    if (!c) return null;
    await evento(db, card.numero, "retomado", { etapa: card.etapa, waited: tasksOfWait(card.motivo) });
    if (text) await evento(db, card.numero, "mensagem", { id: randomUUID(), texto: text, entregue: false });
    return c;
  });
}

/** Each tick of the server: frees the ones whose tasks are all on main; one of them cancelled, asks the owner. */
export async function freeTasks(banco, { log = (m) => console.error(m) } = {}) {
  const { rows } = await banco.consultar("select numero from esteira_cards where estado = 'na-fila' and retomar_em = $1 order by numero", [NEVER]);
  for (const { numero } of rows) {
    try {
      const card = await lerCard(banco, Number(numero)), on = tasksOfWait(card?.motivo);
      if (card?.estado !== "na-fila" || !on.length) continue;
      const others = await Promise.all(on.map((n) => lerCard(banco, n)));
      const gone = on.find((n, i) => !others[i] || others[i].estado === "cancelado");
      if (gone !== undefined) {
        await mudar(banco, card.numero, { estado: "travou", motivo: `A tarefa #${gone}, que esta esperava, foi cancelada.`, retomarEm: null }, { despacho: card.despacho ?? undefined, de: ["na-fila"], fatos: true });
      } else if (others.every(landed)) {
        await endWait(banco, card, { text: `[Painel: o que esta tarefa esperava já entrou na main: ${listOf(on)}. Traga a main de agora para cá antes de seguir. O pedido de esperar não vale mais: faça o que o plano pede.]` });
      }
    } catch (e) { log(`Painel: não conferi a espera da tarefa ${numero}: ${e?.message ?? e}`); }
  }
}
