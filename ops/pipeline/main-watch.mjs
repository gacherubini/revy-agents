// The watch of main after a merge the Developer makes ("Mandar na main": an `entrou` with `por: "main"`), issue #101. For up to one hour it reads the
// checks of the merge commit and compares them with the commit before it (`antes`, main before the push): a check that already failed there is not this
// task's fault. A check that newly failed is rerun once (failed jobs only) before the owner hears about it; if it fails again, or can't be rerun, one
// warning goes out, on the card and through the notices. All green: nothing is said.
// Runs on every pipeline tick, never throws, and keeps what must survive a restart in the card events, keyed by the `entrou` id: `main-rerun` (saved
// before asking GitHub, so a run is never rerun twice), `main-quebrou` (the warning, at most one) and `main-watch-end`. When to read is worked out from
// the `entrou` time, so after a restart at most one extra read happens.
import { mascarar, segredosPadrao } from "../common/mask.mjs";
import { tx } from "../common/text.mjs";
import { entrouNaMain, evento, eventos } from "./cards.mjs";
import { repoValido } from "./config.mjs";
import { uma } from "./notices.mjs";
import { numeroDaPR } from "./watchdog.mjs";
import { FALHAS_DE_CI } from "./watchdog-rules.mjs";

const MIN = 60_000;
export const WATCH_MS = 60 * MIN;
// A rerun asked within the hour is followed to its end, up to this much past it.
export const RERUN_GRACE_MS = 30 * MIN;
export const READ_EVERY_MS = 2 * MIN;
// A rerun saved but still on attempt 1 this long after: the server stopped before asking, or GitHub dropped it.
export const LOST_RERUN_MS = 5 * MIN;
// Another merge on the same repo this long before: the warning says it may be either.
export const CLOSE_MERGE_MS = 60 * MIN;
const NAME_MAX = 120, LOG_END = 2000;

const ms = (d) => new Date(d).getTime();
const failed = (c) => FALHAS_DE_CI.includes(c.conclusao);
// Same check: same name, and same workflow and event where GitHub says (`fluxo`).
const same = (a, b) => a.nome === b.nome && (a.fluxo ?? "") === (b.fluxo ?? "");

// The first read waits about as long as the tests take: the slowest finished check on the commit before, minus 2 minutes, kept between 1 and 10.
// Unknown (nothing finished there, or the read failed): 2 minutes.
export function firstWait(parentChecks) {
  const took = (parentChecks ?? []).filter((c) => c.status === "completed" && c.inicio && c.fim).map((c) => ms(c.fim) - ms(c.inicio)).filter((n) => n >= 0);
  if (!took.length) return 2 * MIN;
  return Math.min(10 * MIN, Math.max(MIN, Math.max(...took) - 2 * MIN));
}

const fromDatabase = (banco) => ({
  watched: (desde) => entrouNaMain(banco, desde),
  events: (numero) => eventos(banco, numero),
  note: (numero, tipo, dados) => evento(banco, numero, tipo, dados),
});

