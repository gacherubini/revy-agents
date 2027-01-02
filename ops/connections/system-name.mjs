// The name of a system connected by its address: clean text, whoever wrote it, and which names Revy made up out of the address.
import { arquivoIntegracoes } from '../common/paths.mjs';
import { gravarAtomico } from '../common/util.mjs';
import { lerIntegracoes } from './integrations.mjs';

const MAX = 40;

/** Any text from outside as one clean line of up to `max` characters, cut between words when it can be. '' when nothing is left. */
export function cleanName(value, max = MAX) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, 2000).replace(/<\/?[a-z][^<>]*>/gi, '').replace(/[<>]/g, '').replace(/[\p{Cf}\p{Cs}\p{Co}\p{DI}]/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max).replace(/[\uD800-\uDBFF]$/, ''), space = cut.lastIndexOf(' ');
  return (text[cut.length] !== ' ' && space >= max / 2 ? cut.slice(0, space) : cut).trim();
}

/** The last resort: "fly", the id taken from the address, is "Fly". */
export const addressName = (id) => id.replace(/_\d+$/, '').replace(/^./, (l) => l.toUpperCase());
/** Is it the name taken from the address, with or without the number? Nobody chose that one. */
const isAddressName = (id, name) => name === id || name.replace(/ \d+$/, '') === addressName(id);

/** An automatic name, with " 2", " 3" when another connected system already has it. */
export function freeName(raiz, id, name) {
  const taken = new Set(Object.entries(lerIntegracoes(raiz)).filter(([other, i]) => other !== id && i?.login === 'oauth').map(([other, i]) => (i.nome ?? other).toLowerCase()));
  for (let n = 1; ; n++) {
    const end = n > 1 ? ` ${n}` : '', free = cleanName(name, MAX - end.length) + end;
    if (!taken.has(free.toLowerCase())) return free;
  }
}

/** The name a connected system already has, when somebody or the system itself gave it: nothing automatic changes it. null for the one of the address. */
export function keptName(raiz, id, url) {
  const all = lerIntegracoes(raiz), i = Object.hasOwn(all, id) ? all[id] : null;
  return i?.login === 'oauth' && i.url === url && i.nome && (i.namedByOwner || !isAddressName(id, i.nome)) ? i.nome : null;
}

/**
 * Changes the name of a connected system and returns the one it has now; null when it is not connected. Reads and writes at once, inside the
 * queue of the connections' file. An automatic name only takes the place of the one of the address, or of `replaces`, a name saved before the
 * system could say its own; `byOwner` always counts, and stays.
 */
export function saveName({ raiz, id, nome, byOwner = false, replaces }) {
  const all = lerIntegracoes(raiz), now = Object.hasOwn(all, id) && all[id].login === 'oauth' ? all[id] : null;
  if (!now) return null;
  const kept = byOwner ? null : keptName(raiz, id, now.url);
  if (kept && (kept !== replaces || now.namedByOwner)) return kept;
  const name = byOwner ? cleanName(nome) : freeName(raiz, id, nome);
  if (name !== now.nome || byOwner) gravarAtomico(arquivoIntegracoes(raiz), JSON.stringify({ ...all, [id]: { ...now, nome: name, ...(byOwner && { namedByOwner: true }) } }, null, 2) + '\n');
  return name;
}
