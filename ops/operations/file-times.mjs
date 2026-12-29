// A `node --test` reporter: "<seconds> <file>" for each test file. .github/workflows/testes.yml shows them in the log of each part;
// ops/operations/test-times.json, which spreads the files (test-parts.mjs), is made from them.
import { relative } from "node:path";

export default async function* fileTimes(events) {
  for await (const { type, data } of events) if (type === "test:summary" && data.file) yield `${Math.round(data.duration_ms / 100) / 10} ${relative(process.cwd(), data.file).replaceAll("\\", "/")}\n`;
}
