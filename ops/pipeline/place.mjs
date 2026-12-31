// Is there room for one more background card now, and why one waits. Pure functions; resources.mjs measures,
// machine-limits.mjs says how many this computer takes and despacharFila (pipeline.mjs) decides.
import { tx } from "../../site/public/language.mjs";
import { taskCost } from "./machine-limits.mjs";
import { cabeMais } from "./resources.mjs";

// A card that just started does not yet use the memory it will use: another only starts after this.
export const ENTRE_PARTIDAS = 45_000;

// Is there memory now for one more card writing code? The CPU does not count: another card's tests fill it, and writing code does not need it.
// Tests and browser ask for their own room (heavy-turn.mjs). Without a measure, no.
export const cabeOutroCard = (r) => cabeMais(r, 1, { cada: taskCost(r) });

// Up to 0.6.2 a card waited for another that touched the same files. One in the database, or from an app not updated yet, still says so: the other's number.
export const cardDaEspera = (motivo) => Number(/^Esperando o card (\d+) terminar: /.exec(motivo ?? "")?.[1]) || null;
// Why the queue holds a card. Stays in the card reason, and the screen shows it.
export const ESPERA = Object.freeze({
  partida: tx("Já vai começar: outra tarefa acabou de sair, e elas começam uma de cada vez."),
  lugar: tx("Esperando outra tarefa terminar: este computador já está com o máximo ao mesmo tempo."),
  folga: tx("Esperando folga: o computador está com pouca memória livre."),
});
// What `folga` said while the CPU also counted: a card waiting since then still has it in the database.
const FOLGA_ANTIGA = tx("Esperando folga: o computador está com pouca memória livre ou muito ocupado.");
export const ehEspera = (motivo) => cardDaEspera(motivo) !== null || Object.values(ESPERA).includes(motivo) || motivo === FOLGA_ANTIGA;
