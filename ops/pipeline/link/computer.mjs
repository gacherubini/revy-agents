// The Developer on the person's own computer: the pipeline alone, without dashboard, database or gateway. The desktop app starts it (desktop/computer.mjs).
//   first line of stdin   { url, key, headers }   never in argv or in the environment, which other programs of this computer can read
//   next lines            { headers }             the app renewed its sign-in; { pause: true } or { stop: true }: ends, saying so to the server
//   stdout                one JSON per line: { what: "state", status, update? } | { what: "working", cards } | { what: "error", message } | { what: "ended", removed? }
// BRAIN_WORKSPACE is a folder of its own: the settings that come from the server (context.mjs), the folders of the cards and the worktrees.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { criarClaudeCode } from "../../../site/server/claude-code.mjs";
import { criarCiclo } from "../../claude-code/cycle.mjs";
import { BINARIO, claudeIdentity } from "../../claude-code/login.mjs";
import { matarClaudeOrfao } from "../../../site/server/resume-chat.mjs";
import { pastaDeRepos } from "../../claude-code/repos.mjs";
import { linhaJson, linhas } from "../../common/lines.mjs";
import { raizDoWorkspace } from "../../common/roots.mjs";
import { criarCapacidade } from "../capacity.mjs";
import { listarCards } from "../cards.mjs";
import { limpar, pastaDeTrabalho } from "../folder.mjs";
import { criarEsteira } from "../pipeline.mjs";
import { criarLeitorGitHub } from "../watchdog.mjs";
import { applyContext, contextVersion } from "./context.mjs";
import { homeFiles } from "./files.mjs";
import { homeApps } from "./home-apps.mjs";
import { connectHome } from "./home.mjs";
import { ACTIONS, LOOKS } from "./router.mjs";

const TICK_MS = 60_000, LOOK_MS = 1000, SAY_MS = 20_000, STEPS_MS = 400, MAX_STEPS = 3000, OVER = ["feito", "cancelado"];
const say = (what, data = {}) => process.stdout.write(linhaJson({ what, ...data }));
const fail = (e) => say("error", { message: String(e?.message ?? e).slice(0, 500) });

