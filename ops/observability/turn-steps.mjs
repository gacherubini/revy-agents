// The step by step of a reply for the Monitor screen, taken from the conversation step file (ops/agent/steps.mjs). Only the closed-list
// name, when it started, how long it took and whether it worked leave: request, output, text and thinking stay on the server.
import { lerTurnos } from "../agent/steps.mjs";
import { mascarar } from "../common/mask.mjs";
import { fraseDoPasso } from "../../site/public/card.mjs";
import { fimDaSaida, juntar, novoPassos } from "../../site/public/steps.mjs";

// The reply record and the file's `inicio` are written at slightly different times.
const SLACK_MS = 5000;
const ERROR_BYTES = 290; // with the cut's "…", up to 300 characters

function turnInFile(stateFolder, { sessao, quando, duracao }) {
  const from = Date.parse(quando), until = from + (duracao ?? 0);
  const nearby = lerTurnos(stateFolder, sessao, { limite: Infinity, abertos: true })
    .filter((t) => t.desde <= until + SLACK_MS && (t.fim ?? t.eventos.at(-1).t) >= from - SLACK_MS);
  return nearby.sort((a, b) => Math.abs(a.desde - from) - Math.abs(b.desde - from))[0] ?? null;
}

// The label may carry an agent or skill name: here the generic list name counts.
const nameOf = (label) => (/^(Perguntei|Não consegui perguntar) ao /.test(label) ? "Perguntando a um agente" : label.startsWith("Usando a skill ") ? "Seguindo um procedimento" : fraseDoPasso(label));

/** `turn`: { sessao, quando, duracao, resultado } (turnById, in reading.mjs). `comErro`: the conversation belongs to the asker, and the step that
 * failed carries the end of the output, masked. null: the file no longer has this reply. */
export function turnSteps(stateFolder, turn, { comErro = false } = {}) {
  const t = turnInFile(stateFolder, turn);
  if (!t) return null;
  const { passos, modelos } = juntar(novoPassos(), t.eventos);
  const end = t.fim ?? Math.max(t.desde + (turn.duracao ?? 0), t.eventos.at(-1).t), closedAt = new Map(t.eventos.filter((e) => e.tipo === "passo" && e.fase === "fim").map((e) => [e.id, e.t]));
  // What stayed open lasted until the end of the reply, and is only an error if it failed.
  const item = (nome, tipo, { desde = t.desde, ms }, open, ok) => ({ nome, tipo, desde: Math.max(0, desde - t.desde), ms: Math.max(0, open ? end - desde : ms ?? 0), ok: open ? turn.resultado !== "falhou" : ok });
  return [
    ...(modelos ?? []).map((m) => item("Pensando", "modelo", m, m.ms === undefined, true)),
    ...passos.filter((p) => typeof p.rotulo === "string" && !p.divisor).map((p) => {
      const ok = p.ok !== false || Boolean(p.sim); // barred waiting for the yes is not a failure
      const step = item(nameOf(p.rotulo), "ferramenta", { desde: p.desde, ms: p.ms ?? (closedAt.get(p.id) ?? 0) - (p.desde ?? 0) }, p.ok === undefined, ok);
      const erro = comErro && !ok && p.saida ? fimDaSaida(mascarar(p.saida), { bytes: ERROR_BYTES }) : "";
      return erro ? { ...step, erro } : step;
    }),
  ].sort((a, b) => a.desde - b.desde);
}
