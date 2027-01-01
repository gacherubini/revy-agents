// The rehearsal before "Acts on its own": what would have happened with last week's requests if the agent had been turned on. Each request keeps
// `wouldPass`, written when it was created (approval.mjs, rehearsalNote): later only the fingerprint of the parameters is left. Nothing here
// decides anything, and it says nothing about next week.
import { agenteDaEntrada, lerAgentes } from "../agent/agents.mjs";
import { acaoDoTitulo, GUARDA_MS } from "./approval.mjs";
import { PERGUNTA } from "./autonomy-database.mjs";

/**
 * The last seven days of the agent `id`, from everyone who uses it: { total, alone, unanswered, refused }. `alone` would have gone out without
 * asking; of those, `unanswered` got no answer and `refused` are the ones a person said no to, the newest first. `born`: the agent's criadoEm, since a deleted agent's requests are
 * not those of another with the same id. Requests without a note, such as reviews, are not the switch's and do not count.
 */
export async function rehearsal(registro, { id, born }, agora = Date.now()) {
  const since = Math.max(agora - GUARDA_MS, Date.parse(born) || 0);
  const noted = (await registro.listar(agora - GUARDA_MS)).filter((r) => typeof r.wouldPass === "boolean" && r.criado >= since && agenteDaEntrada(r.agente ?? "") === id);
  const alone = noted.filter((r) => r.wouldPass);
  const refused = alone.filter((r) => r.estado === "recusado").sort((a, b) => b.criado - a.criado);
  const unanswered = alone.filter((r) => r.estado === "expirado" || r.estado === "pendente").length;
  return { total: noted.length, alone: alone.length, unanswered, refused: refused.map((r) => ({ id: r.id, action: acaoDoTitulo(r.titulo), where: r.onde ?? "", when: r.criado })) };
}

// Adds the rehearsal to an agent's sheet while its switch is off. Database down: the sheet goes without it.
export async function withRehearsal({ raiz, registro, agentes, agora = Date.now() }) {
  const born = (id) => lerAgentes(raiz)[id]?.criadoEm;
  return Promise.all(agentes.map(async (a) => {
    if (a.autonomia !== PERGUNTA) return a;
    try { return { ...a, rehearsal: await rehearsal(registro, { id: a.id, born: born(a.id) }, agora) }; } catch { return a; }
  }));
}
