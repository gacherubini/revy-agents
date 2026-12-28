// Event routine: the trigger instead of the time. Here only the shape of trigger and executor; who queries
// the source and runs the items are the other files in this folder.
import { ehLeituraComposio } from "../approval/approval.mjs";
import { ID_CONTA, ehObjeto as objeto } from "../common/util.mjs";
import { lerContas, NOME as NOME_CONTA } from "../claude-code/accounts.mjs";
import { repoValido } from "../pipeline/config.mjs";
import { ehDono } from "../connections/composio-owners.mjs";
import { nomeToolkit } from "../connections/composio.mjs";
import { REVY } from "../agent/agents.mjs";
import { acharSegredos } from "../company/git-sync.mjs";

const FIELD_PATH = /^[A-Za-z_][\w.]{0,80}$/;
const TOOLKIT = /^[A-Z][A-Z0-9_]{1,40}$/;
const GITHUB_TARGETS = ["prs", "issues"];
const FIELDS = {
  github: ["tipo", "alvo", "consulta", "semRascunho", "semBot"],
  composio: ["tipo", "toolkit", "tool", "args", "lista", "campoId", "resumo", "conta"],
};

export const isEventRoutine = (cron) => objeto(cron?.gatilho);

function assertFields(obj, allowed, name) {
  // The field name comes from the model: it may be a secret pasted as a key. It does not come back whole in the error.
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error(`${name}: campo "${acharSegredos(k).length ? "(campo com segredo)" : k.slice(0, 40)}" não existe`);
}

// Returns the normalized trigger or throws Error with the cause in Portuguese.
export function validateTrigger(trigger) {
  if (!objeto(trigger)) throw new Error("o gatilho precisa ser um objeto");
  const fields = FIELDS[trigger.tipo];
  if (!fields) throw new Error('o tipo do gatilho precisa ser "github" ou "composio"');
  assertFields(trigger, fields, "gatilho");
  if (trigger.tipo === "github") {
    if (!GITHUB_TARGETS.includes(trigger.alvo)) throw new Error('o alvo do gatilho do GitHub precisa ser "prs" ou "issues"');
    const c = trigger.consulta;
    if (typeof c !== "string" || c.length < 1 || c.length > 256) throw new Error("a consulta do GitHub precisa ter de 1 a 256 caracteres");
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(c)) throw new Error("a consulta do GitHub não pode ter caractere de controle");
    if (c.startsWith("-")) throw new Error('a consulta do GitHub não pode começar por "-"');
    const filters = {};
    for (const k of ["semRascunho", "semBot"]) {
      if (trigger[k] === undefined) continue;
      if (typeof trigger[k] !== "boolean") throw new Error(`o campo ${k} do gatilho precisa ser verdadeiro ou falso`);
      if (trigger[k]) filters[k] = true;
    }
    return { tipo: "github", alvo: trigger.alvo, consulta: c, ...filters };
  }
  const { toolkit, tool, args, lista, campoId, resumo, conta } = trigger;
  if (typeof toolkit !== "string" || !TOOLKIT.test(toolkit)) throw new Error("o toolkit da Composio é inválido");
  if (!ehLeituraComposio(tool, toolkit)) throw new Error("a fonte da Composio precisa ser uma leitura");
  if (!objeto(args)) throw new Error("os argumentos da fonte precisam ser um objeto");
  if (JSON.stringify(args).length > 2048) throw new Error("os argumentos da fonte passam de 2 KB");
  if (typeof lista !== "string" || (lista !== "" && !FIELD_PATH.test(lista))) throw new Error("o caminho da lista é inválido");
  if (typeof campoId !== "string" || !FIELD_PATH.test(campoId)) throw new Error("o campo do id é inválido");
  if (!Array.isArray(resumo) || resumo.length > 5 || !resumo.every((r) => typeof r === "string" && FIELD_PATH.test(r)) || new Set(resumo).size !== resumo.length) {
    throw new Error("o resumo precisa ter até 5 caminhos, sem repetir");
  }
  if (typeof conta !== "string" || !ID_CONTA.test(conta)) throw new Error("a conta da Composio é inválida");
  return { tipo: "composio", toolkit, tool, args, lista, campoId, resumo, conta };
}

// The routine executor: the agent (default) or Claude Code on an account and repo, owner only.
export function validateExecutor(root, executor, person) {
  if (executor === undefined || executor === null) return { tipo: "agente" };
  if (!objeto(executor)) throw new Error('o executor precisa ser "agente" ou "claude-code"');
  if (executor.tipo === "agente") {
    assertFields(executor, ["tipo"], "executor");
    return { tipo: "agente" };
  }
  if (executor.tipo !== "claude-code") throw new Error('o executor precisa ser "agente" ou "claude-code"');
  assertFields(executor, ["tipo", "conta", "repo"], "executor");
  if (!ehDono(root, person)) throw new Error("o Claude Code numa rotina é só o dono");
  const { conta } = executor;
  if (typeof conta !== "string" || !NOME_CONTA.test(conta) || !lerContas(root).contas.some((c) => c.nome === conta)) {
    throw new Error("a conta do Claude Code não existe");
  }
  const repo = repoValido(executor.repo);
  if (!repo) throw new Error("o repo precisa ser dono/nome do GitHub");
  return { tipo: "claude-code", conta, repo };
}

