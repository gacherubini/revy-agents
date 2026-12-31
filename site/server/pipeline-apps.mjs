// The "Open the app" of a card, as the dashboard sees it: where each card's one stands and what the owner can do with it. It opens main's version, on the card
// that went in last, or the version of a ready PR, for the owner to try before accepting (`tarefa`). The one who runs the app is
// ops/pipeline/open-app.mjs; the one that shows it to the browser, apps-port.mjs. The routes belong to pipeline.mjs (/api/esteira/app*), with
// the owner, CSRF and origin gate of server.mjs.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lerCliente } from "../../ops/common/client.mjs";
import { raizDoMotor } from "../../ops/common/roots.mjs";
import { erro } from "../../ops/common/util.mjs";
import { pastaDeRepos, pastaDoRepo } from "../../ops/claude-code/repos.mjs";
import { guardarPedido, guardarReceita, pedidoDoRepo, prParaAbrir, receitaDaTarefa, receitaDoRepo } from "../../ops/pipeline/app-recipe.mjs";
import { eventos, lerCard, ultimosNaMain } from "../../ops/pipeline/cards.mjs";
import { ehOBrain } from "../../ops/pipeline/config.mjs";
import { SEM_RECEITA, criarAbridor } from "../../ops/pipeline/open-app.mjs";
import { commitDaPR } from "../../ops/pipeline/verification.mjs";
import { criarPortaDosApps } from "./apps-port.mjs";
import { matarClaudeOrfao } from "./resume-chat.mjs";

export const ROTAS_POST_DO_APP = Object.freeze(["/api/esteira/app/abrir", "/api/esteira/app/entrar", "/api/esteira/app/parar", "/api/esteira/app/pedir"]);
const NOME_DE_HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;
const PROCURAR_DE_NOVO_MS = 5 * 60_000, MAX_SAIDA_NA_NOTA = 3000;
const NAO_ACHEI = "Card não encontrado.";
// The guides live in the repo this installation came from: the address is that of the server installer, in one place only. Without it, the sentence goes without link.
const GUIAS = { pt: "docs/docker.md#abrir-os-apps-que-o-desenvolvedor-faz", en: "docs/en/docker.md#open-the-apps-the-developer-builds" };
let repoDoGuia;
const TEAM_LOGIN_GUIDE = { pt: "docs/login-da-equipe.md", en: "docs/en/team-login.md" };
function guideUrl(guides, idioma) {
  if (repoDoGuia === undefined) try { repoDoGuia = /^REPO=(https:\/\/github\.com\/[\w.-]+\/[\w.-]+?)(?:\.git)?$/m.exec(readFileSync(join(raizDoMotor(), "ops", "install-vps.sh"), "utf8"))?.[1] ?? null; } catch { repoDoGuia = null; }
  return repoDoGuia && `${repoDoGuia}/blob/main/${guides[idioma] ?? guides.pt}`;
}
export const guiaDosApps = (idioma) => guideUrl(GUIAS, idioma);
export const teamLoginGuide = (idioma) => guideUrl(TEAM_LOGIN_GUIDE, idioma);

/**
 * `abridor`: criarAbridor. `porta`: criarPortaDosApps. `escutar()`: opens the apps port, if not already open. `estadoDe(conversation)`: the
 * cycle's, from which the card folder comes. `remoto`: the apps of the cards that run on the person's computer, which open there (developer.mjs, `apps`,
 * with `nome(card)`); the app and its address never pass through here.
 */
