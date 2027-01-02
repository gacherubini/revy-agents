// One Developer for the dashboard, wherever each card runs. It has the pipeline's methods: a card of this server goes to `local`; one of the person's computer goes
// over the link. With that computer away, what the person did waits in the database and the card comes back with `waiting: true`.
import { lerCard } from "../cards.mjs";
import { guardarAnexos } from "../folder.mjs";
import { erro } from "../../common/util.mjs";
import { basename } from "node:path";

export const REMOVED = "O computador desta tarefa foi removido. Conecte de novo o mesmo computador, ou cancele a tarefa.";
export const NOT_CONNECTED = "O Desenvolvedor está configurado para trabalhar só no seu computador, e nenhum está conectado. Conecte um nas configurações, ou escolha No servidor.";
const APP_TOO_OLD = "Atualize o aplicativo do Revy no seu computador para trocar o repo desta tarefa.";
const SWAP_NEEDS_COMPUTER = "Ligue o computador em que esta tarefa roda para trocar o repo dela.";

// By the first argument: the number, or an object with it. What the computer may be asked to do on a card, and nothing else.
const BY_NUMBER = ["passarNaFrente", "parar", "aprovar", "pedirMudanca", "cancelar"];
const BY_OBJECT = ["responder", "mensagem", "decidirAchado", "retomar", "trocarNivel", "trocarEsforco", "atenderComentario", "ignorarComentario", "reordenar"];
// These need a fresh look at the code and at GitHub: with the computer away they are refused, not kept for later.
const NOW = ["mandarNaMain", "arrumarSobras", "swapRepo"];
// Only read what the card changed: with the computer away the answer is null.
const READS = new Set(["arquivosMudados", "fileChange"]);
export const ACTIONS = Object.freeze([...BY_NUMBER, ...BY_OBJECT, ...NOW, ...READS, "adotar"]);
export const LOOKS = Object.freeze(["alcancaRepo", "reposRecentes", "allRepos", "criarRepo"]);
// What these return is the answer to who wrote; the others return the card.
const DELIVERY = new Set(["responder", "mensagem", "passarNaFrente"]);

