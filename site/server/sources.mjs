// Add source through the dashboard: searches the app, takes to the app's own login and then releases the tools (the writing ones come out as acao_ and ask for the "yes").
import { rmSync } from 'node:fs';
import { erro } from './skills.mjs';
import { gravarAtomico } from '../../ops/common/util.mjs';
import { lerIntegracoes, validarIntegracoes } from '../../ops/connections/integrations.mjs';
import { chamarComposio, removerToolkit, removerConta, nomeToolkit, baixarMarcas, registrarApp } from '../../ops/connections/composio.mjs';
import { appDoCatalogo, semLoginPronto } from '../../ops/connections/composio-apps.mjs';
import { buscarNoRegistro, buscarNaComposio, conectarNaComposio, baixarMarcaFonte, deleteBrand, marcaDaFonte } from '../../ops/connections/source-search.mjs';
import { returnAddresses, deleteRegistrations, iniciarLogin, trocarCodigo, revogar, lerConexao, gravarConexao, temConexao, hasLogin, arquivoConexao } from '../../ops/connections/mcp-login.mjs';
import { clienteMcp, cabecalhoDaConexao, definitionsOf, listarTools, nomeExposto } from '../../ops/connections/mcp-connection.mjs';
import { findIdentity } from '../../ops/connections/system-identity.mjs';
import { addressName, cleanName, freeName, isAddressName } from '../../ops/connections/system-name.mjs';
import { gravarTokenNavegador, apagarTokenNavegador, limparTokenNavegador, TOKEN_NAVEGADOR } from '../../ops/connections/browser-mcp.mjs';
import { arquivoIntegracoes, NOMES_DO_PAINEL } from "../../ops/common/paths.mjs";
import { moduloLigado } from '../../ops/common/client.mjs';
import { EMPRESA, registrarPendente, desfazerPendente, apelidoLivre } from '../../ops/connections/composio-owners.mjs';

const ID = /^[a-z][a-z0-9_]{1,30}$/;
export const resumirTools = tools => {
  const nomes = tools.map(t => String(t.title ?? t.annotations?.title ?? t.name).replaceAll('_', ' ').toLowerCase());
  return nomes.length ? `O agente vai poder: ${nomes.slice(0, 4).join(', ')}${nomes.length > 4 ? ` e mais ${nomes.length - 4}` : ''}.` : '';
};

// Tool title for the screen: the app title when it exists, otherwise the name with - and _ turning into space.
export const humanizarTool = t => { const x = String(t.title ?? t.annotations?.title ?? t.name ?? '').trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' '); return x.charAt(0).toUpperCase() + x.slice(1); };