// What this program opened (claude, tests, browser) does not go on without it: nobody would see it, and it would go on spending the person's account.
function endMine() {
  if (process.platform === "win32") { try { execFileSync("taskkill", ["/PID", String(process.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch { /* it goes with the tree */ } return; }
  const kids = new Map();
  try {
    for (const l of execFileSync("/bin/ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).split("\n")) { const [pid, of] = l.trim().split(/\s+/).map(Number); if (pid) kids.set(of, [...(kids.get(of) ?? []), pid]); }
  } catch { return; }
  const mine = [process.pid]; for (const p of mine) mine.push(...(kids.get(p) ?? []));
  for (const p of mine.slice(1)) { try { process.kill(p, "SIGKILL"); } catch { /* already gone */ } }
}

// { end, renew } work from the first moment, also while the server cannot be reached; `running` is the pipeline open: { esteira, link }.
export function runAtHome({ url, key, headers: first = {}, raiz = raizDoWorkspace(), env = process.env, tickMs = TICK_MS, onEnd = () => {}, ...options }) {
  let headers = first, esteira = null, clocks = [], ending = false, ready, pessoas = new Set(), sending = new Set();
  const opened = new Promise((ok) => { ready = ok; });
  for (const d of ["config", "estado"]) mkdirSync(join(raiz, d), { recursive: true });

  const link = connectHome({ url, key, headers: () => headers, onState: (s) => { say("state", { status: s.status, ...(s.update && { update: s.update }) }); if (s.status === "removed") end({ removed: true }); },
    before: async (name, [one]) => { await opened; await refresh(); await files.down(Number(one?.numero ?? one)); },
    // Who is signed in does not need the pipeline open, which takes a while the first time.
    onAction: async (name, args) => { if (name === "look.claude") return whoIsHere(); await opened; return act(name, args); } });
  const files = homeFiles({ raiz, link, onError: fail });
  const refresh = async () => { const c = await link.ask("context", [contextVersion(raiz)]); if (c) applyContext(raiz, c); };
  // The card's files go up before what the card says about them: who reads "plan ready" finds the plan.
  const ABOUT = new Set(["mudar", "mudarComAntes", "evento"]);
  const banco = { call: async (name, args) => { if (ABOUT.has(name)) await files.up(args[0]); return link.banco.call(name, args); } };

  // Which Claude account the cards spend here. The server asks when the person looks; it also goes with what is alive.
  // "unknown" says that this app answers, but could not tell yet: without it the server takes it for an old one.
  let claude = { state: "unknown" }, asking = null;
  const whoIsHere = () => (asking ??= claudeIdentity({ bin: BINARIO(env), env }).then((v) => (claude = v ?? claude)).finally(() => { asking = null; }));

  // The apps of the cards that ran here open here.
  const apps = homeApps({ raiz, banco, env, ...options.apps });

  async function act(name, args) {
    if (name.startsWith("look.app.")) return apps.act(name.slice("look.app.".length), args);
    if (name.startsWith("look.")) {
      const look = name.slice(5);
      if (!LOOKS.includes(look)) throw Object.assign(new Error("not on the list"), { status: 400 });
      return ciclo[look]?.(...args);
    }
    if (!ACTIONS.includes(name)) throw Object.assign(new Error("not on the list"), { status: 400 });
    const [one, ...rest] = args, numero = Number(one?.numero ?? one);
    // Stop does not wait for anything.
    if (["parar", "arquivosMudados", "fileChange"].includes(name)) return esteira[name](...args);
    const given = Array.isArray(one?.anexos) ? [{ ...one, anexos: one.anexos.map((n) => join(pastaDeTrabalho(raiz, numero), "anexos", String(n).replace(/^.*[/\\]/, ""))) }, ...rest] : args;
    try { return await esteira[name](...given); } finally { esteira.tique().catch(fail); }
  }

  // The live screen: what the model writes goes up in groups; of the text still being written, only the last one.
  let steps = [], going = false;
  const step = (conversa, event, t = Date.now()) => {
    if (event.tipo === "parcial") steps = steps.filter(([c, e]) => c !== conversa || e.tipo !== "parcial");
    steps.push([conversa, event, t]);
    if (steps.length > MAX_STEPS) steps.shift();
  };
  const sendSteps = async () => {
    if (going || !steps.length) return;
    going = true;
    const now = steps.splice(0, 200);
    try { await link.ask("steps", [now]); } catch { /* the conversation has the answer anyway */ } finally { going = false; }
  };

  const reposDir = options.reposDir ?? pastaDeRepos(), ciclo = options.ciclo ?? criarCiclo({ raiz, reposDir, env });
  const { vagas, vez } = criarCapacidade({ banco, env });
  const tell = (n) => (...a) => link.ask(n, a);
  const running = (async () => {
    await refresh();
    const claudeCode = criarClaudeCode({ raiz, env, estadoPassos: () => join(raiz, "estado"), aoPasso: step, ciclo, reposDir, vagas, vez,
      // There is no database here: the Monitor's row goes to the server. An older server refuses it, and the card goes on.
      writeTurn: tell("turn") });
    esteira = criarEsteira({
      raiz, banco, claudeCode, ciclo, vagas, vez, env, github: criarLeitorGitHub(), matarOrfao: matarClaudeOrfao, atHome: true, registrarPasso: step,
      conversas: { registrar: tell("conversas.registrar"), renomear: tell("conversas.renomear") },
      avisos: Object.fromEntries(["dizer", "depois", "pergunta", "plano", "resposta"].map((n) => [n, tell(`avisos.${n}`)])),
      // The workspace is the server's: it publishes its own copy of the card's plan. What is removed, it removes when the card is marked as cleaned.
      sincronizar: async ({ apenas = [] }) => {
        const numero = Number(/\/esteira\/(\d+)-/.exec(apenas.find((p) => !p.endsWith("/")) ?? "")?.[1]);
        if (!numero) return { status: "feito" };
        await files.up(numero);
        const { commit } = await link.ask("publish", [numero]);
        return { status: commit === "pendente" ? "ocupado" : commit === "sem-mudanca" ? "limpo" : "feito" };
      },
      ...options.esteira,
    });
    for (const c of await listarCards(banco)) if (!OVER.includes(c.estado)) await files.down(c.numero).catch(fail);
    await esteira.recuperar();
    await apps.start();
    esteira.naHora(() => !ending);
    ready();

    let last = "", told = 0, telling = false, working = "";
    const look = async () => {
      const cards = esteira.retrato(), numbers = Object.keys(cards), talks = [...pessoas].flatMap((p) => claudeCode.andamento(p)), app = apps.state(), now = JSON.stringify([cards, talks, claude, app]);
      if (String(numbers) !== working) { working = String(numbers); say("working", { cards: numbers.length }); whoIsHere().catch(fail); }
      // One look at each folder at a time: with the server away they would pile up in front of what the card says next.
      for (const n of numbers) if (!sending.has(n)) { sending.add(n); files.up(Number(n)).then(() => files.up(Number(n), { large: true })).catch(() => {}).finally(() => sending.delete(n)); }
      if (telling || (now === last && Date.now() - told < SAY_MS)) return;
      telling = true;
      try { await link.ask("alive", [{ cards, talks, now: Date.now(), claude, app }]); last = now; told = Date.now(); } catch { /* next time */ } finally { telling = false; }
    };
    const tick = async () => {
      whoIsHere().catch(fail);
      for (const c of await listarCards(banco)) pessoas.add(c.pessoa);
      await refresh(); await esteira.tique();
    };
    clocks = [setInterval(() => { look().catch(fail); }, LOOK_MS), setInterval(() => { tick().catch(fail); }, tickMs), setInterval(sendSteps, STEPS_MS),
      setInterval(() => { limpar(raiz, banco, new Date(), { sincronizar: async () => ({ status: "feito" }) }).catch(fail); }, 3_600_000)];
    tick().catch(fail);
    return { esteira, link };
  })();

  async function end({ pause = false, removed = false } = {}) {
    if (ending) return; ending = true;
    esteira?.naHora(null);
    for (const c of clocks) clearInterval(c);
    if (!removed) await Promise.race([link.ask("alive", [{ cards: {}, talks: [], now: Date.now(), pause }]).catch(() => {}), new Promise((ok) => setTimeout(ok, 2000))]);
    link.close();
    await Promise.race([apps.close(), new Promise((ok) => setTimeout(ok, 2000))]).catch(() => {});
    say("ended", { ...(removed && { removed }), ...(pause && { pause }) });
    onEnd();
  }
  return { end, renew: (h) => { headers = h; }, running };
}

if (import.meta.main) {
  const lines = linhas(process.stdin)[Symbol.asyncIterator](), read = async () => { const { value, done } = await lines.next(); return done ? null : JSON.parse(value); };
  const first = await read().catch(() => null);
  if (!first?.url || !first.key) { say("error", { message: "nothing to connect to" }); process.exit(2); }
  const home = runAtHome({ ...first, onEnd: () => { endMine(); process.exit(0); } });
  home.running.catch((e) => { fail(e); endMine(); process.exit(e?.status === 401 ? 0 : 1); });
  // The app closed: nothing of it stays running.
  for (let m; (m = await read().catch(() => ({}))) !== null;) {
    if (m.headers) home.renew(m.headers);
    if (m.pause || m.stop) await home.end({ pause: m.pause === true });
  }
  await home.end();
}
