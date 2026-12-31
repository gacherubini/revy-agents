// Writes a variable to the root .env without touching the rest: other lines and comments stay as they are.
// The line for `nome` is replaced in place; if it does not exist, it goes at the end; `null` removes the line.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const NOME = /^[A-Z_][A-Z0-9_]*$/;

// Who reads the .env: lerVariaveis, Node (--env-file), docker compose and the bash that starts the gateway (`. .env`). A plain value goes
// as is; any other goes in single quotes, where all of them read it literally and bash runs nothing. One with a single quote goes
// in double quotes, unless it also has what they would interpret there: that one is refused.
const PLAIN = /^[A-Za-z0-9_./:@%+=,?-]*$/;
function quoted(name, value) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) throw new Error("o valor não pode ter quebra de linha");
  if (PLAIN.test(value)) return value;
  const unsafe = /[\0\u2028\u2029]/.test(value) || (value.includes("'") && /["$`\\]/.test(value));
  if (unsafe) throw Object.assign(new Error("o valor tem uma combinação de caracteres que não dá para guardar com segurança"), { code: "unsafe-value", variable: name });
  return value.includes("'") ? `"${value}"` : `'${value}'`;
}

export const definirVariavel = (raiz, nome, valor) => setVariables(raiz, { [nome]: valor });

// Several at once ({ name: value or null }), in a single write: whoever reads meanwhile never sees half of the change. A refused one changes nothing.
export function setVariables(raiz, variables) {
  const changes = Object.entries(variables).map(([name, value]) => {
    if (!NOME.test(name)) throw new Error(`nome de variável inválido: ${name}`);
    return [name, value === null ? null : quoted(name, value)];
  });
  const file = join(raiz, ".env"), exists = existsSync(file);
  if (!exists && changes.every(([, value]) => value === null)) return;
  let lines = exists ? readFileSync(file, "utf8").split(/\r?\n/) : [];
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  for (const [name, value] of changes) lines = withVariable(lines, name, value);
  const temporary = file + ".tmp";
  writeFileSync(temporary, lines.length ? lines.join("\n") + "\n" : "", { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

function withVariable(lines, name, value) {
  const itsLine = new RegExp(`^[ \t]*(export[ \t]+)?${name}[ \t]*=`);
  const result = [];
  let found = false;
  for (const line of lines) {
    if (!itsLine.test(line)) { result.push(line); continue; }
    if (value === null || found) continue; // repeated: only the first stays
    result.push(`${name}=${value}`);
    found = true;
  }
  if (value !== null && !found) result.push(`${name}=${value}`);
  return result;
}

// Reads the root .env variables: name -> value (without outer quotes). Missing file: {}.
export function lerVariaveis(raiz) {
  const arquivo = join(raiz, ".env");
  if (!existsSync(arquivo)) return {};
  const saida = {};
  for (const l of readFileSync(arquivo, "utf8").split(/\r?\n/)) {
    const m = /^[ \t]*(?:export[ \t]+)?([A-Z_][A-Z0-9_]*)[ \t]*=(.*)$/.exec(l);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && /^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    if (!(m[1] in saida)) saida[m[1]] = v;
  }
  return saida;
}
