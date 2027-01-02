import assert from "node:assert/strict";
import { test } from "node:test";
import { toolFailureKind } from "./tool-failure.mjs";

test("a command that ran and answered no is not a broken tool", () => {
  for (const out of ["Exit code 1", "Exit code 1\n3 failing", "Exit code 2\nls: cannot access 'x': No such file or directory", "Exit code 123\n"]) assert.equal(toolFailureKind("Bash", out), "answered", out);
});

test("missing command, denied access, timeout and killed command stay errors", () => {
  for (const out of ["Exit code 127\nbash: jq: command not found", "Exit code 1\nbash: line 3: ffprobe: command not found", "Exit code 1\nbash: /x: Permission denied", "Exit code 128\nfatal", "Exit code 1\nremote: Permission to acme/loja.git denied to ana.",
    "Exit code 124\n", "Exit code 137\nKilled", "Permission to use Bash has been denied", "Command timed out after 2m", "", null]) assert.equal(toolFailureKind("Bash", out), null, String(out));
});

test("only a refused access is a login failure", () => {
  for (const out of ["401 Unauthorized", '{"message":"Bad credentials"}', "invalid_grant", "The access token has expired", "Login expirado. Entre de novo pelo painel.", "O WhatsApp não está conectado. A pessoa conecta em Conexões, no painel."]) assert.equal(toolFailureKind("composio_ana__GITHUB_GET", out), "login", out);
  for (const out of ["403 Forbidden", "429 rate limit reached", "Validation Failed: invalid path", "404 Not Found", "issue 4012", "ENOENT"]) assert.equal(toolFailureKind("composio_ana__GITHUB_GET", out), null, out);
  // A command's output may talk about a login without the tool having lost one.
  assert.equal(toolFailureKind("Bash", "Exit code 1\n401 Unauthorized"), "answered");
});
