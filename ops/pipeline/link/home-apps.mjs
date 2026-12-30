// "Open the app" on the person's own computer: the card ran here, so its app opens here too, in this computer's browser. The dashboard only asks (`look.app.*`,
// router.mjs) and shows how it is going, which goes up with what is alive. The app and the address that opens it never pass through the server.
import { execFile } from "node:child_process";
import { lerCliente } from "../../common/client.mjs";
import { erro } from "../../common/util.mjs";
import { criarPortaDosApps } from "../../../site/server/apps-port.mjs";
import { matarClaudeOrfao } from "../../../site/server/resume-chat.mjs";
import { guardarPedido, prParaAbrir, receitaDaTarefa } from "../app-recipe.mjs";
import { lerCard } from "../cards.mjs";
import { criarAbridor } from "../open-app.mjs";

// Always the same when it is free: what an app keeps in the browser belongs to the address.
const PORT = 8790, MAX_OUTPUT = 3000;
// As if the dashboard were on "localhost": the app goes to 127.0.0.1, away from the cookies of another program there (apps-port.mjs).
const HERE = { host: "localhost", local: true };
const NO_PORT = "Não consegui abrir uma porta para o app no seu computador. Reinicie o aplicativo do Revy e tente de novo.";
const NO_BROWSER = "O app ligou, mas não consegui abrir o navegador do seu computador.", NOT_OPEN = "O app não está aberto.", NOT_READY = "A PR desta tarefa não está mais pronta.";

// Only an address made here arrives: never one that came from the server or from the app.
export function openBrowser(url, platform = process.platform, run = execFile) {
  const [bin, args] = platform === "darwin" ? ["/usr/bin/open", [url]] : platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  return new Promise((ok) => run(bin, args, { timeout: 10_000, windowsHide: true }, (e) => ok(!e)));
}

/** `banco`: the cards, through the link. `show(url)`: opens this computer's browser, and says whether it did. `opener`: for criarAbridor, in tests. */
export function homeApps({ raiz, banco, env = process.env, port = PORT, show = openBrowser, opener = {} }) {
  let last = null; // the version asked for last: { repo, numero, tarefa }
  const abridor = criarAbridor({ raiz, env, portasFora: () => [door.porta()].filter(Boolean), matarOrfao: matarClaudeOrfao, aoFechar: (id) => door.esquecer(id), ...opener });
  const door = criarPortaDosApps({ alvo: abridor.alvo, tocar: abridor.tocar, idioma: () => { try { return lerCliente(raiz).idioma; } catch { return "pt"; } } });

  /** What the dashboard shows: { numero, tarefa, estado, ... }, or null with nothing opening, open or failed. `saida`: the output of what failed, masked. */
  function state() {
    if (!last) return null;
    const { repo, numero, tarefa } = last, s = abridor.situacao(repo, numero, tarefa);
    if (s.estado === "pronto") return null;
    return { numero, tarefa, ...s, ...(s.estado === "erro" && { saida: String(abridor.erroDe(repo, numero, tarefa)?.saida ?? "").slice(-MAX_OUTPUT) }) };
  }
  const actions = {
    async open(numero, { tarefa = false, commit = null } = {}) {
      const card = await lerCard(banco, numero), pr = tarefa === true ? prParaAbrir(card) : null;
      if (!card?.repo || (tarefa && !pr)) throw erro(409, NOT_READY);
      const where = (await door.escutar(port)) || (await door.escutar(0)) ? door.onde(HERE) : null;
      if (!where || where.falta) throw erro(409, NO_PORT);
      await abridor.abrir({ repo: card.repo, numero: card.numero, nome: where.nome, ...(pr && { pr: { ...pr, commit }, receita: receitaDaTarefa(raiz, card) }) });
      guardarPedido(raiz, card.repo, null);
      last = { repo: card.repo, numero: card.numero, tarefa: Boolean(pr) };
    },
    async enter(numero, { tarefa = false } = {}) {
      if (last?.numero !== numero || last.tarefa !== tarefa || abridor.situacao(last.repo, numero, tarefa).estado !== "aberto") throw erro(409, NOT_OPEN);
      if (!(await show(door.endereco(door.onde(HERE))))) throw erro(409, NO_BROWSER);
    },
    stop: async () => { await abridor.parar(); },
    // The owner wants it fixed, or found out how to open: the QA of the repo's next task reads it here.
    async ask(numero, { tipo } = {}) {
      const card = await lerCard(banco, numero);
      if (card?.repo && ["arrumar", "descobrir"].includes(tipo)) guardarPedido(raiz, card.repo, { tipo, numero: card.numero });
    },
  };
  return {
    state,
    async act(name, args) {
      if (!Object.hasOwn(actions, name)) throw erro(400, "not on the list");
      await actions[name](...args);
      return state();
    },
    // What this program left open when it fell.
    start: () => abridor.recuperar(),
    close: () => Promise.all([abridor.encerrar(), door.fechar()]),
  };
}