export function criarFontes({ raiz, env = process.env, buscar, buscarMarcas, agora = Date.now, pausa }) {
  const achados = new Map(), pendentes = new Map();
  const composio = () => chamarComposio({ raiz, env, buscar });
  const id = v => { if (typeof v !== 'string' || !ID.test(v) || NOMES_DO_PAINEL.has(v)) throw erro(400, 'Fonte inválida.'); return v; };
  // { tools, serverInfo }: what the app offers, and what it says about itself.
  async function readApp(nome) {
    let serverInfo;
    try {
      const rpc = clienteMcp({ url: lerConexao(raiz, nome).url, ...cabecalhoDaConexao({ raiz, nome, buscar, agora }), onInitialize: r => { serverInfo = r?.serverInfo; } });
      return { tools: await listarTools(rpc), serverInfo };
    } catch (e) { throw erro(502, e.message || 'Não foi possível ler as ferramentas do app.'); }
  }
  const lerTools = async nome => (await readApp(nome)).tools;

  // The name this system already has on the list, when it is not the one taken from the address: signing in again does not change it.
  const keptName = (ident, url) => { const i = lerIntegracoes(raiz)[ident]; return i?.login === 'oauth' && i.url === url && i.nome && (i.namedByOwner || !isAddressName(ident, i.nome)) ? i.nome : null; };

  async function procurar({ nome }) {
    if (typeof nome !== 'string' || nome.trim().length < 2 || nome.length > 40) throw erro(400, 'Digite o nome do app.');
    // Composio first: if it finds the app, the registry is not even queried. Only falls to direct login when it does not find it or is not connected.
    let c = null;
    try { const chamar = composio(); if (chamar) c = await buscarNaComposio({ nome, chamar }); } catch {}
    if (c) {
      achados.set(c.id, { tipo: 'composio', ...c });
      await baixarMarcas({ raiz, slugs: [c.id], buscar: buscarMarcas }).catch(() => {});
      return { achado: true, tipo: 'composio', id: c.id, nome: c.nome, selo: 'via Composio', ...(semLoginPronto(raiz, c.id) && { semLogin: true }), marca: marcaDaFonte(raiz, c.id) ?? `/marcas/composio/${c.id}.svg` };
    }
    const oficial = await buscarNoRegistro({ nome: nome.trim(), raiz, agora, buscar, pausa });
    if (oficial) {
      achados.set(oficial.id, { tipo: 'mcp', ...oficial, doCatalogo: true });
      return { achado: true, tipo: 'mcp', id: oficial.id, nome: oficial.nome, selo: 'oficial', marca: await baixarMarcaFonte({ raiz, id: oficial.id, icone: oficial.icone, dominio: oficial.dominio, buscar: buscarMarcas ?? buscar }) ?? null };
    }
    return { achado: false, mensagem: 'Ainda não dá para conectar este app pelo painel.' };
  }

  // Only the "nickname already used" error (400 from apelidoLivre) counts as taken; any other (unreadable registry) goes up.
  const apelidoDisponivel = (toolkit, apelido) => { try { apelidoLivre(raiz, toolkit, apelido); return true; } catch (e) { if (e?.status === 400) return false; throw e; } };

  // The id of a system connected by its address comes from the address, and two systems of the same company would give the same one.
  function freeId(ident, url) {
    const all = lerIntegracoes(raiz), taken = i => Object.hasOwn(all, i) && all[i].url !== url;
    if (!taken(ident)) return ident;
    for (let n = 2; ; n++) { const next = `${ident.slice(0, 27)}_${n}`; if (!taken(next)) return next; }
  }

  // `url`: a system by its address. The answer's `nome` is null while nobody knows it: the one taken from the address is only saved, as the last resort.
  // `equipe`: the owner chose "the team uses it". It waits with the login and then with the connection, until the tools are released.
  async function entrar({ id: ident, url, catalogo, equipe }, redirect, idioma) {
    if (equipe !== undefined && typeof equipe !== 'boolean') throw erro(400, 'Pedido inválido.');
    let a;
    if (typeof url === 'string') {
      if (!/^https:\/\/[^\s]+$/.test(url) || typeof ident !== 'string' || !ID.test(ident) || NOMES_DO_PAINEL.has(ident)) throw erro(400, 'Endereço inválido.');
      a = { tipo: 'mcp', id: freeId(ident, url), byAddress: true, url, equipe: equipe === true, pagina: '/conexoes' };
      achados.set(a.id, a);
    } else if (catalogo === true) {
      // "Connect" of the screen catalog: the app comes from the Composio list the screen showed, without the search by name.
      const app = appDoCatalogo(raiz, ident, idioma);
      if (!app) throw erro(404, 'Este app saiu do catálogo. Busque pelo nome.');
      a = { tipo: 'composio', id: app.id, nome: app.nome };
      achados.set(app.id, a);
    } else a = achados.get(id(ident));
    if (!a) throw erro(404, 'Busque o app de novo.');
    if (a.tipo === 'composio') {
      const chamar = composio();
      if (!chamar) throw erro(400, 'A Composio não está configurada.');
      // An app outside the known list (found in the catalog or search): goes into it, otherwise the linked account does not appear.
      registrarApp(raiz, a.id, a.nome);
      const pedido = { toolkit: a.id, chamar, semLogin: semLoginPronto(raiz, a.id) };
      if (!moduloLigado('pessoas', raiz)) return { url: await conectarNaComposio(pedido) };
      // First connection through "Connect an app": company account, with the app name as nickname (the dashboard has "Add another account" for personal ones).
      let apelido = nomeToolkit(a.id);
      for (let n = 2; !apelidoDisponivel(a.id, apelido); n++) {
        if (n > 50) throw erro(400, 'Já há contas demais neste app. Remova alguma antes de conectar outra.');
        apelido = `${nomeToolkit(a.id)} ${n}`;
      }
      registrarPendente(raiz, { toolkit: a.id, apelido, dona: EMPRESA });
      try { return { url: await conectarNaComposio({ ...pedido, apelido }) }; } catch (e) { desfazerPendente(raiz, { toolkit: a.id, apelido }); throw e; }
    }
    try {
      // The team signs in with the same registration: the addresses on the domain go in it from the start.
      const dominio = String(env.PAINEL_DOMINIO ?? '').trim().toLowerCase();
      const l = await iniciarLogin({ raiz, nome: a.id, url: a.url, doCatalogo: a.doCatalogo, redirect, redirects: returnAddresses(dominio), buscar });
      let nome = a.nome;
      if (a.byAddress) {
        // A logo left by another system that had this id, or by a login that did not end.
        if (!Object.hasOwn(lerIntegracoes(raiz), a.id)) deleteBrand(raiz, a.id);
        const kept = keptName(a.id, a.url), found = await findIdentity({ raiz, id: a.id, url: a.url, loginPage: l.loginPage, siteName: kept, buscar });
        nome = kept ?? (found.nome && freeName(raiz, a.id, found.nome));
        Object.assign(a, { nome: nome ?? freeName(raiz, a.id, addressName(a.id)), site: { siteName: found.nome ?? undefined, loginPage: l.loginPage } });
      }
      const shown = { id: a.id, nome, marca: marcaDaFonte(raiz, a.id) ?? null };
      if (l.oauth) { for (const [s, p] of pendentes) if (p.expira < agora()) pendentes.delete(s); pendentes.set(l.pendente.state, { ...l.pendente, id: a.id, nome: a.nome, site: a.site, equipe: a.equipe, pagina: a.pagina, expira: agora() + 600_000 }); return { url: l.url, ...shown }; }
      if (l.aberto) { gravarConexao(raiz, a.id, { url: a.url, doCatalogo: a.doCatalogo, nome: a.nome, ...a.site }); return { conectado: true, ...shown }; }
      return { pedeToken: true, ...shown };
    } catch (e) { throw e.status ? e : erro(400, e.message); }
  }

  async function guardarToken({ id: ident, token }) {
    const a = achados.get(id(ident));
    if (a?.tipo !== 'mcp' || typeof token !== 'string' || !/^[^\s]{8,4096}$/.test(token)) throw erro(400, 'Token inválido.');
    gravarConexao(raiz, a.id, { url: a.url, doCatalogo: a.doCatalogo, nome: a.nome, ...a.site, equipe: a.equipe, bearer: token });
    return { id: a.id };
  }

  // Browser (Playwright in extension mode): fixed source, only the token the Chrome extension shows.
  // Stays per owner profile, and only counts after the gateway starts again (the config is generated on start).
  async function guardarNavegador({ token }, pessoa) {
    const t = limparTokenNavegador(token);
    if (!TOKEN_NAVEGADOR.test(t)) throw erro(400, 'Token inválido. Copie o token que a extensão mostra no Chrome.');
    gravarTokenNavegador(raiz, pessoa, t);
    return { id: 'navegador', reiniciar: true };
  }

  // Which login this return belongs to, and the page it goes back to. Read before `retorno`, which spends it.
  const loginDe = state => { const p = pendentes.get(state); return { id: p?.id ?? '1', pagina: p?.pagina ?? '/mapa' }; };

  async function retorno({ code, state }) {
    const p = pendentes.get(state);
    pendentes.delete(state);
    if (!p || p.expira < agora() || typeof code !== 'string' || !code) throw erro(400, 'Login expirado. Comece de novo pelo painel.');
    try { gravarConexao(raiz, p.id, { nome: p.nome, ...p.site, equipe: p.equipe, ...await trocarCodigo({ raiz, nome: p.id, pendente: p, code, buscar, agora }) }); } catch (e) { throw erro(502, e.message); }
    return p.id;
  }

  // After the login the system can say who it is: completes the name and the logo found before it. An app from the catalog keeps its own.
  async function identify(ident, serverInfo) {
    const { url, doCatalogo, loginPage, siteName } = lerConexao(raiz, ident);
    if (doCatalogo) return;
    const kept = keptName(ident, url), found = await findIdentity({ raiz, id: ident, url, loginPage, siteName: kept ?? siteName, serverInfo, buscar, prazoMs: 5000 });
    // Cancelled while it was being looked for.
    if (!temConexao(raiz, ident)) { deleteBrand(raiz, ident); throw erro(404, 'Entre no app primeiro.'); }
    const nome = kept ?? freeName(raiz, ident, found.nome ?? addressName(ident)), saved = lerConexao(raiz, ident);
    if (saved.nome !== nome) gravarConexao(raiz, ident, { ...saved, nome });
  }

  // `muda`: the tool changes something, and each use asks for the "yes". `equipe`: the owner's choice so far. `jaEquipe`: marked already; taking the
  // mark off is done in the list, which says who loses the access. `jaLigado`: it was in use before this login.
  async function ferramentas({ id: ident }) {
    const nome = id(ident);
    if (!temConexao(raiz, nome)) throw erro(404, 'Entre no app primeiro.');
    const { tools, serverInfo } = await readApp(nome);
    await identify(nome, serverInfo);
    const atual = lerIntegracoes(raiz)[nome], ligadas = new Set(atual?.tools ?? []), podeEquipe = hasLogin(raiz, nome), jaEquipe = atual?.equipe === true;
    return { id: nome, nome: String(lerConexao(raiz, nome).nome ?? nome), marca: marcaDaFonte(raiz, nome) ?? null, resumo: resumirTools(tools), podeEquipe, jaEquipe, jaLigado: Boolean(atual), equipe: podeEquipe && (jaEquipe || lerConexao(raiz, nome).equipe === true), ferramentas: tools.map(t => ({ nome: nomeExposto(t), titulo: humanizarTool(t), muda: nomeExposto(t) !== t.name, ligada: atual ? ligadas.has(nomeExposto(t)) : true })) };
  }

  // Releases every tool to the owner. `nome`: sent only when the owner changed it; from then on nothing automatic touches it.
  // `equipe: true` in the answer: the owner chose that the team uses it, here or with the address, and team-connections.mjs puts the mark.
  async function confirmar({ id: ident, equipe, nome: typed }) {
    if (equipe !== undefined && typeof equipe !== 'boolean') throw erro(400, 'Pedido inválido.');
    const chosen = cleanName(typed);
    if (typed !== undefined && !chosen) throw erro(400, 'Escreva um nome para o sistema.');
    const nome = id(ident), podeEquipe = hasLogin(raiz, nome);
    if (equipe && !podeEquipe) throw erro(400, 'Este sistema não pede login, então a equipe não pode usar.');
    const tools = await lerTools(nome);
    if (!tools.length) throw erro(400, 'Este app não tem ferramentas para liberar.');
    const atual = lerIntegracoes(raiz);
    if (atual[nome] && atual[nome].login !== 'oauth') throw erro(409, 'Já existe uma integração com esse nome.');
    const { url, nome: found, doCatalogo } = lerConexao(raiz, nome), kept = keptName(nome, url), automatic = cleanName(found) || nome;
    const shownName = chosen || kept || (doCatalogo ? automatic : freeName(raiz, nome, automatic));
    const novo = { ...atual, [nome]: { ativa: true, login: 'oauth', nome: shownName, ...((chosen || (kept && atual[nome].namedByOwner)) && { namedByOwner: true }), url, tools: tools.map(nomeExposto).sort(), ...(atual[nome]?.equipe && { equipe: true, definitions: definitionsOf(tools) }) } };
    try { validarIntegracoes(novo); } catch { throw erro(400, 'Não foi possível liberar essas ferramentas.'); }
    const arq = arquivoIntegracoes(raiz);
    gravarAtomico(arq, JSON.stringify(novo, null, 2) + '\n');
    return { id: nome, liberadas: novo[nome].tools.length, ...((equipe ?? (podeEquipe && lerConexao(raiz, nome).equipe === true)) && { equipe: true }) };
  }

  // Cancel: throws away only the pending token and the logo; a source already released in integracoes.json is not discarded here.
  async function descartar({ id: ident }) {
    const nome = id(ident);
    if (lerIntegracoes(raiz)[nome]) throw erro(409, 'Esta fonte já está conectada.');
    rmSync(arquivoConexao(raiz, nome), { force: true });
    deleteBrand(raiz, nome);
    return { id: nome };
  }

  // Remove: takes only this source (oauth login) out of integracoes.json, deletes token and mark; revoking the token is only an attempt.
  // type 'composio': disconnects the app on Composio (id must be in `lista`, the shown accounts); 'integracao': takes out of integracoes.json an entry that is not oauth.
  // 'navegador': deletes the owner profile token (`pessoa`); the source stays on the list, without token.
  async function remover({ id: ident, tipo = 'oauth', conta }, lista = [], pessoa) {
    if (tipo === 'navegador') {
      if (ident !== 'navegador') throw erro(400, 'Fonte inválida.');
      if (!apagarTokenNavegador(raiz, pessoa)) throw erro(404, 'O navegador não tem token salvo.');
      return { id: 'navegador', tipo, reiniciar: true };
    }
    const nome = id(ident), atual = lerIntegracoes(raiz);
    if (tipo === 'composio') {
      // With `conta` (per-account list, people module on): a single account, by id; the others of the same app stay.
      // `lista` already comes filtered for the requester. Without `conta`: the whole app, as before.
      // Off, `conta` is ignored: always the whole app.
      const porConta = conta !== undefined && moduloLigado('pessoas', raiz);
      if (!lista.some(c => c.toolkit === nome && (!porConta || c.id === conta))) throw erro(404, 'Esta conta não está ligada na Composio.');
      const chamar = composio();
      if (!chamar) throw erro(400, 'A Composio não está configurada.');
      if (porConta) {
        try { await removerConta(chamar, nome, conta); } catch (e) { throw erro(502, e.message || 'A Composio não removeu a conta.'); }
        return { id: nome, tipo, conta };
      }
      try { await removerToolkit(chamar, nome); } catch (e) { throw erro(502, e.message || 'A Composio não removeu a conta.'); }
      return { id: nome, tipo };
    }
    if (tipo === 'integracao') {
      if (!atual[nome] || atual[nome].login === 'oauth') throw erro(400, 'Esta fonte não pode ser removida.');
      const { [nome]: _, ...resto } = atual, arq = arquivoIntegracoes(raiz);
      gravarAtomico(arq, JSON.stringify(resto, null, 2) + '\n');
      return { id: nome, tipo };
    }
    if (tipo !== 'oauth') throw erro(400, 'Tipo inválido.');
    if (atual[nome]?.login !== 'oauth') throw erro(400, 'Esta fonte não foi conectada pelo painel.');
    let revogado = false;
    try { revogado = await revogar({ conexao: lerConexao(raiz, nome), buscar }); } catch {}
    const { [nome]: _, ...resto } = atual;
    const arq = arquivoIntegracoes(raiz);
    gravarAtomico(arq, JSON.stringify(resto, null, 2) + '\n');
    rmSync(arquivoConexao(raiz, nome), { force: true });
    deleteRegistrations(raiz, nome);
    deleteBrand(raiz, nome);
    return { id: nome, revogado };
  }

  // The app's whole list, read with the owner's own login.
  const tools = async ident => lerTools(id(ident));
  return { remover, descartar, procurar, entrar, guardarToken, guardarNavegador, loginDe, retorno, ferramentas, confirmar, tools };
}
