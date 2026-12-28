// `brain-claude-*` scopes live outside the dashboard cgroup and survive its restart.
// Only the dashboard service runs `claude`, so when the service starts every existing scope is an orphan. A process outside
// the service (a released conversation running the server by hand) must not stop the scopes of live claudes.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { comandoDoClaude, memoryCeiling, pararArvoreDoClaude } from "./execution.mjs";
import { existsSync, readFileSync } from "node:fs";

const TEM_SYSTEMD_RUN = existsSync("/usr/bin/systemd-run") || existsSync("/bin/systemd-run");

const lerCgroup = () => readFileSync("/proc/self/cgroup", "utf8");

export function pararEscoposOrfaos({ plataforma = process.platform, executar = spawnSync, temSystemdRun = TEM_SYSTEMD_RUN, prefixoUnits = "brain-", cgroup = lerCgroup } = {}) {
  if (plataforma !== "linux" || !temSystemdRun) return { parados: 0 };
  let doServico = false;
  try {
    doServico = String(cgroup()).split("\n").some((linha) => linha.trim().endsWith(`/${prefixoUnits}painel.service`));
  } catch { /* no readable cgroup: there is no way to prove it is the service */ }
  if (!doServico) {
    console.log("Painel: fora do serviço do painel, scopes de claude não são tocados.");
    return { parados: 0, pulado: "fora do serviço do painel" };
  }
  try {
    const lista = executar("systemctl", ["--user", "list-units", "--type=scope", "--plain", "--no-legend", "brain-claude-*"], { encoding: "utf8" });
    if (!lista || lista.status !== 0) return { parados: 0 };
    const unidades = String(lista.stdout ?? "").split("\n")
      .map((linha) => linha.trim().split(/\s+/)[0])
      .filter((nome) => nome && nome.startsWith("brain-claude-") && nome.endsWith(".scope"));
    if (!unidades.length) return { parados: 0 };
    const r = executar("systemctl", ["--user", "stop", ...unidades], { encoding: "utf8", timeout: 30_000 });
    return { parados: r && r.status === 0 ? unidades.length : 0 };
  } catch {
    return { parados: 0 };
  }
}

// The server's lint, tests and `npm ci` run code the model wrote: in their own scope, with `claude`'s memory cap,
// whoever overflows dies there and does not bring down the dashboard. The name matches what pararEscoposOrfaos stops on startup. Outside Linux with systemd the
// command comes back as it came (`escopo: false`). The scope shell tells, at the end, whether the system killed one of its own for memory: without this
// `node --test` only says a test failed.
const MARCA_DE_MEMORIA = "revy-sem-memoria-";
export const FALTOU_MEMORIA = "Faltou memória para os testes, e o sistema encerrou um processo deles. Isso não é um teste que falhou.";
// The same, to whoever reads the card: `limit` is the one the scope reached (`memoryLimit`), only on Linux with systemd.
export const outOfMemory = (limit) => `${FALTOU_MEMORIA} ${limit
  ? `Cada tarefa pode usar até ${limit} de memória neste computador. Para dar mais, ponha um valor maior em CLAUDE_MEMORIA_MAX, no .env do workspace, reinicie o painel e retome o card.`
  : "Feche o que não usa no computador e retome o card."}`;
export function comandoNoEscopo({ bin, args = [], ambiente, teto = memoryCeiling(), spawn, ...sonda }) {
  const id = randomUUID(), unidade = `brain-claude-checagem-${id}`, marca = `${MARCA_DE_MEMORIA}${id}`, ownLimit = `${marca}-own-limit`;
  // `oom_kill` in memory.events counts any kill, also when the whole computer ran short. The scope reached its own limit only if `oom` moved in
  // memory.events.local, which leaves out the cgroups inside it (kernel, cgroup-v2, "Memory Interface Files").
  const roteiro = `"$@"\nc=$?\nd="/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup)"\nif grep -q '^oom_kill [1-9]' "$d/memory.events" 2>/dev/null; then\n  echo ${marca} >&2\n  grep -q '^oom [1-9]' "$d/memory.events.local" 2>/dev/null && echo ${ownLimit} >&2\nfi\nexit $c`;
  const c = comandoDoClaude({ bin: "/bin/sh", args: ["-c", roteiro, "sh", bin, ...args], ambiente, teto, unidade, ...sonda });
  const semLer = ({ saida }) => ({ semMemoria: false, saida });
  if (c.comando !== "systemd-run") return { comando: bin, args, env: ambiente, unidade, escopo: false, parar: async () => {}, lerFim: semLer };
  let parada = null;
  return {
    ...c, unidade, escopo: true,
    // Stops what was left in the scope (timeout, Stop, a server the test left behind). Only once; never rejects.
    parar: () => (parada ??= pararArvoreDoClaude({ unidade, escopo: true, env: c.env, ...(spawn && { executar: spawn }) })),
    // `codigo` null: the shell itself died by signal, and the caller did not kill it.
    // `memoryLimit`: only when the scope reached it; a computer short on memory does not get better with a higher one.
    lerFim: ({ codigo, saida }) => {
      const semMemoria = codigo !== 0 && (codigo === null || saida.includes(marca));
      return { semMemoria, saida: saida.replace(`${marca}\n`, "").replace(`${ownLimit}\n`, ""), ...(semMemoria && saida.includes(ownLimit) && { memoryLimit: teto }) };
    },
  };
}
