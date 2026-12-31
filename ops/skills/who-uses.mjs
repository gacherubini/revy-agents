// Which agents use each skill (Settings screen). config/skills-agentes.json: { "<skill>": ["agent-id", ...] }.
// A skill outside the file applies to all, and that is how a new agent is born with it; a restricted skill applies only to those on
// the list (empty: nobody). The cut applies on both engines: on the gateway through the plugin (removes the SKILLS.md line from the prompt and
// bars reading) and in Claude Code through the `deny` rules and a note in the prompt. No import with side effects: the plugin loads it.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { gravarAtomico, ehObjeto } from "../common/util.mjs";

export const WHO_USES_FILE = "config/skills-agentes.json";
const SLUG = /^[a-z][a-z0-9-]{0,63}$/;

// A broken file throws: whoever bars treats it as "don't know" and does not release.
export function readWhoUses(root) {
  const file = join(root, WHO_USES_FILE);
  if (!existsSync(file)) return {};
  const data = JSON.parse(readFileSync(file, "utf8"));
  if (!ehObjeto(data)) throw new Error(`${WHO_USES_FILE} deve ser um objeto.`);
  return Object.fromEntries(Object.entries(data).filter(([s, v]) => SLUG.test(s) && Array.isArray(v)).map(([s, v]) => [s, v.filter((x) => typeof x === "string")]));
}

// null `agents` goes back to applying to all (removes the entry). Returns the relative path, for the commit.
export function setWhoUses(root, skill, agents) {
  if (typeof skill !== "string" || !SLUG.test(skill)) throw Object.assign(new Error("Skill inválida."), { status: 400 });
  const all = readWhoUses(root);
  if (agents === null) delete all[skill]; else all[skill] = [...new Set(agents)].sort();
  const file = join(root, WHO_USES_FILE);
  mkdirSync(dirname(file), { recursive: true });
  gravarAtomico(file, `${JSON.stringify(all, null, 2)}\n`);
  return WHO_USES_FILE;
}

export function skillsNotForAgent(root, agent) {
  return Object.entries(readWhoUses(root)).filter(([, ids]) => !ids.includes(agent)).map(([s]) => s);
}

// Removes from the SKILLS.md table the lines of skills that are not this agent's.
export function withoutSkills(text, excluded) {
  if (!excluded.length) return text;
  const names = new Set(excluded);
  return String(text).split("\n").filter((l) => !names.has(/^\|\s*`([a-z][a-z0-9-]*)`\s*\|/.exec(l)?.[1])).join("\n");
}

// The skill whose folder the path touches ("Skills/x/SKILL.md", absolute or looping through ".."). Without one, null.
export function skillOfPath(path) {
  const clean = posix.normalize(String(path ?? "").replace(/\\/g, "/"));
  return /(?:^|\/)skills\/([^/]+)/i.exec(clean)?.[1]?.toLowerCase() ?? null;
}

const READERS = /^(?:read|brain_[a-z0-9-]+__(?:ler|ler_documento|rodar))$/;
// The plugin hook before each tool: reading or running a skill that is not the agent's comes back barred, with the reason.
export function blockSkill(root, agent, toolName, params = {}) {
  if (!READERS.test(String(toolName ?? ""))) return undefined;
  const skill = String(toolName).endsWith("__rodar") ? String(params.skill ?? "").toLowerCase() : skillOfPath(params.caminho ?? params.path ?? params.file_path);
  if (!skill) return undefined;
  if (!skillsNotForAgent(root, agent).includes(skill)) return undefined;
  return { block: true, blockReason: `A skill ${skill} não é deste agente. O dono escolhe quem a usa em Ajustes, Skills.` };
}

// The old names, for a gateway started before the update: the plugin loads this module only when it is used.
export { skillsNotForAgent as skillsForaDoAgente, blockSkill as barrarSkill };
