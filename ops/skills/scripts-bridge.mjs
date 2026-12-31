// Help for whoever writes a skill script (company agent spec, section 7).
// The executor (ops/skills/scripts.mjs) passes this file's address in process.argv[2]; the script does not know the path:
//   const { entrada, ponte, responder } = await import(process.argv[2]);
//   const e = await entrada();
//   const r = await ponte("brain_horas", { mes: "2026-09" });   // level 2 only, header tools only
//   responder({ total: 1 });                                         // writes {"saida":...} and exits with 0
//   if (await ensaio()) responder({ faria: [...] });                  // level 3: a rehearsal changes nothing, tells what it would do
// The scripts saved in each installation ask for these four exports by name, so they stay in Portuguese.
// Protocol: JSON lines. Input: 1st stdin line {"entrada":...}; bridge answers come on the following.
import { createInterface } from "node:readline";

const inputLines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const waiting = new Map();
let nextId = 1;
let firstLine = null;
let rehearsing = false;
let pumping = false;

async function readLine() { const { value, done } = await inputLines.next(); return done ? null : value; }

async function pump() {
  if (pumping) return;
  pumping = true;
  for (let l = await readLine(); l !== null; l = await readLine()) {
    let r; try { r = JSON.parse(l).ponte; } catch { continue; }
    const p = waiting.get(r?.id);
    if (!p) continue;
    waiting.delete(r.id);
    if (!waiting.size) process.stdin.unref?.();
    if (r.erro !== undefined) p.reject(new Error(r.erro)); else p.resolve(r.resultado);
  }
}

export function entrada() {
  firstLine ??= readLine().then((l) => {
    if (l === null) throw new Error("sem entrada");
    const message = JSON.parse(l);
    rehearsing = message.ensaio === true;
    process.stdin.unref?.(); // without a pending bridge, reading the input does not keep the process alive
    pump();
    return message.entrada;
  });
  return firstLine;
}

export async function ensaio() { await entrada(); return rehearsing; }

export function ponte(tool, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    process.stdin.ref?.();
    process.stdout.write(JSON.stringify({ ponte: { id, tool, params } }) + "\n");
  });
}

export function responder(saida) {
  process.stdout.write(JSON.stringify({ saida }) + "\n", () => process.exit(0));
}
