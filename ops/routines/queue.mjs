// Queue of event routines: the read state of each source and the items that arrived, in the database (dashboard and timer)
// or in memory (tests). Same interface in both, like vinculosNoBanco/vinculosEmMemoria in approval/routines.mjs.
// Item states: antes (existed when the routine was born), fila, rodando, feito, falhou.

const SOURCE_FIELDS = { consultada: "consultada", falhas: "falhas", avisada: "avisada", baseFeita: "base_feita", gatilho: "gatilho" };
const FINAL_STATES = ["feito", "falhou"];

const toNumber = (v) => (v === null || v === undefined ? null : Number(v));
const fromRow = (r) => ({
  rotina: r.rotina, item: r.item, dados: r.dados, chegou: Number(r.chegou),
  tentativas: Number(r.tentativas), avisadoEspera: !!r.avisado_espera, avisadoLimite: !!r.avisado_limite,
});

// Id format change (A31): `it.herdaDe` is the old id (`slug#n`). If it was already seen and no new id
// (`slug#n@moment`) was, the new id goes in as seen (feito, "migrado") and does not become a new item. With an `@moment`
// already seen, the new id is a real request and follows the normal path.
const MIGRATED = "migrado";

export function databaseQueue(openDatabase) {
  const q = async (sql, values) => (await openDatabase()).consultar(sql, values);
  async function inheritSeen(it, now) {
    const old = (await q("select 1 from rotina_itens where rotina = $1 and item = $2", [it.rotina, it.herdaDe])).rows.length;
    if (!old) return false;
    if ((await q("select 1 from rotina_itens where rotina = $1 and starts_with(item, $2)", [it.rotina, `${it.herdaDe}@`])).rows.length) return false;
    await q("insert into rotina_itens (rotina, item, dados, estado, chegou, terminou, motivo) values ($1, $2, $3, 'feito', $4, $4, $5) on conflict do nothing", [it.rotina, it.id, JSON.stringify(it), now, MIGRATED]);
    return true;
  }
  return {
    async fonte(routine) {
      const r = (await q("select consultada, falhas, avisada, base_feita, gatilho from rotina_fontes where rotina = $1", [routine])).rows[0];
      return r ? { consultada: toNumber(r.consultada), falhas: Number(r.falhas), avisada: !!r.avisada, baseFeita: !!r.base_feita, gatilho: r.gatilho ?? null } : null;
    },
    async gravarFonte(routine, fields) {
      const keys = Object.keys(SOURCE_FIELDS).filter((k) => fields[k] !== undefined);
      const columns = keys.map((k) => SOURCE_FIELDS[k]);
      const values = keys.map((k) => fields[k]);
      const placeholders = columns.map((_, i) => `$${i + 2}`);
      const updateClause = columns.length ? `do update set ${columns.map((c) => `${c} = excluded.${c}`).join(", ")}` : "do nothing";
      await q(`insert into rotina_fontes (rotina${columns.map((c) => `, ${c}`).join("")}) values ($1${placeholders.map((l) => `, ${l}`).join("")}) on conflict (rotina) ${updateClause}`, [routine, ...values]);
    },
    async registrar(rotina, items, { estado, agora, limite = Infinity }) {
      const added = [];
      for (const it of items) {
        if (added.length >= limite) break;
        if (it.herdaDe && await inheritSeen({ ...it, rotina }, agora)) continue;
        const r = await q("insert into rotina_itens (rotina, item, dados, estado, chegou) values ($1, $2, $3, $4, $5) on conflict do nothing returning item", [rotina, it.id, JSON.stringify(it), estado, agora]);
        if (r.rows.length) added.push(r.rows[0].item);
      }
      return added;
    },
    async proximo(routines, now) {
      if (!routines.length) return null;
      const r = (await q("select rotina, item, dados, chegou, tentativas, avisado_espera, avisado_limite from rotina_itens where rotina = any($1) and estado = 'fila' and (retomar_em is null or retomar_em <= $2) order by chegou, rotina, item limit 1", [routines, now])).rows[0];
      return r ? fromRow(r) : null;
    },
    async tomar(routine, item, now) {
      const r = await q("update rotina_itens set estado = 'rodando', comecou = $3, tentativas = tentativas + 1 where rotina = $1 and item = $2 and estado = 'fila' returning item", [routine, item, now]);
      return r.rows.length > 0;
    },
    async concluir(routine, item, { estado, motivo = null, agora }) {
      if (!FINAL_STATES.includes(estado)) throw new Error(`estado final inválido: ${estado}`);
      await q("update rotina_itens set estado = $3, motivo = $4, terminou = $5 where rotina = $1 and item = $2", [routine, item, estado, motivo, agora]);
    },
    // `devolverTentativa`: the item was taken (attempts + 1) but did not get to run the model (the review waiting for CI);
    // the attempt comes back, otherwise 3 waits would count it as "stopped 3 times midway".
    async adiar(routine, item, { retomarEm, motivo = null, devolverTentativa = false }) {
      await q("update rotina_itens set estado = 'fila', retomar_em = $3, motivo = $4, tentativas = case when $5 then greatest(tentativas - 1, 0) else tentativas end where rotina = $1 and item = $2", [routine, item, retomarEm, motivo, devolverTentativa === true]);
    },
    // Delivery state stored on the item (`dados.entrega`), so the rerun knows what the previous execution saw.
    async anotarEntrega(routine, item, fields) {
      const r = await q("update rotina_itens set dados = jsonb_set(dados, '{entrega}', coalesce(dados->'entrega', '{}'::jsonb) || $3::jsonb) where rotina = $1 and item = $2 returning item", [routine, item, JSON.stringify(fields)]);
      return r.rows.length > 0;
    },
    async marcarAvisoDeEspera(routine, item) {
      return (await q("update rotina_itens set avisado_espera = true where rotina = $1 and item = $2 and not avisado_espera returning item", [routine, item])).rows.length > 0;
    },
    async marcarAvisoDoLimite(routine, item) {
      return (await q("update rotina_itens set avisado_limite = true where rotina = $1 and item = $2 and not avisado_limite returning item", [routine, item])).rows.length > 0;
    },
    async liberarAntes(routine, { chegou }) {
      return (await q("update rotina_itens set estado = 'fila' where rotina = $1 and estado = 'antes' and chegou = $2", [routine, chegou])).rowCount;
    },
    // Dashboard boot: only the routines the dashboard runs (claude-code). The agent executor is the timer's and has devolverTravados.
    async devolverRodando({ rotinas }) {
      if (!rotinas?.length) return 0;
      return (await q("update rotina_itens set estado = 'fila' where estado = 'rodando' and rotina = any($1)", [rotinas])).rowCount;
    },
    async devolverTravados({ agora, idadeMs, rotinas }) {
      if (!rotinas?.length) return 0;
      return (await q("update rotina_itens set estado = 'fila' where estado = 'rodando' and comecou <= $1 and rotina = any($2)", [agora - idadeMs, rotinas])).rowCount;
    },
    // What runs now, of every routine (the desktop app asks before restarting).
    async rodando() {
      return (await q("select rotina, item, comecou from rotina_itens where estado = 'rodando' order by comecou, rotina, item")).rows.map((l) => ({ rotina: l.rotina, item: l.item, comecou: toNumber(l.comecou) }));
    },
    async ultimas(routine, n) {
      const r = await q(`select item, dados, estado, motivo, terminou from rotina_itens where rotina = $1 and estado = any($2) and motivo is distinct from '${MIGRATED}' order by terminou desc, item limit $3`, [routine, FINAL_STATES, n]);
      return r.rows.map((l) => ({ item: l.item, dados: l.dados, estado: l.estado, motivo: l.motivo, terminou: toNumber(l.terminou) }));
    },
  };
}

