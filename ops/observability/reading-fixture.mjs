// Fake rows of the `turnos` table and a workspace with a chosen time zone, for the Monitor screen tests.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const COLUMNS = ["quando", "pessoa", "agente", "canal", "motor", "modelo", "sessao", "conversa", "rotina", "card", "etapa", "duracao_ms", "primeira_ms", "entrada", "saida", "cache_lido", "cache_escrito", "custo", "ferramentas", "resultado", "motivo", "erro"];
let n = 0;
/** Writes the rows (only what differs from the default) and returns the ids, in the given order. */
export async function writeTurns(database, turns) {
  const all = turns.map((l) => ({ pessoa: "ana", agente: "revy", canal: "painel", motor: "openclaw", sessao: `s${++n}`, duracao_ms: 1000, resultado: "ok", ferramentas: [], ...l }));
  const { rows } = await database.consultar(`insert into turnos (${COLUMNS}) select ${COLUMNS} from jsonb_populate_recordset(null::turnos, $1::jsonb) returning id`, [JSON.stringify(all)]);
  return rows.map((r) => Number(r.id));
}
export async function writeConversation(database, { id, pessoa = "ana", titulo = "Conversa", oculta = false }) {
  await database.consultar("insert into conversas (id, pessoa, titulo, oculta) values ($1, $2, $3, $4)", [id, pessoa, titulo, oculta]);
  return id;
}

/** The home clock in this time zone, until the end of the test (ops/common/timezone.mjs reads config/cliente.json from BRAIN_RAIZ). */
export function useTimeZone(t, fuso) {
  const root = mkdtempSync(join(tmpdir(), "monitor-fuso-")), previous = process.env.BRAIN_RAIZ;
  mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config", "cliente.json"), JSON.stringify({ fuso }));
  process.env.BRAIN_RAIZ = root;
  t.after(() => {
    if (previous === undefined) delete process.env.BRAIN_RAIZ; else process.env.BRAIN_RAIZ = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 });
  });
  return root;
}
