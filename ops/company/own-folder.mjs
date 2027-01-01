// The caller's own folder in `listar`: privado/<person>/agentes/<id>/ for an agent, privado/<person>/ for Revy (pastaDaEntrada). The rest of
// privado/ stays out of reach. It only shows names: opening the file is the engine's `read`, which already works in that folder.
// Who calls comes from the process environment or from the plugin's seal (ops/agent/caller.mjs), never from what the model writes.
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { REVY } from "../agent/agents.mjs";
import { pastaDaEntrada } from "../people/person.mjs";

export const MINE = "minha";
const MAX_ITEMS = 200;
const within = (base, target) => { const rel = relative(base, target); return rel === "" || !(rel === ".." || rel.startsWith(`..${sep}`)); };

/** The path inside the caller's folder ("" is the folder itself), or null when `folder` is not in it. `agent`: null when nobody can tell who calls. */
export function pathInOwnFolder(person, agent, folder) {
  if (!agent || typeof folder !== "string") return null;
  const path = posix.normalize(folder.trim().replaceAll("\\", "/").replace(/^\/(?!\/)/, "")).replace(/\/$/, "");
  const own = agent === REVY ? `privado/${person}` : `privado/${person}/agentes/${agent}`;
  const root = [MINE, own].find((r) => path === r || path.startsWith(`${r}/`));
  return root === undefined ? null : path.slice(root.length + 1);
}

/** The names in the caller's folder, folders with a slash at the end. */
export function listOwnFolder(raiz, person, agent, path) {
  const base = pastaDaEntrada(raiz, person, agent), folder = join(base, path), missing = () => new Error(`não existe: ${[MINE, path].filter(Boolean).join("/")}`);
  if (path.split("/").some((p) => p.startsWith(".")) || !existsSync(folder)) throw missing();
  // A link that leaves the folder answers as if it did not exist.
  const real = realpathSync(base);
  if (!within(real, realpathSync(folder)) || !statSync(folder).isDirectory()) throw missing();
  const names = readdirSync(folder).filter((n) => !n.startsWith(".")).sort().flatMap((n) => {
    try { const target = realpathSync(join(folder, n)); return within(real, target) ? [statSync(target).isDirectory() ? `${n}/` : n] : []; } catch { return []; }
  });
  if (!names.length) return "(vazia)";
  return [...names.slice(0, MAX_ITEMS), ...(names.length > MAX_ITEMS ? [`(mais ${names.length - MAX_ITEMS})`] : [])].join("\n");
}
