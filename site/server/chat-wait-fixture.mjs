// The same rules the table keeps (one waiting chat per person, `sending` taken by one tick only), in memory, for runs without Postgres.
export function esperasNaMemoria() {
  const linhas = new Map();
  return {
    async pedir({ pessoa, conversa, retomarEm, turno, substituir = false }) {
      const outra = [...linhas.values()].find((w) => w.pessoa === pessoa && w.conversa !== conversa && w.estado === 'waiting');
      if (outra && !substituir) return { outra: { conversa: outra.conversa, retomarEm: outra.retomarEm } };
      if (outra) linhas.delete(outra.conversa);
      linhas.set(conversa, { pessoa, conversa, retomarEm, turno, estado: 'waiting', deNovo: false });
      return outra ? { deixou: outra.conversa } : {};
    },
    async cancelar(pessoa, conversa) { if (linhas.get(conversa)?.pessoa === pessoa) linhas.delete(conversa); },
    async daConversa(pessoa, conversa) { const w = linhas.get(conversa); return w?.pessoa === pessoa ? { retomarEm: w.retomarEm, deNovo: w.deNovo } : null; },
    async daPessoa(pessoa) { const w = [...linhas.values()].find((x) => x.pessoa === pessoa && x.estado === 'waiting'); return w ? { conversa: w.conversa, retomarEm: w.retomarEm } : null; },
    async tomarVencidas(agora) { return [...linhas.values()].filter((w) => w.estado === 'waiting' && w.retomarEm <= agora).map((w) => { w.estado = 'sending'; return { ...w }; }); },
    async reagendar(pessoa, conversa, retomarEm) { const w = linhas.get(conversa); if (w?.estado === 'sending') Object.assign(w, { estado: 'waiting', retomarEm, deNovo: true }); },
    async apagar(pessoa, conversa) { linhas.delete(conversa); },
    async soltarPresas() { const presas = [...linhas.values()].filter((w) => w.estado === 'sending'); for (const w of presas) linhas.delete(w.conversa); return presas; },
  };
}
