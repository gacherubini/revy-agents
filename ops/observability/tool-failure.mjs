// What kind of failure a tool's end was, read from its raw output where it still exists (ops/claude-code/stream.mjs, ops/agent/steps.mjs).
// Only the word goes on, never the text:
//   answered  the command ran and answered no (grep without a match, a failing test): the tool did its work
//   login     the app no longer accepts the access: connecting again solves it
// null: any other failure.
const COMMAND = /^(?:Bash|PowerShell)$/;
const MISSING = /command not found|not recognized as|permission denied|permission to \S+ denied|operation not permitted/i;
// 124 is a timeout, 126 and 127 a command that cannot run, from 128 on a signal that killed it.
const LAST_ANSWER = 123;
// Not 403 or "forbidden": GitHub also answers that for a limit or for a place the person never had access to.
const LOGIN = /\b401\b|unauthori[sz]ed|bad credentials|invalid_grant|requires authentication|(?:token|session|credentials?|login|sess[aã]o)\b[^.\n]{0,40}\b(?:expired|revoked|expirad[oa]|expirou)|(?:entre|conecte|reconecte) (?:de novo|em Conexões)|não está conectad|no (?:active |connected )?(?:connection|account)s? found/i;

export function toolFailureKind(tool, output) {
  const text = String(output ?? ""), code = COMMAND.test(tool) ? /^Exit code (\d+)\b/.exec(text)?.[1] : null;
  if (code) return Number(code) <= LAST_ANSWER && !MISSING.test(text) ? "answered" : null;
  return !COMMAND.test(tool) && LOGIN.test(text.slice(0, 4000)) ? "login" : null;
}
