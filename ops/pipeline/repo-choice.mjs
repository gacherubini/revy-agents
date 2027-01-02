// Which repository a chat task goes to: what the owner said against what the agent indicated. Pure: who calls brings the owner's words, never the model's text, a file
// or a page (site/server/chat-tasks-api.mjs). In doubt the task asks; the agent never goes over the owner.
import { lerCitada } from "../../site/public/question.mjs";
import { reposDoPedido } from "./config.mjs";
import { pedeRepoNovo } from "./new-repo.mjs";
import { normalizar } from "./owner-speech.mjs";
import { SOLTAS } from "./single-repo.mjs";

const key = (slug) => slug.toLowerCase();
// An answer from the question card carries the agent's question quoted above it: only the answer is the owner's.
export const ownWords = (messages) => [].concat(messages).map((m) => lerCitada(m)?.resposta ?? m);
const asSent = (messages) => [].concat(messages).join("\n");
// Asks for a new project. The quoted question counts too (a "yes" to it asks for one), unless the answer says no.
const DENIES = /^(?:nao\b|no(?:[.,;!]|$))/;
export const asksNewRepo = (message) => { const card = lerCitada(message); return pedeRepoNovo(String(card && DENIES.test(normalizar(card.resposta)) ? card.resposta : message)); };
const words = (slug) => normalizar(slug.split("/")[1]).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// What is said all the time without being about a repository. As a piece of a name it says nothing; as a whole name it counts only next to "repo" or "project".
const LINKING = new Set([...SOLTAS, ...("minha minhas meus nossa nossas nossos sua suas seus aos pelo pela pelos pelas num numa se sem nao sim ja so la ai eu voce ele ela isso isto aqui "
  + "repo repositorio projeto repository project tarefa tarefas repos projetos task tasks repositories projects it its is be by as not no yes me we us you he she they i do does if so then here there").split(" ")]);
const loose = (w) => w.length < 2 || LINKING.has(w);
const REPO = "(?:repo|repositorio|repository)", PROJECT = "(?:projeto|project)", REPO_WORD = `(?:${REPO}|${PROJECT})`;
const escaped = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Whole words only. What is glued by "-", "/" or "." is another name, a path or an address.
const standing = (pattern) => new RegExp(`(?<![\\p{L}\\p{N}_/#@]|[\\p{L}\\p{N}][.-])${pattern}(?![\\p{L}\\p{N}_/]|[.-][\\p{L}\\p{N}])`, "gu");
// A common word as a name, next to "repo" or "project": bare ("repo tasks", "the tasks repo"), marked ('repo "tasks"', "the `tasks` repo") or after a colon ("repo: tasks please").
// Marked, it has to be all there is between the marks: 'projeto "tasks atrasadas"' is about the tasks. After "projeto:" with more words behind it on the line, whatever
// the punctuation between them ("projeto: tasks, filtros e busca", "projeto: tasks - filtros"), it may be the name or the subject: that is `doubtful`, and the task asks. "repo: tasks que somem" is about the tasks.
const MARK = "[\"'`*“”‘’«»()<>\\[\\]]", ALONE = "(?=[^\\S\\n]*(?:$|[^\\p{L}\\p{N}\\s,]|\\n|,?\\s*(?:por favor|please)\\b))", THAT = "(?!\\s+(?:que|that|which)\\b)";
// Nothing else on the line but a "please" that ends it: in "projeto: tasks, por favor arruma os filtros" more words come.
const LAST = "(?=[^\\p{L}\\p{N}\\n]*(?:(?:por favor|please)[^\\p{L}\\p{N}\\n]*)?(?:$|\\n))";
const colon = (word) => `(?<=\\b${word}${MARK}*\\s?:\\**[^\\S\\n]*)`;
const marked = (word) => `(?<=\\b${word}${MARK}*\\s?:${MARK}*\\s*${MARK}*)`;
const called = (name) => `(?:(?<=\\b${REPO_WORD}\\**\\s)${name}|${name}(?=\\s\\**${REPO_WORD}\\b)|(?<=\\b${REPO_WORD}${MARK}*(?:\\s?:${MARK}*)?\\s*${MARK}+)${name}(?=${MARK})|(?<=${MARK})${name}(?=${MARK}+\\s\\**${REPO_WORD}\\b)`
  + `|${marked(REPO)}${name}${ALONE}|${colon(REPO)}${name}${THAT}|${marked(PROJECT)}${name}${LAST})`;
