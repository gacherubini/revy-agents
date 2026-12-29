// Is there room for one more background card now, and which ones cannot move together. Pure functions; resources.mjs measures,
// machine-limits.mjs says how many this computer takes and despacharFila (pipeline.mjs) decides.
import { tx } from "../../site/public/language.mjs";
import { taskCost } from "./machine-limits.mjs";
import { cabeMais } from "./resources.mjs";

// A card that just started does not yet use the memory it will use: another only starts after this.
export const ENTRE_PARTIDAS = 45_000;

// Is there memory now for one more card writing code? The CPU does not count: another card's tests fill it, and writing code does not need it.
// Tests and browser ask for their own room (heavy-turn.mjs). Without a measure, no.
export const cabeOutroCard = (r) => cabeMais(r, 1, { cada: taskCost(r) });

// The files a plan cites: a path with folder and extension, anywhere in the text, or a loose name between backticks (package.json).
// The loose name needs a known ending: `document.fonts.check` is code, and the design's text puts it in the plan of every task with a screen.
const LOOSE_ENDING = /\.(?:[cm]?[jt]sx?|json[c5]?|ya?ml|toml|lock|xml|html?|s?css|less|mdx?|txt|csv|sql|prisma|graphql|proto|sh|bash|zsh|ps1|bat|cmd|py|ipynb|rb|erb|php|go|mod|sum|rs|java|kts?|gradle|properties|swift|cs|csproj|sln|c|h|cc|cpp|hpp|dart|exs?|vue|svelte|astro|tf|ini|cfg|conf|env|svg|png|jpe?g|webp|gif|ico|pdf|mp4)$/i;
const COM_PASTA = /(?:[\w@.()[\]-]+\/)+[\w@.()[\]-]*\.[A-Za-z]\w{0,9}\b/g;
const SOLTO = /`([\w@-][\w@.-]*\.[A-Za-z]\w{0,9})`/g;
export function arquivosDoPlano(spec) {
  const t = String(spec ?? "").replace(/\\/g, "/").replace(/\b[a-z][a-z+.-]*:\/\/\S+/gi, " ");
  return [...new Set([...(t.match(COM_PASTA) ?? []).map((a) => a.replace(/^[([]+/, "").replace(/^\.\//, "")), ...[...t.matchAll(SOLTO)].map((m) => m[1]).filter((n) => LOOSE_ENDING.test(n))])];
}
// Files where each task only adds its own lines: translations (languages/en.mjs, locales/pt-BR.json, locales/en/home.json, language-en.mjs) and the
// changelog. Almost every task with a screen touches them, so they would put all in single file; a conflict there is solved like any other, at the PR.
const ADDED_TO = /(?:^|\/)(?:(?:languages?|locales?|i18n|translations|lang)\/(?:.*\/)?[a-z]{2}(?:[-_][a-z]{2})?\.\w+|(?:locales?|i18n|translations)\/(?:.*\/)?[a-z]{2}(?:[-_][a-z]{2})?\/.+|language-[a-z]{2}\.\w+|changelog(?:\.\w+)?)$/i;
// The first file both touch, or null. The plan may cite only the end of the path (`pipeline/config.mjs`); a loose name only matches equal.
export function arquivoEmComum(a, b) {
  const mesmo = (x, y) => x === y || (x.includes("/") && y.includes("/") && (x.endsWith(`/${y}`) || y.endsWith(`/${x}`)));
  return a.find((x) => !ADDED_TO.test(x) && b.some((y) => mesmo(x, y))) ?? null;
}

// The reason the card shows while waiting for the other. cardDaEspera reads it and returns the other's number.
export const motivoDaEspera = (numero) => `Esperando o card ${numero} terminar: os dois mexem nos mesmos arquivos.`;
export const cardDaEspera = (motivo) => Number(/^Esperando o card (\d+) terminar: /.exec(motivo ?? "")?.[1]) || null;
// Why the queue holds a card other than because of another's files. Stays in the card reason, and the screen shows it.
export const ESPERA = Object.freeze({
  partida: tx("Já vai começar: outra tarefa acabou de sair, e elas começam uma de cada vez."),
  lugar: tx("Esperando outra tarefa terminar: este computador já está com o máximo ao mesmo tempo."),
  folga: tx("Esperando folga: o computador está com pouca memória livre."),
});
// What `folga` said while the CPU also counted: a card waiting since then still has it in the database.
const FOLGA_ANTIGA = tx("Esperando folga: o computador está com pouca memória livre ou muito ocupado.");
export const ehEspera = (motivo) => cardDaEspera(motivo) !== null || Object.values(ESPERA).includes(motivo) || motivo === FOLGA_ANTIGA;
