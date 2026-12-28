// Measures of a conversation, from the steps the brain-tetos plugin writes (ops/agent/steps.mjs).
// (The envelope failure right after the inner tool failure is an echo and does not count.)
// The plugin sees `tool_call` (the envelope) and again the inner tool: the envelope only counts when it failed without reaching the inner one.
const SEARCHES = new Set(["tool_search", "tool_describe"]);

export function measure(events, startMs) {
  const steps = events.filter((e) => e?.tipo === "passo");
  const ends = steps.filter((e) => e.fase === "fim");
  // An inner tool failure comes followed by the envelope failure: it is a single error. The envelope fails alone when the name does not even exist.
  const echo = (e, i) => e.tool === "tool_call" && e.ok === false && ends[i - 1]?.ok === false && ends[i - 1]?.tool !== "tool_call" && !SEARCHES.has(ends[i - 1]?.tool);
  const own = ends.filter((e, i) => !echo(e, i));
  const counted = own.filter((e) => e.tool !== "tool_call" || e.ok === false);
  const tentadas = [...new Set(steps.map((e) => e.tool).filter((t) => t && t !== "tool_call"))];
  const first = steps[0]?.t;
  return {
    chamadas: counted.length,
    procuras: ends.filter((e) => SEARCHES.has(e.tool)).length,
    erros: own.filter((e) => e.ok === false).length,
    desconhecidas: ends.filter((e) => /Unknown tool id/i.test(String(e.saida ?? ""))).length,
    primeiroPassoMs: Number.isFinite(first) ? first - startMs : null,
    tentadas,
  };
}