const doubtful = (name) => `(?:${colon(PROJECT)}${name}${THAT}|${marked(PROJECT)}${name}${ALONE})`;
const GLUED = "[._-]+", GAP = `(?:${GLUED}|\\s+)`;

/**
 * The repositories one owner text speaks of. `written`: as owner/name; `named`: by the whole name, also with spaces; `pieces`: by a word only that name has,
 * or by a common word that may be its name; `shared`: word -> the repositories that have it, when several do. The longest name takes its words: "minha loja web" is not about minha-loja.
 */
export function spokenOf(text, repos) {
  // "aí" (there) would read as "ai" without its accent.
  text = String(text ?? "").replace(/\.git\b/gi, "").replace(/(?<!\p{L})a\u00ed(?!\p{L})/giu, "|");
  const all = new Map(repos.map((r) => [key(r), r])), written = new Set(), named = new Set(), pieces = new Set(), shared = new Map();
  for (const slug of reposDoPedido(text, { conhecidos: [...all.values()].map((r) => r.split("/")[0]) })) { if (!all.has(key(slug))) all.set(key(slug), slug); written.add(key(slug)); }
  // Line by line: the end of a line ends what was said after a colon. "_name_" is a mark like "*name*", not part of the word.
  let left = text.replace(/\S*github\.com\/\S*/gi, " | ").replace(/(?<![\p{L}\p{N}_/.-])__?([^_\n]+)__?(?![\p{L}\p{N}_/.-])/gu, "*$1*").split("\n").map(normalizar).join("\n");
  const take = (pattern, start) => { let found = false; if (left.includes(start)) left = left.replace(standing(pattern), () => { found = true; return "|"; }); return found; };
  for (const k of all.keys()) take(escaped(k), k);
  const names = new Map();
  for (const k of all.keys()) { const w = words(k), name = w.join(" "); if (w.length) names.set(name, [...(names.get(name) ?? []), k]); }
  for (const [name, which] of [...names].sort(([a], [b]) => b.length - a.length)) {
    const w = name.split(" ");
    // "to-do" and "de-para" are names only with their dash: with a space they are in any sentence.
    const common = w.length === 1 && loose(name);
    if (take(common ? called(name) : w.join(w.every(loose) ? GLUED : GAP), w[0])) for (const k of which) named.add(k);
    else if (common && take(doubtful(name), name)) { if (which.length === 1) pieces.add(which[0]); else shared.set(name, which); }
  }
  const having = new Map();
  for (const k of all.keys()) for (const w of new Set(words(k))) if (!loose(w) && !/^\p{N}+$/u.test(w)) having.set(w, [...(having.get(w) ?? []), k]);
  for (const [w, which] of having) if (left.includes(w) && standing(w).test(left)) { if (which.length === 1) pieces.add(which[0]); else shared.set(w, which); }
  return { written, named, pieces, shared, all: new Set([...written, ...named, ...pieces]), slug: (k) => all.get(k) };
}

/**
 * `indicated`: the agent's. `now`: what the owner wrote in this turn, one message or a list; `before`: their earlier messages, oldest first. `repos`: the ones they have; `complete`: false
 * when GitHub did not say them all, and then a piece of a name is not enough. `used`: by the tasks of this conversation. `own`: the conversation's.
 * Returns { repo, tentative, why } or { repo: null, options, ask }. `tentative`: refused by GitHub, the task asks. `ask`: the owner's words are in doubt, so nothing else
 * may pick one. `why`: "spoken" | "owner" | "used" | "conversation".
 */
