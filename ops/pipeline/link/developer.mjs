// The server's half of the Developer on the person's own computer, in one piece for the dashboard: the link, who is connected, and what home may ask besides the
// cards: the conversation, the notices, the live steps, the published plan and the context. Everything checks that the card runs on the computer that asks.
import { atPlace, cardDaConversa, evento, eventosDosCards, lerCard, listarCards } from "../cards.mjs";
import { recordTurn } from "../../observability/turns.mjs";
import { apagarPastas, publicar, removePlan } from "../folder.mjs";
import { SWAPPED } from "../stages.mjs";
import { createComputers } from "./computers.mjs";
import { contextFor } from "./context.mjs";
import { serverFiles } from "./files.mjs";
import { pipelineByPlace } from "./router.mjs";
import { createLink } from "./server.mjs";
import { erro } from "../../common/util.mjs";

const MAX_STEPS = 500, NOTICES = ["dizer", "depois", "pergunta", "plano", "resposta"];
const TELL_AFTER_MS = 10 * 60_000;
const AWAY = "Esperando o seu computador ligar.", PAUSED = "Pausado no seu computador.", GONE = "O computador desta tarefa foi removido.";
const KEPT = "Guardei. Faço assim que o seu computador ligar.", CLOSED = ["feito", "cancelado"];
const OLD_APP = "Esperando você atualizar o aplicativo do Revy no seu computador.", OLD_SERVER = "Esperando você atualizar o Revy do servidor.";
const AWAY_NOTICE = (n) => (n === 1 ? "O seu computador está desligado ou sem internet, e uma tarefa do Desenvolvedor espera por ele:" : `O seu computador está desligado ou sem internet, e ${n} tarefas do Desenvolvedor esperam por ele:`);
const APP_ELSEWHERE = "Atualize o aplicativo do Revy no seu computador para abrir o app por aqui.";
const FAILED = (why) => `Não consegui fazer o que você pediu: ${why}`;
const refuse = () => Object.assign(new Error("this card does not run here"), { status: 404 });
const brief = (v, max = 400) => (typeof v === "string" ? v.slice(0, max) : v === null || typeof v === "boolean" || Number.isFinite(v) ? v : undefined);

// The account that computer says is signed in on it, only with what the screen uses; null: not an answer.
const claudeSaid = (v) => (["out", "unknown"].includes(v?.state) ? { state: v.state } : v?.state === "signed" ? { state: "signed", ...Object.fromEntries(["email", "plan", "org"].map((k) => [k, typeof v[k] === "string" ? v[k].slice(0, 200) : null])) } : null);

// How the app opened there is, as home-apps.mjs says it, only with what the screen uses; null: none.
function appSaid(v) {
  if (!Number.isSafeInteger(v?.numero) || !["abrindo", "aberto", "erro"].includes(v.estado)) return null;
  const text = (x, max) => (typeof x === "string" ? x.slice(0, max) : undefined), number = (x) => (Number.isFinite(x) ? x : null);
  const about = {
    abrindo: () => ({ passo: number(v.passo) ?? 0, progresso: number(v.progresso) ?? 0, faltaS: number(v.faltaS) }),
    aberto: () => ({ acesso: (Array.isArray(v.acesso) ? v.acesso : []).slice(0, 5).filter((a) => typeof a?.usuario === "string").map((a) => ({ usuario: text(a.usuario, 200), ...(typeof a.senha === "string" && { senha: text(a.senha, 200) }) })),
      ...(typeof v.prCommit === "string" && { prCommit: text(v.prCommit, 64) }) }),
    erro: () => ({ motivo: text(v.motivo, 40) ?? "parou", ...(typeof v.detalhe === "string" && { detalhe: text(v.detalhe, 80) }), arrumar: v.arrumar === true }),
  };
  return { numero: v.numero, tarefa: v.tarefa === true, saida: text(v.saida, 3000) ?? "", estado: { estado: v.estado, ...about[v.estado]() } };
}

