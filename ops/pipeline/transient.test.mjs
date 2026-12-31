import { test } from "node:test";
import assert from "node:assert/strict";
import { isTransientFailure, retryDelay, MAX_TRANSIENT_FAILURES } from "./transient.mjs";

// What Claude Code, Node and the API really say when the network or the service drops for a while.
const PASSING = [
  "API Error: 529 overloaded_error", "Repeated 529 Overloaded errors", "API Error: 500 internal", "HTTP/1.1 502 Bad Gateway", "status code 503",
  "API Error: Connection error.", "Connection error.", "Unable to connect to API. Check your internet connection", "Unable to connect to API (ECONNREFUSED)",
  "Request timed out. Check your internet connection and proxy settings", "TypeError: fetch failed", "socket hang up",
  "Server is temporarily limiting requests (not your usage limit)", "getaddrinfo EAI_AGAIN api.anthropic.com",
];
// They do not pass by themselves: someone has to look.
const LASTING = [
  "SyntaxError at line 512", "expected 500 rows, got 3", "No overload matches this call", "API Error: 403 forbidden", "API Error: 400 due to tool use concurrency issues.",
  "Unable to connect to API: SSL certificate has expired", "Unable to connect to API: sign in to network or proxy.", "Request timed out after 7200 s", "Tool crashed", "",
];

test("errors that pass by themselves are told apart from the ones that need someone", () => {
  for (const text of PASSING) assert.equal(isTransientFailure({ erro: text }), true, text);
  for (const text of LASTING) assert.equal(isTransientFailure({ erro: text }), false, text);
});

test("the error may come inside another one, or only as a status", () => {
  assert.equal(isTransientFailure(Object.assign(new Error("request"), { cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }) })), true);
  assert.equal(isTransientFailure(Object.assign(new Error("upstream"), { status: 503 })), true);
  assert.equal(isTransientFailure(Object.assign(new Error("upstream"), { status: 404 })), false);
  const loop = new Error("round"); loop.cause = loop;
  assert.equal(isTransientFailure(loop), false);
  assert.equal(isTransientFailure(null), false);
});

test("each wait is longer than the one before, and together they outlast an outage of an hour and a half", () => {
  const waits = Array.from({ length: MAX_TRANSIENT_FAILURES - 1 }, (_, i) => retryDelay(i + 1));
  assert.ok(waits.every((w, i) => i === 0 || w > waits[i - 1]));
  assert.equal(waits[0], 60_000);
  assert.ok(waits.reduce((a, b) => a + b, 0) > 90 * 60_000);
  assert.equal(retryDelay(MAX_TRANSIENT_FAILURES), null, "the last failure has no wait: it locks");
});
