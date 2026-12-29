// The card operations from another computer. At home, `remoteCards(send)` stands for the database in every function of cards.mjs: it sends the name and the
// arguments. On the server, `runOperation` runs that operation, and only one of the list: never SQL.
import * as cards from "../cards.mjs";

export { LINK_VERSION } from "./version.mjs";

// What a pipeline asks of the cards.
export const OPERATIONS = Object.freeze(["criarCard", "lerCard", "listarCards", "mudar", "mudarComAntes", "evento", "eventos", "desfazerResposta", "reposUsados", "cardsWithDraft", "githubRests", "comMensagemPendente", "vencidosParaLimpar", "comVideosVencidos"]);
// The ones that change nothing: asked again after a cut, they just run again.
export const READS = Object.freeze(["lerCard", "listarCards", "eventos", "reposUsados", "cardsWithDraft", "githubRests", "comMensagemPendente", "vencidosParaLimpar", "comVideosVencidos"]);
// What only the dashboard and the deploy reader ask, on the server. `esperandoDeploy` and `entrouNaMain` look at every place: the deploy and main are watched here.
export const SERVER_ONLY = Object.freeze(["cardsDaOrigem", "ultimosNaMain", "cardDaConversa", "eventosDosCards", "cardsTerminados", "esperandoDeploy", "entrouNaMain", "proximoNaFila"]);

// The ones about one card, whose number comes first.
const ABOUT_ONE = new Set(["lerCard", "mudar", "mudarComAntes", "evento", "eventos", "desfazerResposta"]);

// A card is born on the server, and stays with the person and the agent it was born with: they say whose conversation it writes in and who hears of it.
const FIXED = ["pessoa", "agente"];
const refused = (name, args) => name === "criarCard" || (["mudar", "mudarComAntes"].includes(name) && FIXED.some((f) => Object.hasOwn(args[1] ?? {}, f)));

// `banco` at the place of the computer that asks (atPlace): a card of another place does not exist for it.
export async function runOperation(banco, name, args) {
  if (!OPERATIONS.includes(name)) throw Object.assign(new Error(`not an operation of the cards: ${name}`), { status: 400 });
  if (banco.place && refused(name, args)) throw Object.assign(new Error(`not from a computer: ${name}`), { status: 400 });
  if (banco.place !== undefined && ABOUT_ONE.has(name)) {
    const c = Number.isSafeInteger(args[0]) ? await cards.lerCard(banco, args[0]) : null;
    if (!c || c.computer !== banco.place) throw Object.assign(new Error("this card does not run here"), { status: 404 });
    if (name === "lerCard") return c;
  }
  return cards[name](banco, ...args);
}
export const remoteCards = (send) => ({ call: (name, args) => send(name, args) });

// What JSON loses: dates, maps, and an argument that was not given. An object with one of these keys of its own goes inside `$object`.
const MARKS = ["$date", "$map", "$none", "$object"];
export function encode(v) {
  if (v === undefined) return { $none: true };
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Date) return { $date: v.toISOString() };
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [encode(k), encode(x)]) };
  if (Array.isArray(v)) return v.map(encode);
  const plain = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, encode(x)]));
  return MARKS.some((m) => Object.hasOwn(v, m)) ? { $object: plain } : plain;
}
export function decode(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(decode);
  if (v.$none) return undefined;
  if (v.$date) return new Date(v.$date);
  if (v.$map) return new Map(v.$map.map(([k, x]) => [decode(k), decode(x)]));
  return Object.fromEntries(Object.entries(v.$object ?? v).map(([k, x]) => [k, decode(x)]));
}
export const encodeError = (e) => ({ message: String(e?.message ?? e), ...(e?.status && { status: e.status }), ...(e?.code && { code: e.code }) });
export const decodeError = ({ message, ...rest }) => Object.assign(new Error(message), rest);

// Both sides in one process, with everything going through text as it does between computers. For tests.
export const overText = (banco) => async (name, args) => {
  const text = JSON.stringify({ name, args: encode(args) });
  const answer = await (async () => { const asked = JSON.parse(text); return { result: encode(await runOperation(banco, asked.name, decode(asked.args))) }; })().catch((e) => ({ error: encodeError(e) }));
  const back = JSON.parse(JSON.stringify(answer));
  if (back.error) throw decodeError(back.error);
  return decode(back.result);
};