export function chooseRepo({ indicated, now, before = [], repos = [], complete = true, used = [], own = null, newProject = false }) {
  const universe = [...new Map([...repos, ...used, ...(own ? [own] : []), indicated].map((r) => [key(r), r])).values()], mine = key(indicated);
  const today = spokenOf(ownWords(now).join("\n"), universe), earlier = before.map((t) => spokenOf(ownWords(t).join("\n"), universe)), speeches = [today, ...earlier];
  const wasUsed = used.some((r) => key(r) === mine), slugOf = (k) => speeches.map((s) => s.slug(k)).find(Boolean);
  const ask = (others) => ({ repo: null, ask: true, options: [...new Set([mine, ...others])].map(slugOf) });
  const take = (k, why, tentative = false) => ({ repo: slugOf(k), why, tentative });
  // The same name in two accounts: only owner/name, or a task of this conversation, says which.
  const twins = universe.map(key).filter((k) => k !== mine && words(k).join(" ") === words(mine).join(" "));
  const sure = wasUsed || !twins.length || (speeches.some((s) => s.written.has(mine)) && !speeches.some((s) => twins.some((k) => s.written.has(k))));
  const about = (s) => {
    if (s.written.has(mine)) return take(mine, "spoken");
    if (s.named.has(mine)) return sure ? take(mine, "spoken") : ask(twins);
    return s.pieces.has(mine) && complete && !newProject ? take(mine, "spoken", true) : null;
  };
  // The owner spoke, and only of others. One whole name is their choice, unless what they said may also be the indicated one.
  const aboutOthers = (s) => {
    const others = [...s.all].filter((k) => k !== mine);
    if (!others.length || s.all.has(mine)) return null;
    const [one] = others, both = [...s.shared.values()].filter((which) => which.includes(mine)).flat();
    const maybeMine = !s.written.has(one) && (both.length > 0 || ` ${words(mine).join(" ")} `.includes(` ${words(one).join(" ")} `));
    return others.length === 1 && !s.pieces.has(one) && !maybeMine ? take(one, "owner") : ask([...others, ...both]);
  };

  if (newProject) {
    // What was said before the project was asked for is about something else.
    const from = [...before, now].findLastIndex((t) => [].concat(t).some(asksNewRepo));
    return [...earlier, today].slice(Math.max(from, 0)).map(about).find(Boolean) ?? { repo: null, ask: true, options: ask([...today.all]).options };
  }
  // Newest first: now, the message just before, then the older ones. If now may be about the indicated one, what was said before about others does not answer it.
  const maybeNow = today.pieces.has(mine) || [...today.shared.values()].some((which) => which.includes(mine)), last = earlier.at(-1);
  const first = about(today) ?? aboutOthers(today) ?? (last && (about(last) ?? (maybeNow ? null : aboutOthers(last)))) ?? earlier.slice(0, -1).map(about).find(Boolean);
  if (first) return first;
  if (wasUsed) return take(mine, "used", true);
  const doubt = speeches.flatMap((s) => [...(s.pieces.has(mine) ? s.all : []), ...[...s.shared.values()].filter((which) => which.includes(mine)).flat()]);
  if (doubt.length) return ask(doubt);
  return own ? take(key(own), "conversation") : { repo: null, ask: false, options: [indicated] };
}

/** The owner's message of now asks for the change to `to` by itself: it speaks of it, of no third repository, and of no other task. Otherwise they confirm. */
export function asksSwap({ numero, from, to, now, repos = [], complete = true, used = [], tied = null }) {
  const universe = [...new Map([...repos, ...used, from, to].map((r) => [key(r), r])).values()], s = spokenOf(ownWords(now).join("\n"), universe);
  // A task number in the quoted question counts here: it only makes the change wait for the button.
  const cited = [...normalizar(asSent(now)).matchAll(/#(\d{1,9})\b|\b(?:tarefas?|tasks?|cards?) (\d{1,9})\b/g)].map((m) => Number(m[1] ?? m[2]));
  if ((tied !== null && tied !== numero) || cited.some((n) => n !== numero)) return false;
  if ([...s.all].some((k) => k !== key(to) && k !== key(from))) return false;
  return s.written.has(key(to)) || s.named.has(key(to)) || (complete && s.pieces.has(key(to)));
}
