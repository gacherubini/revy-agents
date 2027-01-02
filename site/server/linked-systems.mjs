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

  // What the system says of itself to who is signed in. Only with a login that is still good: renewing it here while an agent does the same
  // could leave both with a login the system no longer takes.
  async function serverInfoOf({ url, doCatalogo, bearer, access, expira }) {
    if (access && expira && expira - now() < 60_000) return undefined;
    const token = bearer ?? access, rpc = clienteMcp({ url, buscar: buscaDoApp({ url, doCatalogo, buscar: fetch }), cabecalho: async () => (token ? { authorization: `Bearer ${token}` } : {}) });
    return (await rpc('initialize', INITIALIZE))?.serverInfo;
  }

  async function lookUp(id, connection) {
    const { url } = connection;
    const [serverInfo, loginPage] = await Promise.all([
      serverInfoOf(connection).catch(() => undefined),
      connection.loginPage ?? descobrir({ url, buscar: fetch }).then((d) => d.loginPage, () => undefined),
    ]);
    const found = await findIdentity({ raiz: root, id, url, loginPage, serverInfo, siteName: keptName(root, id, url), buscar: fetch, prazoMs: 10_000, isWanted: () => isConnected(id, url) });
    if (!found.nome) return;
    await naFila(root, () => isConnected(id, url) && saveName({ raiz: root, id, nome: found.nome }));
    const tried = lerJson(systemLookupsFile(root), {});
    if (tried[id]?.url === url) gravarAtomico(systemLookupsFile(root), JSON.stringify({ ...tried, [id]: { ...tried[id], named: true } }));
  }

  return {
    /**
     * Looks for the name and the logo that are missing, each system once a day at most, and returns without waiting. An app from the catalog keeps its own.
     * estado/system-lookups.json: { [id]: { url, at, named } }, `named` when the system said its name, even if it is the one of the address.
     */
    identify() {
      const all = lerIntegracoes(root), before = lerJson(systemLookupsFile(root), {}), tried = {}, missing = [];
      for (const [id, { login, url }] of Object.entries(all)) {
        if (login !== 'oauth' || !temConexao(root, id)) continue;
        const last = before[id]?.url === url ? before[id] : null, connection = lerConexao(root, id);
        if (last) tried[id] = last;
        // A logo that did not come from here came with the connection, and the name was looked for together with it.
        const complete = marcaDaFonte(root, id) && (keptName(root, id, url) || !last || last.named);
        if (connection.doCatalogo || connection.url !== url || complete || (last && now() - last.at < EVERY_MS)) continue;
        tried[id] = { ...last, url, at: now() };
        missing.push([id, connection]);
      }
      if (!missing.length) return;
      gravarAtomico(systemLookupsFile(root), JSON.stringify(tried));
      for (const [id, connection] of missing) lookUp(id, connection).catch((e) => console.error(`Painel: o nome e a logo de ${id} não foram procurados: ${e.message}`));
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
