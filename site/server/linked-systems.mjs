// The systems already connected: the owner changes the name of one, and those connected before Revy asked who they are get their name and logo.
import { gravarAtomico, lerJson } from '../../ops/common/util.mjs';
import { relativo, systemLookupsFile } from '../../ops/common/paths.mjs';
import { lerIntegracoes } from '../../ops/connections/integrations.mjs';
import { INITIALIZE, clienteMcp } from '../../ops/connections/mcp-connection.mjs';
import { buscaDoApp, descobrir, lerConexao, temConexao } from '../../ops/connections/mcp-login.mjs';
import { marcaDaFonte } from '../../ops/connections/source-search.mjs';
import { findIdentity } from '../../ops/connections/system-identity.mjs';
import { cleanName, keptName, saveName } from '../../ops/connections/system-name.mjs';
import { naFila } from './agents.mjs';
import { erro } from './skills.mjs';

const EVERY_MS = 86_400_000;

export function createLinkedSystems({ root, fetch, now }) {
  const isConnected = (id, url) => { const all = lerIntegracoes(root); return Object.hasOwn(all, id) && all[id].login === 'oauth' && all[id].url === url && temConexao(root, id); };

  // Only with a login that is still good can the system be asked: renewing it here while an agent does the same could leave both with a
  // login the system no longer takes.
  const canAsk = ({ access, expira }) => !(access && expira && expira - now() < 60_000);

  // What the system says of itself to who is signed in.
  async function serverInfoOf({ url, doCatalogo, bearer, access }) {
    const token = bearer ?? access, rpc = clienteMcp({ url, buscar: buscaDoApp({ url, doCatalogo, buscar: fetch }), cabecalho: async () => (token ? { authorization: `Bearer ${token}` } : {}) });
    return (await rpc('initialize', INITIALIZE))?.serverInfo ?? {};
  }

  async function lookUp(id, connection, asks) {
    const { url } = connection;
    // No `serverInfo`: the system did not answer, or could not be asked.
    const [serverInfo, loginPage] = await Promise.all([
      asks ? serverInfoOf(connection).catch(() => undefined) : undefined,
      connection.loginPage ?? descobrir({ url, buscar: fetch }).then((d) => d.loginPage, () => undefined),
    ]);
    const found = await findIdentity({ raiz: root, id, url, loginPage, serverInfo, siteName: keptName(root, id, url), buscar: fetch, prazoMs: 10_000, isWanted: () => isConnected(id, url) });
    if (!found.nome) return;
    await naFila(root, () => {
      if (!isConnected(id, url)) return;
      const tried = lerJson(systemLookupsFile(root), {}), last = tried[id], before = keptName(root, id, url);
      const name = saveName({ raiz: root, id, nome: found.nome, replaces: last?.provisional });
      if (last?.url !== url) return;
      // Saved without hearing the system, the name is not settled: the system's own may still take its place.
      const provisional = serverInfo ? undefined : name !== before ? name : last.provisional;
      gravarAtomico(systemLookupsFile(root), JSON.stringify({ ...tried, [id]: { ...last, named: true, provisional } }));
    });
  }

  return {
    /**
     * Looks for the name and the logo that are missing, each system once a day at most, and returns without waiting. An app from the catalog keeps its own.
     * A system that could not be asked because the login had expired is asked as soon as the login is good again.
     * estado/system-lookups.json: { [id]: { url, at, asked, named, provisional } }. `asked`: false when the login had expired. `named`: the system
     * or its site said a name, even if it is the one of the address. `provisional`: that name, saved without hearing the system.
     */
    identify() {
      const all = lerIntegracoes(root), before = lerJson(systemLookupsFile(root), {}), tried = {}, missing = [];
      for (const [id, { login, url }] of Object.entries(all)) {
        if (login !== 'oauth' || !temConexao(root, id)) continue;
        const last = before[id]?.url === url ? before[id] : null, connection = lerConexao(root, id);
        if (last) tried[id] = last;
        if (connection.doCatalogo || connection.url !== url) continue;
        const asks = canAsk(connection), owed = last?.asked === false && asks;
        // With both, only a system that was asked and did not answer is tried again.
        const complete = marcaDaFonte(root, id) && (keptName(root, id, url) || last?.named) && !(last?.provisional && last.asked);
        if (!owed && (complete || (last && now() - last.at < EVERY_MS))) continue;
        tried[id] = { ...last, url, at: now(), asked: asks };
        missing.push([id, connection, asks]);
      }
      if (!missing.length) return;
      gravarAtomico(systemLookupsFile(root), JSON.stringify(tried));
      for (const [id, connection, asks] of missing) lookUp(id, connection, asks).catch((e) => console.error(`Painel: o nome e a logo de ${id} não foram procurados: ${e.message}`));
    },

    /** The name the owner writes. `changed`: the files to save in git. */
    async rename({ id, nome: typed }) {
      if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{1,30}$/.test(id)) throw erro(400, 'Pedido inválido.');
      if (!cleanName(typed)) throw erro(400, 'Escreva um nome para o sistema.');
      const nome = await naFila(root, () => saveName({ raiz: root, id, nome: typed, byOwner: true }));
      if (!nome) throw erro(404, 'Este sistema não está mais ligado.');
      return { id, nome, changed: [relativo.integracoes] };
    },
  };
}
