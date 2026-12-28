// A container service is a process group: service.mjs → bash → gateway → MCP servers. The supervisor
// (desktop/local/supervisor.mjs) starts the next as soon as it receives "exit"; here that notice only goes out when the whole group
// exited. Notifying on the death of the first would make the new gateway find the port still taken by the old one.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";

const STEP_MS = 100;
export const EXIT_DEADLINE_MS = 10_000;

// Signal 0 only asks whether there is someone in the group.
function sendSignal(pid, signal) {
  try { process.kill(-pid, signal); return true; } catch { return false; }
}

async function emptyGroup(pid, deadlineMs) {
  const end = Date.now() + deadlineMs;
  while (sendSignal(pid, 0)) {
    if (Date.now() >= end) sendSignal(pid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, STEP_MS));
  }
}

// Opens `cmd` as a group leader. Returns { pid, exitCode } with the "exit"(code) event; -1 is "did not open" or "killed by signal".
export function openGroup(cmd, args, options = {}) {
  const child = spawn(cmd, args, { stdio: "ignore", ...options, detached: true });
  const group = Object.assign(new EventEmitter(), { pid: child.pid, exitCode: null, prazoMs: EXIT_DEADLINE_MS });
  const exit = (code) => {
    if (group.exitCode !== null) return;
    group.exitCode = code ?? -1;
    group.emit("exit", group.exitCode);
  };
  child.once("error", () => exit(-1));
  child.once("exit", async (code) => {
    sendSignal(child.pid, "SIGTERM"); // what was left of a leader that fell on its own
    await emptyGroup(child.pid, group.prazoMs);
    exit(code);
  });
  return group;
}

// Asks to exit and, past the deadline, kills. Resolves with the group empty.
export function killGroup(group, { prazoMs = EXIT_DEADLINE_MS } = {}) {
  if (group.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    group.prazoMs = prazoMs;
    const timer = setTimeout(() => sendSignal(group.pid, "SIGKILL"), prazoMs);
    group.once("exit", () => { clearTimeout(timer); resolve(); });
    sendSignal(group.pid, "SIGTERM");
  });
}
