// A chat that waits for the Claude limit to reset (issue #158). The person asks for it on the limit message; at `retomarEm` the
// dashboard sends again the same message that hit the limit (text and attachments) and the reply goes into the history.
//
// The wait lives in the database (chat_waits), so it survives a restart. A tick takes the due ones, switching `waiting` to
// `sending` in one statement: two ticks never take the same one. A row still `sending` on start is a send the restart cut:
// it leaves without going again, because sending twice is worse than not sending.

export const NA_HORA_OCUPADA = '_Na hora marcada a conversa estava ocupada, então não mandei sua mensagem de novo._';
export const REINICIOU_NO_ENVIO = '_O painel reiniciou na hora de mandar sua mensagem e não deu para saber se ela foi. Confira antes de mandar de novo._';
export const MANDADA_DE_NOVO = '_Mandei sua mensagem de novo quando o limite voltou._';
export const NAO_MANDEI = (motivo) => `_Na hora marcada não consegui mandar sua mensagem de novo: ${motivo}_`;
// A reset time already gone, with the limit still on: tries again in a minute, not on every tick.
const PAUSA_MINIMA = 60_000;

const daLinha = (r) => ({ pessoa: r.person, conversa: r.chat, retomarEm: r.resume_at.getTime(), turno: r.turn });

export function esperasNoBanco(banco) {
  const abrir = typeof banco === 'function' ? banco : async () => banco;
  const q = async (sql, params) => (await abrir()).consultar(sql, params);
  return {
    async pedir({ pessoa, conversa, retomarEm, turno, substituir = false }) {
      return (await abrir()).transacao(async (c) => {
        const { rows: [outra] } = await c("select chat, resume_at from chat_waits where person = $1 and chat <> $2 and state = 'waiting' for update", [pessoa, conversa]);
        if (outra && !substituir) return { outra: { conversa: outra.chat, retomarEm: outra.resume_at.getTime() } };
        if (outra) await c('delete from chat_waits where chat = $1', [outra.chat]);
        await c(`insert into chat_waits (chat, person, resume_at, turn) values ($1, $2, to_timestamp($3 / 1000.0), $4)
          on conflict (chat) do update set person = excluded.person, resume_at = excluded.resume_at, turn = excluded.turn, state = 'waiting', again = false, created = now()`, [conversa, pessoa, retomarEm, JSON.stringify(turno)]);
        return outra ? { deixou: outra.chat } : {};
      });
    },
    async cancelar(pessoa, conversa) { await q('delete from chat_waits where person = $1 and chat = $2', [pessoa, conversa]); },
    async daConversa(pessoa, conversa) {
      const { rows: [r] } = await q('select resume_at, again from chat_waits where person = $1 and chat = $2', [pessoa, conversa]);
      return r ? { retomarEm: r.resume_at.getTime(), deNovo: r.again } : null;
    },
    // The person's one waiting chat (the sidebar shows its clock), or null.
    async daPessoa(pessoa) {
      const { rows: [r] } = await q("select chat, resume_at from chat_waits where person = $1 and state = 'waiting'", [pessoa]);
      return r ? { conversa: r.chat, retomarEm: r.resume_at.getTime() } : null;
    },
    async tomarVencidas(agora) {
      const { rows } = await q("update chat_waits set state = 'sending' where state = 'waiting' and resume_at <= to_timestamp($1 / 1000.0) returning *", [agora]);
      return rows.map(daLinha);
    },
    async reagendar(pessoa, conversa, retomarEm) {
      await q("update chat_waits set state = 'waiting', resume_at = to_timestamp($3 / 1000.0), again = true where person = $1 and chat = $2 and state = 'sending'", [pessoa, conversa, retomarEm]);
    },
    async apagar(pessoa, conversa) { await q('delete from chat_waits where person = $1 and chat = $2', [pessoa, conversa]); },
    async soltarPresas() {
      const { rows } = await q("delete from chat_waits where state = 'sending' returning *");
      return rows.map(daLinha);
    },
  };
}

// `rodar(turno)`: the send, by the same path as the restart resume. `gravar(turno, r)`: the exchange in the history.
// `anotar(turno, nota)`: a dashboard line in the chat.
export function criarEsperas({ guardadas, agora = Date.now, rodar, gravar, anotar, log = (m) => console.error(m) }) {
  async function mandar({ pessoa, conversa, turno }) {
    let r;
    try { r = await rodar(turno); } catch (e) {
      if (e?.status === 429 && Number.isFinite(e.voltaEm)) {
        try { await guardadas.reagendar(pessoa, conversa, Math.max(e.voltaEm, agora() + PAUSA_MINIMA)); return; } catch (falha) { log(`Painel: a espera da conversa ${conversa} não foi reagendada: ${falha?.message ?? falha}`); }
      }
      await guardadas.apagar(pessoa, conversa);
      await anotar(turno, e?.status === 429 ? e.message : e?.codigo === 'chat-busy' ? NA_HORA_OCUPADA : NAO_MANDEI(e?.message ?? String(e)));
      return;
    }
    try { await gravar(turno, r); } finally { await guardadas.apagar(pessoa, conversa); }
  }
  return {
    pedir: (pedido) => guardadas.pedir(pedido),
    cancelar: (pessoa, conversa) => guardadas.cancelar(pessoa, conversa),
    daConversa: (pessoa, conversa) => guardadas.daConversa(pessoa, conversa),
    daPessoa: (pessoa) => guardadas.daPessoa(pessoa),
    async tique() {
      for (const w of await guardadas.tomarVencidas(agora())) {
        try { await mandar(w); } catch (e) { log(`Painel: a conversa ${w.conversa} não continuou depois do limite: ${e?.message ?? e}`); }
      }
    },
    async recuperar() {
      for (const w of await guardadas.soltarPresas()) await anotar(w.turno, REINICIOU_NO_ENVIO);
    },
  };
}
