// Which test files each part of .github/workflows/testes.yml runs. The slowest go first, each to the part with the least work so far,
// so the parts finish close together. The times, in seconds, are in test-times.json: only the files that take 2 s or more.
// An old time only makes the parts less even; no file is ever left out.
//
//   node ops/operations/test-parts.mjs 3/10          the files of part 3 of 10
//   node ops/operations/test-parts.mjs times <log>   the new test-times.json, from the "Time per file" of the parts' logs
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { arquivosDaSuite } from "./nightly-suite.mjs";

const QUICK = 0.5, KEEP = 2;

export function share(files, times, part, total) {
  const time = (f) => times[f] ?? QUICK, load = Array(total).fill(0), mine = [];
  for (const f of [...files].sort((a, b) => time(b) - time(a) || (a < b ? -1 : 1))) {
    const to = load.indexOf(Math.min(...load));
    load[to] += time(f);
    if (to === part - 1) mine.push(f);
  }
  return mine;
}

export function readTimes(log) {
  const times = {};
  for (const [, seconds, file] of String(log).matchAll(/(?:^|\s)(\d+(?:\.\d)?) (\S+\.test\.[cm]?js)$/gm)) if (Number(seconds) >= KEEP) times[file] = Math.max(times[file] ?? 0, Math.round(Number(seconds)));
  return Object.fromEntries(Object.entries(times).sort(([a], [b]) => (a < b ? -1 : 1)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [what, log] = process.argv.slice(2), [, part, total] = /^(\d+)\/(\d+)$/.exec(what ?? "")?.map(Number) ?? [];
  if (what === "times" && log) console.log(JSON.stringify(readTimes(readFileSync(log, "utf8")), null, 2));
  else if (part >= 1 && part <= total) console.log(share(arquivosDaSuite(process.cwd(), "inteira"), JSON.parse(readFileSync(new URL("./test-times.json", import.meta.url), "utf8")), part, total).join("\n"));
  else { console.error("usage: test-parts.mjs <part>/<total>  |  times <log>"); process.exit(1); }
}
