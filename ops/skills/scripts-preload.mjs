// Loaded with --import before level 1 and 2 scripts (ops/skills/scripts.mjs). --permission does not close the network
// and the static check is textual, so here the doors a name assembled at runtime would open are removed:
// the network globals, internal module access by name and swapping the bridge address in process.argv.
for (const name of ["fetch", "WebSocket", "EventSource", "XMLHttpRequest", "Request", "Response", "Headers"]) {
  delete globalThis[name];
}
const refuse = () => { throw new Error("proibido em script de nível 1 e 2"); };
for (const name of ["getBuiltinModule", "binding", "_linkedBinding", "dlopen"]) {
  Object.defineProperty(process, name, { value: refuse, writable: false, configurable: false });
}
Object.freeze(process.argv);
// Node on Windows restores some variables even with `env: {}` on spawn. The contract is an empty environment:
// no server variable (key, token, .env) may reach the script, not even by system inheritance.
for (const name of Object.keys(process.env)) delete process.env[name];