// `avisos`: the dashboard's (notices.mjs). `writeStep(conversa, evento, t)`: the file the live screen reads. `placeOf(agente)`: its cards go to the person's computer.
export function developerAtHome({ raiz, banco, local, conversas, avisos = null, writeStep = () => {}, sincronizar, placeOf, waitMs, writeTurn = (row) => recordTurn(raiz, row) }) {
  const computers = createComputers({ banco }), files = serverFiles({ raiz, banco }), talks = new Map();
  let running = [], one = null, now = null, app = null; // `app`: { computer, ...appSaid }

  const cardOf = async (c, numero) => { const card = Number.isSafeInteger(numero) && numero > 0 ? await lerCard(banco, numero) : null; if (card?.computer !== c.id) throw refuse(); return card; };
  // The conversation of a card of that computer: { pessoa, card }. Asked at every step, so kept.
  async function talkOf(c, conversa) {
    const key = `${c.id} ${conversa}`;
    if (!talks.has(key)) {
      const card = typeof conversa === "string" && /^[0-9a-f-]{36}$/i.test(conversa) ? await cardDaConversa(banco, conversa) : null;
      if (card?.computer !== c.id) throw refuse();
      if (talks.size > 500) talks.clear();
      talks.set(key, card);
    }
    return talks.get(key);
  }
  // The notice says what home saw when it asked: the card may have moved since.
  const asSeen = async (c, seen) => ({ ...(await cardOf(c, seen?.numero)), estado: brief(seen.estado, 40), motivo: brief(seen.motivo, 4000) ?? null, ...(typeof seen.pr === "string" && { pr: seen.pr }) });
  const notice = {
    dizer: async (c, texto, conversa, o) => { await talkOf(c, conversa); return avisos?.dizer(texto, conversa, o); },
    depois: async (c, antes, depois) => avisos?.depois(brief(antes?.estado ?? antes, 40), await asSeen(c, depois)),
    pergunta: async (c, card, lista, o) => avisos?.pergunta(await asSeen(c, card), lista, o),
    plano: async (c, card) => avisos?.plano(await asSeen(c, card)),
    resposta: async (c, card, fala) => avisos?.resposta(await asSeen(c, card), fala),
  };
  async function heard(c, said) {
    const claude = claudeSaid(said);
    // Not being able to tell now does not erase what it said before.
    if (!claude || (claude.state === "unknown" && c.claude) || JSON.stringify(claude) === JSON.stringify(claudeSaid(c.claude))) return;
    await computers.signedIn(c.id, claude); await look();
  }
  // Only about a card that runs there.
  async function heardApp(c, said) {
    const v = appSaid(said);
    if (v && v.numero !== app?.numero) await cardOf(c, v.numero);
    app = v && { computer: c.id, ...v };
  }
  const services = {
    ...files.services,
    ...Object.fromEntries(NOTICES.map((n) => [`avisos.${n}`, async (...a) => (await notice[n](...a)) ?? null])),
    "conversas.registrar": async (c, pessoa, talk, o) => { const card = await talkOf(c, talk?.id); return conversas.registrar(card.pessoa, { ...talk, agente: card.agente }, o); },
    "conversas.renomear": async (c, pessoa, conversa, ...rest) => { const card = await talkOf(c, conversa); return conversas.renomear?.(card.pessoa, conversa, ...rest) ?? null; },
    steps: async (c, list) => {
      for (const [conversa, event, t] of (Array.isArray(list) ? list : []).slice(0, MAX_STEPS)) { try { await talkOf(c, conversa); } catch { continue; } writeStep(conversa, event, t); }
      return null;
    },
    // One reply of a card, for the Monitor. Whose it is comes from the card, never from what that computer says. The same row twice stays one.
    turn: async (c, row) => {
      const card = await cardOf(c, row?.card);
      await writeTurn({ ...row, pessoa: card.pessoa, agente: card.agente, conversa: card.conversa, card: card.numero, canal: "fabrica", motor: "claude-code", rotina: null });
      return null;
    },
    context: async (c, version) => { const all = contextFor(raiz); return all.version === version ? null : all; },
    publish: async (c, numero) => publicar(raiz, await cardOf(c, numero), { sincronizar }),
    // Removed on that computer, by the person.
    leave: async (c) => { await drop(c.id); return true; },
    // What is alive there, for the screens: sent when it changes, and from time to time.
    alive: async (c, { cards = {}, talks: list = [], now: theirs = Date.now(), pause = false, claude = null, app: opened = null } = {}) => {
      const own = [];
      for (const t of (Array.isArray(list) ? list : []).slice(0, 50)) { try { const card = await talkOf(c, t?.conversa); own.push({ ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, brief(v)]).filter(([, v]) => v !== undefined)), dono: card.pessoa, card: card.numero }); } catch { /* not of that computer */ } }
      running = own; one.alive(c, cards, theirs);
      if (c.paused !== (pause === true)) { await computers.pause(c.id, pause === true); await look(); }
      await heardApp(c, opened).catch(() => { app = null; });
      await heard(c, claude);
      return null;
    },
  };
  // What home removed from a card's folder, the copy here loses too: seven days after the end, when it says it cleaned, and the old plan when the card changed repository.
  // This runs after every write, also one that changed nothing, so the card is read again.
  // A repeated request skips the write and its ownership check, so whose card it is is checked here again.
  async function written(c, name, args) {
    if (!["mudar", "mudarComAntes"].includes(name)) return;
    const [told, change] = args[2]?.event ?? [];
    if (told !== SWAPPED && !args[1]?.limpoEm) return;
    const card = await lerCard(banco, args[0]);
    if (card?.computer !== c.id) return;
    if (told === SWAPPED && card.repo === change.to) {
      const gone = removePlan(raiz, args[0]);
      if (gone.length) await sincronizar({ raiz, mensagem: `Remove the old plan of card ${args[0]}`, apenas: gone });
    }
    if (!args[1]?.limpoEm) return;
    const { removidos } = apagarPastas(raiz, card);
    if (removidos.length) await sincronizar({ raiz, mensagem: "Remove old card folders", apenas: removidos });
  }
  // Whoever asked is no longer waiting for the answer: the card says it, and the notice reaches the phone.
  async function late(c, { card: numero }, error) {
    if (!numero) return;
    const card = await cardOf(c, numero), texto = FAILED(brief(error.message));
    await evento(banco, numero, "aviso", { texto });
    await avisos?.dizer(texto, card.conversa);
  }
  const link = createLink({ banco, computers, services, files, late: (...a) => late(...a).catch((e) => console.warn(`developer at home: notice failed: ${e?.message ?? e}`)), written: (...a) => written(...a).catch((e) => console.warn(`developer at home: cleaning failed: ${e?.message ?? e}`)), ...(waitMs && { waitMs }) });
  // What was kept for later shows at once, without waiting for the next look.
  const asking = { ...link, ask: async (...a) => { const r = await link.ask(...a); if (r?.waiting) await look(); return r; } };
  one = pipelineByPlace({ raiz, banco, local, link: asking, computers, placeOf });
  async function drop(id) { const gone = await computers.remove(id); if (gone) { running = []; app = null; one.forget({ id }); link.hangUp(id); await look(); } return gone; }
  // Who is connected, kept for the screens, which ask for every card at once. `null` before the first look.
  const look = async () => {
    const [computer, { rows }] = await Promise.all([computers.current(), banco.consultar("select distinct card from developer_link_actions where done is null and card is not null and name <> 'adotar'")]);
    now = { computer, kept: new Set(rows.map((r) => Number(r.card))) };
  };
  const WORKS = ["grill", "fazendo", "na-fila"];
  // A card stopped because its computer is away: told once for each time it goes away.
  async function tell() {
    await look();
    const c = now.computer;
    if (!c || link.online(c.id) || c.paused || Date.now() - new Date(c.lastSeen ?? c.created) < TELL_AFTER_MS) return;
    const since = new Date(c.lastSeen ?? c.created).toISOString();
    const waiting = (await listarCards(atPlace(banco, c.id), { estados: WORKS }));
    if (!waiting.length) return;
    const said = await eventosDosCards(banco, waiting.map((x) => x.numero), ["computer-away"]);
    if ([...said.values()].flat().some((e) => e.dados.since === since)) return;
    await evento(banco, waiting[0].numero, "computer-away", { since });
    await avisos?.dizer(AWAY_NOTICE(waiting.length), waiting[0].conversa);
  }
  const quiet = (fn) => () => fn().catch(() => { /* database down: next time */ });
  const clocks = [setInterval(quiet(look), 5000), setInterval(quiet(tell), 60_000), setInterval(quiet(() => link.prune()), 6 * 3_600_000)];
  for (const x of clocks) x.unref?.();
  quiet(look)();
  // The app of a card that ran there (home-apps.mjs): asked now or refused, never kept for later.
  const appOf = (card, tarefa) => (app && app.computer === card.computer && app.numero === card.numero && app.tarefa === tarefa && link.online(app.computer) ? app : null);
  async function askApp(what, card, o = {}) {
    const c = await computers.current();
    if (c?.id !== card.computer) throw erro(409, GONE);
    // 400: an app from before this does not know the question.
    const said = await link.ask(c.id, `look.app.${what}`, [card.numero, o], { later: false }).catch((e) => { throw e?.status === 400 ? erro(409, APP_ELSEWHERE) : e; });
    await heardApp(c, said);
  }
  const apps = {
    situacao: (card, tarefa = false) => appOf(card, tarefa)?.estado ?? { estado: "pronto" },
    erroDe: (card, tarefa = false) => { const a = appOf(card, tarefa); return a?.estado.estado === "erro" ? { numero: a.numero, motivo: a.estado.motivo, saida: a.saida } : null; },
    abrir: (card, { tarefa = false, commit = null } = {}) => askApp("open", card, { tarefa, commit }),
    entrar: (card, tarefa = false) => askApp("enter", card, { tarefa }),
    parar: (card) => askApp("stop", card),
    pedir: (card, tipo) => askApp("ask", card, { tipo }),
    // Opening one on the server: the one there closes, if it can be reached.
    async fechar() { if (app && link.online(app.computer)) await link.ask(app.computer, "look.app.stop", [app.numero], { later: false, ms: 5000 }).catch(() => {}); app = null; },
  };
  return {
    apps, esteira: one, computers: { ...computers, connect: async (o) => { const r = await computers.connect(o); await look(); return r; } }, link, tell,
    nameOf: (card) => (now?.computer?.id === card.computer ? now.computer.name : null),
    // Why a card of the person's computer is still, for the same place on screen as the wait for the turn to test: { frase, tipo, desde }, or null.
    // `asking`: it waits for the person's answer, so only an answer already given and kept counts.
    waitOf(card, asking = false) {
      if (!card.computer || !now || CLOSED.includes(card.estado)) return null;
      const kept = now.kept.has(card.numero);
      if (!kept && (asking || !WORKS.includes(card.estado))) return null;
      const c = now.computer, since = new Date(c?.lastSeen ?? card.atualizado ?? 0).getTime(), wait = (frase) => ({ frase, tipo: "computador", desde: since });
      if (c?.id !== card.computer) return wait(GONE);
      if (link.updateOf(c.id)) return wait(link.updateOf(c.id) === "computer" ? OLD_APP : OLD_SERVER);
      if (c.paused) return wait(PAUSED);
      return link.online(c.id) ? null : wait(kept ? KEPT : AWAY);
    },
    // The conversations running there, as claudeCode.andamento lists those here.
    andamento: (pessoa) => running.filter((t) => t.dono === pessoa),
    // `fresh`: asks the computer now which Claude account is signed in on it, instead of the last it said. Without an answer (off, an older app) that one stays.
    async status({ fresh = false } = {}) {
      let c = await computers.current();
      if (fresh && c && link.online(c.id)) {
        const said = await link.ask(c.id, "look.claude", [], { later: false, ms: 8000 }).catch(() => null);
        if (said) { await heard(c, said); c = await computers.current(); }
      }
      return c && { id: c.id, name: c.name, platform: c.platform, connected: link.online(c.id), update: link.updateOf(c.id), paused: c.paused, lastSeen: c.lastSeen, claude: c.claude };
    },
    remove: (id) => drop(id),
    close() { for (const x of clocks) clearInterval(x); link.close(); },
  };
}
