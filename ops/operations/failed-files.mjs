// A `node --test` reporter: one line for each test file that failed. .github/workflows/testes.yml runs those files once more.
// It reads the summary of each file, because the `file` of a failure is where the test was declared, which may be a shared helper.
// A file that did not even load has no summary: it fails as a test with its own path as name.
import { resolve } from "node:path";

export default async function* failedFiles(events) {
  const seen = new Set();
  for await (const { type, data } of events) {
    const file = type === "test:summary" && !data.success ? data.file : type === "test:fail" && data.name && resolve(data.name) === data.file ? data.file : null;
    if (file && !seen.has(file)) { seen.add(file); yield `${file}\n`; }
  }
}