export function criarAppsDaEsteira({ raiz, banco, abridor, remoto = null, porta, escutar = async () => true, estadoDe = () => null, idioma = () => "pt", env = process.env, agora = Date.now }) {
  const procurado = new Map(); // repo without recipe -> when I looked at its code
  const semReceitaLa = new Map(); // card -> when its computer said it does not know how to open it
  const naoSabeLa = (card) => Boolean(card.computer) && agora() - (semReceitaLa.get(card.numero) ?? -Infinity) < PROCURAR_DE_NOVO_MS;
  const daqui = { situacao: (card, tarefa) => abridor.situacao(card.repo, card.numero, tarefa), erroDe: (card, tarefa) => abridor.erroDe(card.repo, card.numero, tarefa) };
  const ondeRoda = (card) => (card.computer ? remoto : daqui);

  // The card that went in before the dashboard kept recipes: what the code already on this computer says counts.
  function receitaDe(card) {
    const r = receitaDoRepo(raiz, card.repo);
    if (r) return r;
    const chave = card.repo.toLowerCase();
    if (agora() - (procurado.get(chave) ?? -Infinity) < PROCURAR_DE_NOVO_MS) return null;
    procurado.set(chave, agora());
    try {
      const repos = lerCliente(raiz).repos ?? {}, pastas = [estadoDe(card.conversa)?.worktree, join(pastaDeRepos(env), pastaDoRepo(card.repo, repos))];
      return guardarReceita({ raiz, card, codigo: pastas.find((p) => p && existsSync(p)) ?? null });
    } catch (e) { console.error(`Abrir o app: não descobri como abrir ${card.repo}: ${e?.message ?? e}`); return null; }
  }

  // How the card appears: { numero, estado, ... }, or null when there is nothing to open.
  // `tarefa`: the version of its PR. `computador`: the name of the person's computer, where it opens. `antiga`: the PR has another commit since it opened.
  async function doCard(card, tarefa) {
    const onde = ondeRoda(card);
    if (!card.repo || ehOBrain(card.repo) || !onde) return null;
    const receita = tarefa ? receitaDaTarefa(raiz, card) : receitaDe(card), pedido = pedidoDoRepo(raiz, card.repo), pediu = (tipo) => (pedido?.tipo === tipo && pedido.numero === card.numero ? { pedido: true } : {});
    const app = { numero: card.numero, ...(tarefa && { tarefa: true }), ...(card.computer && { computador: remoto.nome(card) ?? "" }) };
    if (receita?.abre === false || (!receita && (tarefa || card.tela === false))) return null;
    // It opens with what the computer where it ran knows, which may be more or less than this server does: it says so on the first try.
    if (card.computer ? naoSabeLa(card) : !receita) return { ...app, estado: "descobrir", ...pediu("descobrir") };
    const { prCommit, ...s } = onde.situacao(card, tarefa);
    const antiga = s.estado === "aberto" && prCommit && prCommit !== await commitDe(card);
    return { ...app, ...s, ...(antiga && { antiga: true }), ...(s.estado === "erro" && pediu("arrumar")) };
  }
  const commitDe = async (card) => commitDaPR(await eventos(banco, card.numero));
  // Which version this card opens: true, the one of its ready PR; false, main's; null, none.
  const versaoDe = (card, ultimos) => (!card.repo ? null : prParaAbrir(card) ? true : ultimos.get(card.repo.toLowerCase()) === card.numero ? false : null);

  /** The apps the cards of this list open: every ready PR's, and one per repo of main, on the card that went in last. */
  async function dosCards(cards, pessoa) {
    const ultimos = await ultimosNaMain(banco, cards.map((c) => c.repo), { pessoa });
    return (await Promise.all(cards.map((c) => { const tarefa = versaoDe(c, ultimos); return tarefa === null ? null : doCard(c, tarefa); }))).filter(Boolean);
  }
  async function achar(numero, pessoa) {
    const n = Number(numero), card = Number.isSafeInteger(n) && n > 0 ? await lerCard(banco, n) : null;
    const tarefa = card?.pessoa === pessoa && card.repo ? versaoDe(card, await ultimosNaMain(banco, [card.repo], { pessoa })) : null;
    if (tarefa === null) throw erro(404, NAO_ACHEI);
    return { card, tarefa };
  }
  const comEstado = async ({ card, tarefa }) => ({ app: await doCard(card, tarefa) });
  // There is no way to reach the app: the screen says what is missing and links to the documentation section.
  const comFalta = async (qual, falta) => ({ ...(await comEstado(qual)), falta, guia: guiaDosApps(idioma()) });
  async function abrirLa({ card, tarefa }, commit) {
    await abridor.parar(); // one app at a time, wherever it is
    try { await remoto.abrir(card, { tarefa, commit }); semReceitaLa.delete(card.numero); }
    catch (e) { if (e?.code !== SEM_RECEITA) throw e; semReceitaLa.set(card.numero, agora()); }
  }

  return {
    dosCards,
    ler: async (numero, pessoa) => comEstado(await achar(numero, pessoa)),
    /** `pedinte`: the request's { host, local, vale }: where the owner came from and whether their session still counts. */
    async escrever(caminho, d, { dono, pedinte }) {
      const qual = await achar(d.numero, dono), { card, tarefa } = qual, longe = Boolean(card.computer), onde = ondeRoda(card);
      if (!onde) throw erro(404, NAO_ACHEI);
      switch (caminho) {
        case "/api/esteira/app/abrir": {
          const pr = tarefa ? { ...prParaAbrir(card), commit: await commitDe(card) } : null;
          if (longe) await abrirLa(qual, pr?.commit ?? null);
          else {
            await escutar();
            const por = porta.onde(pedinte); // without a way to reach the app, turning it on does not help
            if (por.falta) return comFalta(qual, por.falta);
            await remoto?.fechar();
            await abridor.abrir({ repo: card.repo, numero: card.numero, nome: por.nome, ...(pr && { pr, receita: receitaDaTarefa(raiz, card) }) });
          }
          guardarPedido(raiz, card.repo, null);
          return comEstado(qual);
        }
        case "/api/esteira/app/entrar": {
          if (onde.situacao(card, tarefa).estado !== "aberto") throw erro(409, "O app não está aberto.");
          // That computer opens its own browser: there is no address to give to this one.
          if (longe) { await remoto.entrar(card, tarefa); return comEstado(qual); }
          const por = porta.onde(pedinte);
          return por.falta ? comFalta(qual, por.falta) : { ...(await comEstado(qual)), url: porta.endereco(por, pedinte.vale) };
        }
        case "/api/esteira/app/parar": {
          if (["abrindo", "aberto"].includes(onde.situacao(card, tarefa).estado)) await (longe ? remoto.parar(card) : abridor.parar({ repo: card.repo }));
          return comEstado(qual);
        }
        // The owner will send the message in the chat; here it is marked, so the app output goes along in the turn note (paraANota).
        case "/api/esteira/app/pedir": {
          const agoraEsta = await doCard(card, tarefa), tipo = agoraEsta?.estado === "descobrir" ? "descobrir" : agoraEsta?.arrumar ? "arrumar" : null;
          if (!tipo) throw erro(409, "Não há o que pedir agora.");
          if (longe) await remoto.pedir(card, tipo); // the QA that reads it runs there
          guardarPedido(raiz, card.repo, { tipo, numero: card.numero });
          return comEstado(qual);
        }
        default: return undefined;
      }
    },
    /** What the Developer needs to know about the apps the owner asked to fix: data lines, with the output already masked. */
    paraANota(cards) {
      const linhas = [];
      for (const c of cards) {
        const pedido = c.repo ? pedidoDoRepo(raiz, c.repo) : null;
        if (pedido?.numero !== c.numero) continue;
        if (pedido.tipo === "descobrir") { linhas.push(`O dono pediu que o app da #${c.numero} (${c.repo}) abra pelo botão Abrir o app, e o painel não sabe como subi-lo. Quem ensina é o QA da próxima tarefa neste repo, no app.json dela.`); continue; }
        const tarefa = Boolean(prParaAbrir(c)), e = ondeRoda(c)?.erroDe(c, tarefa), r = tarefa ? receitaDaTarefa(raiz, c) : receitaDoRepo(raiz, c.repo);
        if (e) linhas.push(`O app da #${c.numero} (${c.repo}) não abriu pelo botão Abrir o app. ${JSON.stringify({ motivo: e.motivo, preparo: r?.preparo ?? "", comando: r?.comando ?? "", saida: e.saida.slice(-MAX_SAIDA_NA_NOTA) })}`);
      }
      return linhas;
    },
  };
}

