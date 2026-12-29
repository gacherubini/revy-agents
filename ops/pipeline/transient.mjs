// Errors that pass by themselves (the service is overloaded, the network dropped), and how long to wait before each new try.
// Anything not recognized here locks the task at once: a permanent error tried again only spends time and usage.

export const NETWORK_CODES = /\b(?:ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b/;
const PASSING = [
  NETWORK_CODES,
  // A number alone is not a status: "line 512" and "500 rows" are permanent errors.
  /\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?:\s+code)?|API Error)\s*[:=]?\s*5\d\d\b/i,
  /\boverloaded(?:_error)?\b/i,
  /\btemporarily limiting requests\b/i,
  // The sentences of Claude Code and Node without a code. A certificate or proxy problem also starts with "Unable to connect to
  // API", but goes on with ":" and does not pass by itself.
  /\bConnection error\b|\bfetch failed\b|\bsocket hang up\b/i,
  /\bUnable to connect to API\. Check your internet/i,
  /\bRequest timed out\. Check your internet/i,
];

// 1 h 51 min in all: enough for an outage in the middle of the night, without insisting on a service that is down.
const WAITS_MS = Object.freeze([1, 5, 15, 30, 60].map((minutes) => minutes * 60_000));
export const MAX_TRANSIENT_FAILURES = WAITS_MS.length + 1;
// The wait after failure number `attempt` in a row; null after the last one, which locks.
export const retryDelay = (attempt) => WAITS_MS[attempt - 1] ?? null;

// The words of an error and of what it carries inside (`cause`, `response`...).
export function errorDetails(value) {
  const parts = [], seen = new Set();
  const visit = (current, depth = 0) => {
    if (typeof current === "string" || typeof current === "number") { parts.push(String(current)); return; }
    if (!current || typeof current !== "object" || depth >= 4 || seen.has(current)) return;
    seen.add(current);
    for (const key of ["message", "error", "erro", "code", "status", "statusCode", "statusText", "body", "data", "cause", "response"]) visit(current[key], depth + 1);
  };
  visit(value);
  return parts.join(" ");
}

export function isTransientFailure(value) {
  const details = errorDetails(value), status = Number(value?.status ?? value?.statusCode ?? value?.response?.status);
  return (status >= 500 && status <= 599) || PASSING.some((pattern) => pattern.test(details));
}