// `placeOf(agente)`: does this agent's Developer work on the person's computer? Only for new cards.
export function pipelineByPlace({ raiz, banco, local, link, computers, placeOf }) {
  let alive = new Map(), of = null;
  const cardOf = async (numero) => (Number.isSafeInteger(Number(numero)) && Number(numero) > 0 ? lerCard(banco, Number(numero)) : null);

  async function at(card, name, args) {
    const now = await computers.current();
    if (now?.id !== card.computer) {
      if (name === "cancelar") return local.cancelar(...args); // nothing of it runs anywhere: only the card closes
      if (READS.has(name)) return null;
      throw erro(409, REMOVED);
    }
    if (READS.has(name)) return link.online(card.computer) ? link.ask(card.computer, name, args, { card: card.numero, later: false, ms: 8000 }).catch(() => null) : null;
    const [first, ...rest] = args;
    // The attachment goes to the card's folder here, and from there down with the other files (files.mjs); only its name crosses.
    const given = Array.isArray(first?.anexos) && first.anexos.length ? [{ ...first, anexos: guardarAnexos(raiz, card.numero, first.anexos).map((p) => basename(p)) }, ...rest] : args;
    const r = await link.ask(card.computer, name, given, { card: card.numero, later: !NOW.includes(name), once: NOW.includes(name) })
      // An app from before this does not know the action (computer.mjs). Any other refusal goes on as it came.
      .catch((e) => { throw name === "swapRepo" && e?.message === "not on the list" ? erro(409, APP_TOO_OLD) : e; });
    if (!r?.waiting) return r;
    return DELIVERY.has(name) ? { entregue: false, guardada: true, waiting: true } : { ...(await lerCard(banco, card.numero)), waiting: true };
  }
  const placed = (name, numberOf) => async (...args) => {
    const card = await cardOf(numberOf(args));
    return card?.computer ? at(card, name, args) : local[name](...args);
  };

  const liveOf = (numero) => alive.get(Number(numero)) ?? null;
  const one = {
    ...Object.fromEntries([...BY_NUMBER, "arquivosMudados"].map((n) => [n, placed(n, ([numero]) => numero)])),
    ...Object.fromEntries([...BY_OBJECT, ...NOW, "fileChange"].map((n) => [n, placed(n, ([o]) => o?.numero)])),
    async trocarConta(o = {}) {
      if ((await cardOf(o.numero))?.computer) throw erro(409, "Esta tarefa usa o Claude do seu computador.");
      return local.trocarConta(o);
    },
    // Whose login looks at GitHub: that of the computer of the card, or of the one where the agent's new cards run.
    async allRepos({ agente, computer = undefined }) {
      if (computer === undefined ? !placeOf(agente) : computer === null) return local.allRepos();
      const c = await computers.current();
      return c && (computer === undefined || c.id === computer) ? link.ask(c.id, "look.allRepos", [], { later: false }).catch(() => null) : null;
    },
    // The same refusals of swapRepo, before the owner is asked to confirm it.
    async checkSwap(o) {
      const { computer } = await local.checkSwap(o);
      if (computer && !link.online(computer)) throw erro(409, SWAP_NEEDS_COMPUTER);
    },
    async criarCard(asked) {
      if (!placeOf(asked.agente)) return local.criarCard(asked);
      const c = await computers.current();
      if (!c) throw erro(409, NOT_CONNECTED);
      const look = (name) => async (...args) => link.ask(c.id, `look.${name}`, args, { later: false });
      const card = await local.criarCard({ ...asked, conta: null, at: { computer: c.id, ciclo: link.online(c.id) ? Object.fromEntries(LOOKS.map((n) => [n, look(n)])) : null } });
      // It starts there, without holding the person who asked: with the computer away it is only written down.
      if (card.computer && card.repo) await link.ask(c.id, "adotar", [card.numero], { card: card.numero, ms: 0 });
      return card;
    },
    fase: (numero) => (alive.has(Number(numero)) ? liveOf(numero).fase : local.fase?.(numero)),
    podeParar: (numero, card = null) => local.podeParar?.(numero, card) || liveOf(numero)?.ocupado === true,
    vivo: (numero) => local.vivo?.(numero) || liveOf(numero)?.ocupado === true,
    // The heavy turn of each side: { situacao }.
    turn: (here) => here && { ...here, situacao: (numero) => (alive.has(Number(numero)) ? liveOf(numero).espera : here.situacao(numero)) },
    // Home tells what is alive there (pipeline.retrato), with its clock: the times come out in this one's.
    alive(computer, cards, theirNow, now = Date.now()) {
      const shift = (x) => (x && Number.isFinite(x.desde) ? { ...x, desde: Math.min(now, x.desde + now - theirNow) } : x ?? null);
      of = computer.id;
      alive = new Map(Object.entries(cards ?? {}).map(([n, c]) => [Number(n), { fase: shift(c?.fase), ocupado: c?.ocupado === true, espera: shift(c?.espera) }]));
    },
    forget(computer) { if (of === computer) alive = new Map(); },
    // Why a card of the person's computer is still: { away: true } or { removed: true }, and what waits for it. null for a card of the server.
    async place(card) {
      if (!card?.computer) return null;
      const c = await computers.current();
      if (c?.id !== card.computer) return { removed: true, waiting: [] };
      return { name: c.name, platform: c.platform, away: !link.online(c.id), waiting: (await link.waitingFor(card.numero)).filter((a) => a.name !== "adotar").map((a) => a.name) };
    },
  };
  return new Proxy(one, { get: (o, k) => (Object.hasOwn(o, k) ? o[k] : local[k]) });
}
