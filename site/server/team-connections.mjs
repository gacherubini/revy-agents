// "The team uses it": puts and takes off the mark of a connection made by its address. Each person then signs in with their own account
// (ops/connections/team-login.mjs); the owner goes on with theirs, marked or not.
// Every change starts from nobody in: an access from before a mark, or an old grant on a sheet, never comes back by itself.
import { gravarAtomico } from '../../ops/common/util.mjs';
import { arquivoIntegracoes, relativo } from '../../ops/common/paths.mjs';
import { lerIntegracoes, validarIntegracoes } from '../../ops/connections/integrations.mjs';
import { definitionsOf, nomeExposto } from '../../ops/connections/mcp-connection.mjs';
import { hasLogin, onlyToken } from '../../ops/connections/mcp-login.mjs';
import { gravarPessoas, lerPessoas } from '../../ops/people/person.mjs';
import { naFila } from './agents.mjs';
import { nomeDe } from './profile.mjs';
import { erro } from './skills.mjs';

const CHANGED = [relativo.integracoes, relativo.pessoas];
const isGrantOf = (connection) => ({ tool }) => tool.toLowerCase().startsWith(`${connection}__`);
/** The grants that still count: those on a connection the team uses would lend the owner's access. `team`: teamConnections. */
export const withoutTeamGrants = (grants, team) => grants.filter((g) => !team.some((c) => isGrantOf(c)(g)));

/** `sources`: criarFontes, which reads the app and releases its tools with the owner's login. `regenerate()`: asks the gateway for the new config; it throws when refused. */
export function createTeamConnections({ root, login, sources, regenerate }) {
  const save = (all) => gravarAtomico(arquivoIntegracoes(root), JSON.stringify(all, null, 2) + '\n');
  const change = (id, fn) => { const all = lerIntegracoes(root); if (Object.hasOwn(all, id)) save({ ...all, [id]: fn(all[id]) }); };
  const unmarked = ({ equipe: _e, definitions: _d, ...rest }) => rest;
  // Puts this connection back as it was before the release: `before` is undefined when it was not there.
  const restore = (id, before) => naFila(root, async () => {
    const { [id]: _now, ...rest } = lerIntegracoes(root);
    save(before ? { ...rest, [id]: before } : rest);
    await regenerate().catch(() => {});
  });

  // Takes this connection out of every sheet: { person: [grant] }, to give back if the gateway refuses.
  function dropGrants(id) {
    const people = lerPessoas(root), gone = {};
    for (const [person, sheet] of Object.entries(people)) {
      const mine = (sheet.liberado ?? []).filter(isGrantOf(id));
      if (!mine.length) continue;
      gone[person] = mine;
      sheet.liberado = withoutTeamGrants(sheet.liberado, [id]);
      if (!sheet.liberado.length) delete sheet.liberado;
    }
    if (Object.keys(gone).length) gravarPessoas(root, people);
    return gone;
  }
  function giveBack(gone) {
    if (!Object.keys(gone).length) return;
    const people = lerPessoas(root);
    for (const [person, grants] of Object.entries(gone)) if (people[person]) people[person].liberado = [...(people[person].liberado ?? []), ...grants];
    gravarPessoas(root, people);
  }

  // Everybody out. The names are of who the system did not confirm.
  async function cut(id) {
    const { removed, unconfirmed } = await login.disconnect({ connection: id });
    return { removed, unconfirmed: unconfirmed.map(({ person }) => nomeDe(root, person)) };
  }

  async function mark(id) {
    if (!hasLogin(root, id)) throw erro(400, 'Este sistema não pede login, então a equipe não pode usar.');
    if (lerIntegracoes(root)[id]?.equipe === true) return {};
    const all = await sources.tools(id);
    return naFila(root, async () => {
      const before = lerIntegracoes(root)[id];
      if (!before) throw erro(404, 'Este sistema não está mais ligado.');
      const released = new Set(before.tools), marked = { ...before, equipe: true, definitions: definitionsOf(all.filter((t) => released.has(nomeExposto(t)))) };
      try { validarIntegracoes({ [id]: marked }); } catch { throw erro(400, 'Não foi possível liberar essas ferramentas.'); }
      await cut(id);
      const grants = dropGrants(id);
      change(id, () => marked);
      try { await regenerate(); } catch {
        change(id, unmarked); giveBack(grants);
        // The config was already swapped for the refused one: generates it again, as it was.
        await regenerate().catch(() => {});
        throw erro(500, 'O gateway recusou a mudança; nada foi salvo.');
      }
      return { changed: CHANGED };
    });
  }

  // The mark goes first: from there on no call and no confirmation passes, whatever happens to the rest.
  const unmark = (id) => naFila(root, async () => {
    change(id, unmarked);
    dropGrants(id);
    const result = await cut(id);
    // The old config only has servers that now refuse; the timer generates the new one if this fails.
    await regenerate().catch((e) => console.error(`Painel: config sem a conexão da equipe não saiu agora: ${e.message}`));
    return { ...result, changed: CHANGED };
  });

  return {
    /** Off the Mapa, for everyone. Of one the team uses, also { removed, unconfirmed: [name] }. */
    async remove(asked) {
      if (lerIntegracoes(root)[asked.id]?.equipe !== true) return sources.remover(asked);
      return naFila(root, async () => {
        const done = await sources.remover(asked), result = await cut(done.id);
        await regenerate().catch((e) => console.error(`Painel: config sem a conexão da equipe não saiu agora: ${e.message}`)); // the timer generates it
        return { ...done, ...result };
      });
    },

    /** The tools the owner releases, and the mark they chose with them. With `equipe` and a pasted token, `soToken`: no link will go. */
    async release(asked) {
      const before = lerIntegracoes(root)[asked.id], done = await sources.confirmar(asked);
      // The same name now leads to another system: nobody on the team has a login there.
      if (before?.equipe && before.url !== lerIntegracoes(root)[done.id].url) await cut(done.id);
      // A refused mark undoes the release too: the message says nothing was saved.
      const changed = done.equipe ? await mark(done.id).catch(async (e) => { await restore(done.id, before); throw e; }) : {};
      return { ...done, ...changed, ...(lerIntegracoes(root)[done.id].equipe && { equipe: true, ...(onlyToken(root, done.id) && { soToken: true }) }) };
    },

    /** Unmarking returns { removed, unconfirmed: [name] }. `changed`: the files to save in git. */
    async set({ id, equipe }) {
      if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{1,30}$/.test(id) || typeof equipe !== 'boolean') throw erro(400, 'Pedido inválido.');
      const all = lerIntegracoes(root);
      if (!Object.hasOwn(all, id) || all[id].login !== 'oauth') throw erro(404, 'Este sistema não está mais ligado.');
      return equipe ? mark(id) : unmark(id);
    },
  };
}
