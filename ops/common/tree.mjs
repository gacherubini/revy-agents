// Kill a child and everything it opened. POSIX: the child must have been started with `detached: true` (leader of its
// own group) and the signal goes to the group. Windows: `taskkill /T /F` walks the tree down by pid.
import { spawnSync } from "node:child_process";

export const lideraGrupo = (plataforma = process.platform) => plataforma !== "win32";

// Every process that descends from `pid`. Without `ps`, none.
function descendants(pid) {
  const rows = String(spawnSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8", timeout: 5000 }).stdout ?? "").split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const found = [pid];
  for (const parent of found) for (const [child, ppid] of rows) if (ppid === parent && !found.includes(child)) found.push(child);
  return found.slice(1);
}

// `detached` (POSIX): also what left the group and still descends from the child, like the browser a test opened. It is read before the kill, which
// breaks the link to the parent; one whose own parent had already exited is not found. A child that exited is not followed: its pid may be reused.
export function matarArvore(filho, { sinal = "SIGKILL", plataforma = process.platform, detached = false } = {}) {
  const outside = detached && filho?.pid && filho.exitCode === null && filho.signalCode === null && lideraGrupo(plataforma) ? descendants(filho.pid) : [];
  try {
    if (lideraGrupo(plataforma)) process.kill(-filho.pid, sinal);
    else spawnSync("taskkill", ["/pid", String(filho.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } catch { /* the group is already gone */ }
  for (const pid of outside) try { process.kill(pid, sinal); } catch { /* died with the group */ }
  try { filho.kill(sinal); } catch { /* same */ }
}