/**
 * The apps port, by the environment. PAINEL_APPS_PORT: the one that listens (dashboard's + 1). PAINEL_APPS_DOMINIO: its own name on the internet.
 * In the container it listens like the dashboard, and what closes it to the network is compose.yml, which publishes it on 127.0.0.1:REVY_PORTA_APPS.
 */
export function enderecoDosApps(env, portaDoPainel) {
  const pedida = String(env.PAINEL_APPS_PORT ?? "").trim(), n = Number(pedida), docker = env.BRAIN_SUPERVISOR === "docker", fora = Number(env.REVY_PORTA_APPS);
  const nome = (v) => { const t = String(v ?? "").trim().toLowerCase(); return NOME_DE_HOST.test(t) ? t : null; };
  return {
    porta: pedida && Number.isInteger(n) && n >= 0 && n < 65536 ? n : portaDoPainel + 1,
    host: docker ? String(env.PAINEL_HOST ?? "").trim() || "0.0.0.0" : "127.0.0.1",
    portaDeFora: docker && Number.isInteger(fora) && fora > 0 && fora < 65536 ? fora : null,
    dominio: nome(env.PAINEL_APPS_DOMINIO), dominioDoPainel: nome(env.PAINEL_DOMINIO),
  };
}

/** Joins the opener, port and routes. `iniciar` runs when the dashboard port already belongs to this process; `encerrar`, when it exits. */
export function ligarApps({ raiz, banco, env = process.env, agora = Date.now, estadoDe, portaDoPainel, remoto = null, abridor: dado = {} }) {
  const idioma = () => { try { return lerCliente(raiz).idioma; } catch { return "pt"; } };
  const cfg = enderecoDosApps(env, 0), aPorta = () => enderecoDosApps(env, portaDoPainel() ?? 8787).porta;
  const abridor = criarAbridor({ raiz, env, agora, portasFora: () => [portaDoPainel(), aPorta(), porta.porta()].filter(Boolean), matarOrfao: matarClaudeOrfao, aoFechar: (id) => porta.esquecer(id), ...dado });
  const porta = criarPortaDosApps({ alvo: abridor.alvo, tocar: abridor.tocar, agora, dominio: cfg.dominio, dominioDoPainel: cfg.dominioDoPainel, portaDeFora: cfg.portaDeFora, idioma });
  const escutar = () => porta.escutar(aPorta(), cfg.host);
  let saindo = null;
  return {
    apps: criarAppsDaEsteira({ raiz, banco, abridor, remoto, porta, escutar, estadoDe, idioma, env, agora }),
    iniciar: () => Promise.all([escutar(), abridor.recuperar()]).catch((e) => console.error(`Abrir o app: ${e?.message ?? e}`)),
    encerrar: () => (saindo ??= Promise.all([abridor.encerrar(), porta.fechar()])),
  };
}