// github: the reader of watchdog.mjs (checksDoCommit, paiDoCommit, rodarDeNovo, logDaFalha). avisos: notices.mjs, with `dizer(texto, conversa, { evento })`.
export function createMainWatch({ banco, github, avisos, store = fromDatabase(banco), agora = () => Date.now(), segredos = segredosPadrao }) {
  // entrou id -> { parentSha, parent, wait, slot }: only what can be read again after a restart.
  const memory = new Map();
  const short = (t) => { const s = uma(mascarar(t, segredos())); return s.length > NAME_MAX ? `${s.slice(0, NAME_MAX)}…` : s; };

  async function finish(card, w, motivo) {
    memory.delete(w.id);
    await store.note(card.numero, "main-watch-end", { entrou: w.id, motivo });
  }

  // The latest other Developer merge on the same repo shortly before this one, whose watch is still open or warned.
  function closeMerge(w, all) {
    const since = ms(w.quando), repo = String(w.repo ?? "").toLowerCase();
    const other = all.filter((x) => x.entrou.id !== w.id && String(x.entrou.repo ?? "").toLowerCase() === repo && (x.fim === null || x.fim === "quebrou")
      && ms(x.entrou.quando) < since && since - ms(x.entrou.quando) < CLOSE_MERGE_MS).at(-1);
    return other ? { numero: other.card.numero, titulo: uma(other.card.titulo), min: Math.max(1, Math.round((since - ms(other.entrou.quando)) / MIN)) } : null;
  }

  async function warn(card, w, slug, broken, all) {
    const checks = [];
    for (const { c, repetido } of broken) {
      const log = c.fora === undefined ? mascarar(String((await github.logDaFalha({ slug, id: c.id })) ?? ""), segredos()).slice(-LOG_END) : "";
      checks.push({ nome: short(c.nome), log, repetido, ...(c.fora !== undefined && { url: c.fora }) });
    }
    const outra = closeMerge(w, all);
    // Saved first: a restart after this never warns again.
    await store.note(card.numero, "main-quebrou", { entrou: w.id, quando: new Date(agora()).toISOString(), checks, outra: outra && { numero: outra.numero, titulo: outra.titulo, min: outra.min } });
    const titulo = uma(card.titulo);
    const texto = [
      tx`A main quebrou depois de "${titulo}".`,
      ...checks.map((x) => (x.repetido ? tx`"${x.nome}" falhou de novo.` : tx`"${x.nome}" falhou e não deu para repetir.`)),
      ...(outra ? [tx`Pode ser esta tarefa ou "${outra.titulo}", que entrou ${outra.min} min antes.`] : []),
    ].join(" ");
    // The notice right after: a stop between the two is the only way to miss it (warned at most once, never twice).
    try { await avisos?.dizer(texto, card.conversa, { evento: "main-quebrou" }); } catch (e) { console.error(`main-watch: notice failed: ${e?.message ?? e}`); }
    const lines = [
      ...checks.map((x) => (x.repetido ? `"${x.nome}" passava antes do merge e falhou de novo na main.` : `"${x.nome}" passava antes do merge e falhou na main. Não deu para repetir.`)),
      ...(outra ? [`Pode ser esta tarefa ou "${outra.titulo}" (card #${outra.numero}), que entrou ${outra.min} min antes.`] : []),
    ];
    for (const [i, texto] of lines.entries()) await store.note(card.numero, "andamento", { chave: `main:${w.id}:quebrou:${i}`, texto });
    memory.delete(w.id);
  }

  async function watchOne({ card, entrou: w }, all, now) {
    const slug = numeroDaPR(card.pr)?.slug ?? repoValido(w.repo);
    if (!slug) return finish(card, w, "sem-repo");
    const since = ms(w.quando), late = now >= since + WATCH_MS;
    const m = memory.get(w.id) ?? {};
    memory.set(w.id, m);
    if (!late) {
      m.parentSha ??= w.antes ?? (await github.paiDoCommit({ slug, sha: w.commit })) ?? undefined;
      if (m.parent === undefined && m.parentSha) m.parent = await github.checksDoCommit({ slug, sha: m.parentSha });
      m.wait ??= firstWait(m.parent);
    }
    const wait = m.wait ?? 2 * MIN;
    if (now < since + wait) return;
    const slot = Math.floor((now - since - wait) / READ_EVERY_MS);
    if (m.slot === slot) return;
    m.slot = slot;

    const mine = (await store.events(card.numero)).filter((e) => e.dados?.entrou === w.id);
    if (mine.some((e) => e.tipo === "main-quebrou")) return void memory.delete(w.id);
    const asked = new Map(mine.filter((e) => e.tipo === "main-rerun").map((e) => [e.dados.run, ms(e.quando)]));
    // Past the hour only a rerun already asked is followed; checks still running are dropped quietly.
    if ((late && !asked.size) || now >= since + WATCH_MS + RERUN_GRACE_MS) return finish(card, w, "hora");
    // Late, only checks with a rerun already asked are read, and they don't need the commit before.
    if (!m.parentSha && !late) return;

    const checks = await github.checksDoCommit({ slug, sha: w.commit });
    if (!checks) return; // GitHub unreadable: try at the next read, never "broken"
    if (!checks.length) return Array.isArray(m.parent) && !m.parent.length ? finish(card, w, "sem-testes") : undefined;

    // How the same check ended on the commit before: "failed", "ok" (passed, or wasn't there), or null while it can't be known yet.
    let fresh = false;
    const before = async (c) => {
      let p = m.parent?.find((x) => same(x, c));
      if (!fresh && (!m.parent || (p && p.status !== "completed"))) {
        fresh = true;
        m.parent = (await github.checksDoCommit({ slug, sha: m.parentSha })) ?? m.parent ?? undefined;
        p = m.parent?.find((x) => same(x, c));
      }
      if (!m.parent) return null;
      if (!p) return "ok";
      if (p.status !== "completed") return null;
      return failed(p) ? "failed" : "ok";
    };

    let running = false, rerunning = false;
    const broken = [];
    for (const c of checks) {
      const at = asked.get(c.id);
      if (late && at === undefined) continue;
      if (at !== undefined) {
        if (c.tentativa > 1) {
          if (c.status !== "completed") rerunning = true;
          else if (failed(c)) broken.push({ c, repetido: true });
        } else if (now - at >= LOST_RERUN_MS) broken.push({ c, repetido: false });
        else rerunning = true;
        continue;
      }
      if (c.status !== "completed") { running = true; continue; }
      if (!failed(c)) continue;
      const b = await before(c);
      if (b === null) { running = true; continue; }
      if (b === "failed") continue;
      if (c.fora !== undefined) { broken.push({ c, repetido: false }); continue; }
      await store.note(card.numero, "main-rerun", { entrou: w.id, run: c.id });
      if ((await github.rodarDeNovo({ slug, id: c.id }))?.ok) rerunning = true;
      else broken.push({ c, repetido: false });
    }
    // One warning per merge: it waits for the checks still running, so it names all that broke, but not past the last read of the hour.
    const holding = running && now + READ_EVERY_MS < since + WATCH_MS;
    if (broken.length && !rerunning && !holding) return warn(card, w, slug, broken, all);
    if (!broken.length && !running && !rerunning) return finish(card, w, "verde");
  }

  return {
    // Never throws: runs inside the tick.
    async look() {
      try {
        const now = agora();
        const all = await store.watched(new Date(now - WATCH_MS - RERUN_GRACE_MS - CLOSE_MERGE_MS));
        for (const item of all) {
          if (item.fim !== null) continue;
          try { await watchOne(item, all, now); } catch (e) { console.error(`main-watch: card ${item.card?.numero} failed: ${e?.message ?? e}`); }
        }
      } catch (e) { console.error(`main-watch: ${e?.message ?? e}`); }
    },
  };
}
