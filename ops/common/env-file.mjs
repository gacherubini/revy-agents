// Writes a variable to the root .env without touching the rest: other lines and comments stay as they are.
// The line for `nome` is replaced in place; if it does not exist, it goes at the end; `null` removes the line.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const NOME = /^[A-Z_][A-Z0-9_]*$/;

// Who reads the .env: lerVariaveis, Node (--env-file), docker compose and the bash that starts the gateway (`. .env`). A plain value goes
// as is; any other goes in single quotes, where all of them read it literally and bash runs nothing. One with a single quote goes
// in double quotes, unless it also has what they would interpret there: that one is refused.
const PLAIN = /^[A-Za-z0-9_./:@%+=,?-]*$/;
function quoted(nome, valor) {
  if (typeof valor !== "string" || /[\r\n]/.test(valor)) throw new Error("o valor não pode ter quebra de linha");
  if (PLAIN.test(valor)) return valor;
  const unsafe = /[\0\u2028\u2029]/.test(valor) || (valor.includes("'") && /["$`\\]/.test(valor));
  if (unsafe) throw Object.assign(new Error("o valor tem uma combinação de caracteres que não dá para guardar com segurança"), { code: "unsafe-value", variable: nome });
  return valor.includes("'") ? `"${valor}"` : `'${valor}'`;
}

export const definirVariavel = (raiz, nome, valor) => definirVariaveis(raiz, { [nome]: valor });

// Several at once ({ name: value or null }), in a single write: whoever reads meanwhile never sees half of the change. A refused one changes nothing.
export function definirVariaveis(raiz, variaveis) {
  const pedidas = Object.entries(variaveis).map(([nome, valor]) => {
    if (!NOME.test(nome)) throw new Error(`nome de variável inválido: ${nome}`);
    return [nome, valor === null ? null : quoted(nome, valor)];
  });
  const arquivo = join(raiz, ".env");
  const existe = existsSync(arquivo);
  if (!existe && pedidas.every(([, valor]) => valor === null)) return;
  let linhas = existe ? readFileSync(arquivo, "utf8").split(/\r?\n/) : [];
  if (linhas.length && linhas[linhas.length - 1] === "") linhas.pop();
  for (const [nome, valor] of pedidas) linhas = comVariavel(linhas, nome, valor);
  const temporario = arquivo + ".tmp";
  writeFileSync(temporario, linhas.length ? linhas.join("\n") + "\n" : "", { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporario, 0o600);
  renameSync(temporario, arquivo);
}

function comVariavel(linhas, nome, valor) {
  const dela = new RegExp(`^[ \t]*(export[ \t]+)?${nome}[ \t]*=`);
  const novas = [];
  let achou = false;
  for (const l of linhas) {
    if (!dela.test(l)) { novas.push(l); continue; }
    if (valor === null || achou) continue; // repeated: only the first stays
    novas.push(`${nome}=${valor}`);
    achou = true;
  }
  if (valor !== null && !achou) novas.push(`${nome}=${valor}`);
  return novas;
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
