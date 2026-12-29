// Kill a child and everything it opened. POSIX: the child must have been started with `detached: true` (leader of its
// own group) and the signal goes to the group. Windows: `taskkill /T /F` walks the tree down by pid.
import { spawnSync } from "node:child_process";

export const lideraGrupo = (plataforma = process.platform) => plataforma !== "win32";

const WINDOWS_LIST = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CommandLine)\" }";
// The command lines of what `child` opened and is still open, from the outside in. For whoever has to find out what got stuck; without the list, [].
export function openPrograms(child, { platform = process.platform, run = spawnSync } = {}) {
  if (!child?.pid) return [];
  const r = platform === "win32" ? run("powershell", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_LIST], { encoding: "utf8", timeout: 15_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    : run("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8", timeout: 5000, maxBuffer: 16 * 1024 * 1024 });
  const rows = String(r.stdout ?? "").split(/\r?\n/).map((l) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(l)).filter(Boolean).map(([, pid, parent, line]) => ({ pid: Number(pid), parent: Number(parent), line: line.trim() }));
  const found = [{ pid: child.pid }];
  for (const of of found) for (const row of rows) if (row.parent === of.pid && !found.some((f) => f.pid === row.pid)) found.push(row);
  return found.slice(1).map((f) => f.line);
}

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
