// The file an agent named in a call: its real path, only when that agent could read it by itself. Two places: the agent's own folder
// (pastaDaEntrada) and the workspace, there by the same rules as `ler_documento`, the per-agent project list included.
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { temSegredo } from "../approval/work-file.mjs";
import { pastaDaEntrada } from "../people/person.mjs";

const real = (p) => { try { return realpathSync.native(p); } catch { return null; } };
const isInside = (base, p) => Boolean(base && p?.startsWith(base + sep));
const isFile = (p) => { try { return statSync(p).isFile(); } catch { return false; } };

/** `pessoa` is who is talking to `agente`. Null: outside its reach, or not a file. A link counts by where it leads. */
export async function agentFile({ raiz, pessoa, agente }, path) {
  if (!raiz || !pessoa || !agente || typeof path !== "string" || /\p{Cc}/u.test(path)) return null;
  const requested = path.trim();
  if (!requested || requested.startsWith("~") || /^[\\/]{2}/.test(requested)) return null; // `\\server\x` would leave the machine
  const folder = real(pastaDaEntrada(raiz, pessoa, agente)), ownFile = folder && real(resolve(folder, requested));
  if (isInside(folder, ownFile)) return !temSegredo(relative(folder, ownFile)) && isFile(ownFile) ? ownFile : null;
  // Loaded only now: the document reader is heavy, and the adapter starts with every chat.
  const [{ readablePath }, { comAgente, haRegra }] = await Promise.all([import("./documents.mjs"), import("../company/agent-projects.mjs")]);
  let rel = requested;
  if (isAbsolute(requested)) {
    const base = real(raiz), target = real(requested);
    if (!isInside(base, target)) return null;
    rel = relative(base, target).split(sep).join("/").replace(`privado/${pessoa}/arquivos/`, "arquivos/");
  }
  const find = () => readablePath(raiz, pessoa, rel);
  try {
    const found = real(haRegra(raiz) ? comAgente([agente], find) : find());
    return found && isFile(found) ? found : null;
  } catch { return null; }
}