// The routine delivery: none (the final text goes to the owner) or "review", which only exists for GitHub PRs run by
// Claude Code. Throws outside this combination: the routine stays stopped as invalid.
export function validateDelivery({ entrega, gatilho, executor }) {
  if (entrega === undefined || entrega === null) return null;
  if (entrega !== "review") throw new Error('a entrega precisa ser "review" ou nenhuma');
  if (!objeto(gatilho) || gatilho.tipo !== "github" || gatilho.alvo !== "prs" || !objeto(executor) || executor.tipo !== "claude-code") {
    throw new Error("a entrega review é só para PRs do GitHub com o Claude Code");
  }
  return "review";
}

// Shape of the already stored executor. Anything not absent, valid agent or valid claude-code becomes "invalido": neither agent nor
// claude-code, so no executor takes the routine.
export function executorOf(cron) {
  const e = cron?.executor;
  if (e === undefined || e === null) return { tipo: "agente" };
  if (!objeto(e)) return { tipo: "invalido" };
  const keys = Object.keys(e);
  if (e.tipo === "agente" && keys.length === 1) return { tipo: "agente" };
  if (e.tipo === "claude-code" && keys.every((k) => ["tipo", "conta", "repo"].includes(k))
    && typeof e.conta === "string" && NOME_CONTA.test(e.conta) && repoValido(e.repo) === e.repo) {
    return { tipo: "claude-code", conta: e.conta, repo: e.repo };
  }
  return { tipo: "invalido" };
}

// Third-party text (repo name, account, search) on one line: no bidi/invisible (Cf), no control or line break, cut.
// Where it is shown to the model (the crons tool), it goes inside a CONTEXTO block with the rule before.
export const oneLine = (s, max) => {
  const t = String(s ?? "").replace(/[\p{Cf}]/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const triggerFilters = (g) => {
  const parts = [];
  if (g.semRascunho === true) parts.push("sem rascunho");
  if (g.semBot === true) parts.push("sem bot");
  return parts.length ? ` (${parts.join(" e ")})` : "";
};
const REVIEW_REQUESTED_FROM_ME = /(?:^|\s)review-requested:@me(?=\s|$)/;
const queryRepos = (query) => [...query.matchAll(/(?:^|\s)repo:(\S+)/g)].map((m) => repoValido(m[1])).filter(Boolean);

// The trigger in words, as the owner reads it on screen and the model reads it in the crons tool.
export function describeTrigger(trigger) {
  if (!objeto(trigger)) return "Gatilho inválido";
  if (trigger.tipo === "github") {
    const query = typeof trigger.consulta === "string" ? trigger.consulta : "";
    const filters = triggerFilters(trigger);
    const repos = [...new Set(queryRepos(query))];
    if (trigger.alvo === "prs" && REVIEW_REQUESTED_FROM_ME.test(query) && repos.length === 1) {
      return `Quando pedirem seu review numa PR de ${repos[0]}${filters}`;
    }
    const target = trigger.alvo === "prs" ? "PR nova" : "issue nova";
    return `Quando aparecer ${target} na busca ${JSON.stringify(oneLine(query, 256))}${filters}`;
  }
  if (trigger.tipo === "composio") {
    const app = oneLine(nomeToolkit(String(trigger.toolkit ?? "").toLowerCase()), 80);
    const account = oneLine(trigger.conta, 120);
    return `Quando chegar item novo em ${app}${account ? ` (conta ${account})` : ""}`;
  }
  return "Gatilho inválido";
}

// Who executes the routine: Revy, one of its agents (by the config/agentes.json name) or Claude Code on an account and repo.
export function describeExecutor(cron, agents = {}) {
  const ex = executorOf(cron);
  if (ex.tipo === "invalido") return "Quem faz: executor inválido";
  if (ex.tipo === "claude-code") {
    return `Quem faz: Claude Code, conta ${oneLine(ex.conta, 80)}, repo ${oneLine(ex.repo, 200)}`;
  }
  const id = cron?.agente;
  if (id === undefined || id === null || id === REVY) return "Quem faz: Revy";
  const found = Array.isArray(agents) ? agents.find((a) => a?.id === id) : agents?.[id];
  const raw = typeof found === "string" ? found : found?.nome;
  return `Quem faz: o agente ${oneLine(raw ?? id, 80)}`;
}

// What the routine delivers: the final text (default) or the pending review the owner tells to send.
export function describeDelivery(cron) {
  return cron?.entrega === "review" ? "Entrega: review pendente para o dono enviar" : "Entrega: o texto final da rotina";
}