export function memoryQueue() {
  const sources = new Map();
  const items = new Map(); // key routine\0item, in insertion order
  const key = (routine, item) => `${routine}\0${item}`;
  const toItem = (l) => ({ rotina: l.rotina, item: l.item, dados: structuredClone(l.dados), chegou: l.chegou, tentativas: l.tentativas, avisadoEspera: l.avisadoEspera, avisadoLimite: l.avisadoLimite });
  const inheritSeen = (rotina, it, now) => {
    if (!items.has(key(rotina, it.herdaDe))) return false;
    for (const l of items.values()) if (l.rotina === rotina && l.item.startsWith(`${it.herdaDe}@`)) return false;
    items.set(key(rotina, it.id), { rotina, item: it.id, dados: structuredClone(it), estado: "feito", chegou: now, retomarEm: null, comecou: null, terminou: now, motivo: MIGRATED, tentativas: 0, avisadoEspera: false, avisadoLimite: false });
    return true;
  };
  const returnToQueue = (filter) => { let n = 0; for (const l of items.values()) if (l.estado === "rodando" && filter(l)) { l.estado = "fila"; n++; } return n; };
  return {
    async fonte(routine) { return sources.has(routine) ? { ...sources.get(routine) } : null; },
    async gravarFonte(routine, fields) {
      const current = sources.get(routine) ?? { consultada: null, falhas: 0, avisada: false, baseFeita: false, gatilho: null };
      for (const k of Object.keys(SOURCE_FIELDS)) if (fields[k] !== undefined) current[k] = fields[k];
      sources.set(routine, current);
    },
    async registrar(rotina, list, { estado, agora, limite = Infinity }) {
      const added = [];
      for (const it of list) {
        if (added.length >= limite) break;
        if (items.has(key(rotina, it.id))) continue;
        if (it.herdaDe && inheritSeen(rotina, it, agora)) continue;
        items.set(key(rotina, it.id), { rotina, item: it.id, dados: structuredClone(it), estado, chegou: agora, retomarEm: null, comecou: null, terminou: null, motivo: null, tentativas: 0, avisadoEspera: false, avisadoLimite: false });
        added.push(it.id);
      }
      return added;
    },
    async proximo(routines, now) {
      const found = [...items.values()].filter((l) => routines.includes(l.rotina) && l.estado === "fila" && (l.retomarEm === null || l.retomarEm <= now));
      found.sort((a, b) => a.chegou - b.chegou || (a.rotina < b.rotina ? -1 : a.rotina > b.rotina ? 1 : a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
      return found[0] ? toItem(found[0]) : null;
    },
    async tomar(routine, item, now) {
      const l = items.get(key(routine, item));
      if (!l || l.estado !== "fila") return false;
      l.estado = "rodando"; l.comecou = now; l.tentativas++;
      return true;
    },
    async concluir(routine, item, { estado, motivo = null, agora }) {
      if (!FINAL_STATES.includes(estado)) throw new Error(`estado final inválido: ${estado}`);
      const l = items.get(key(routine, item));
      if (l) Object.assign(l, { estado, motivo, terminou: agora });
    },
    async adiar(routine, item, { retomarEm, motivo = null, devolverTentativa = false }) {
      const l = items.get(key(routine, item));
      if (l) Object.assign(l, { estado: "fila", retomarEm, motivo, ...(devolverTentativa === true && { tentativas: Math.max(l.tentativas - 1, 0) }) });
    },
    async anotarEntrega(routine, item, fields) {
      const l = items.get(key(routine, item));
      if (!l) return false;
      l.dados.entrega = { ...(l.dados.entrega ?? {}), ...structuredClone(fields) };
      return true;
    },
    async marcarAvisoDeEspera(routine, item) {
      const l = items.get(key(routine, item));
      if (!l || l.avisadoEspera) return false;
      l.avisadoEspera = true;
      return true;
    },
    async marcarAvisoDoLimite(routine, item) {
      const l = items.get(key(routine, item));
      if (!l || l.avisadoLimite) return false;
      l.avisadoLimite = true;
      return true;
    },
    async liberarAntes(routine, { chegou }) {
      let n = 0;
      for (const l of items.values()) if (l.rotina === routine && l.estado === "antes" && l.chegou === chegou) { l.estado = "fila"; n++; }
      return n;
    },
    async devolverRodando({ rotinas }) { return rotinas?.length ? returnToQueue((l) => rotinas.includes(l.rotina)) : 0; },
    async devolverTravados({ agora, idadeMs, rotinas }) { return rotinas?.length ? returnToQueue((l) => rotinas.includes(l.rotina) && l.comecou !== null && l.comecou <= agora - idadeMs) : 0; },
    async rodando() {
      return [...items.values()].filter((l) => l.estado === "rodando").sort((a, b) => a.comecou - b.comecou).map((l) => ({ rotina: l.rotina, item: l.item, comecou: l.comecou }));
    },
    async ultimas(routine, n) {
      return [...items.values()].filter((l) => l.rotina === routine && FINAL_STATES.includes(l.estado) && l.motivo !== MIGRATED)
        .sort((a, b) => b.terminou - a.terminou || (a.item < b.item ? -1 : a.item > b.item ? 1 : 0)).slice(0, n)
        .map((l) => ({ item: l.item, dados: structuredClone(l.dados), estado: l.estado, motivo: l.motivo, terminou: l.terminou }));
    },
  };
}
