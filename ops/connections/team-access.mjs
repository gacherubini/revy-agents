// The access of each person to a connection the team uses (`equipe: true` in config/integracoes.json): one per person and connection, in
// estado/conexoes/team/<person>/<connection>/grant.json (0600, outside git). Nobody else reads or writes these files, and there is
// no path from here to the owner's access (estado/conexoes/<connection>.json).
// The disk is read on every call, so signing in and disconnecting apply on the next one without restarting anything.
//
// Each access has its own folder. Cutting renames the folder away, and a renewal only writes inside the folder it started in: a
// renewal that ends after the cut has nowhere to write, in any process.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pastaConexoes } from '../common/paths.mjs';
import { dormirParado, lerJson } from '../common/util.mjs';
import { lerIntegracoes } from './integrations.mjs';
import { buscaDoApp, renovar, revogar } from './mcp-login.mjs';

const PERSON = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9]))*$/, CONNECTION = /^[a-z][a-z0-9_]{1,30}$/;
const RENEW_BEFORE_MS = 30_000;
const needsLogin = () => Object.assign(new Error('Esta pessoa ainda não entrou neste sistema com a própria conta.'), { code: 'NEEDS_LOGIN' });
const names = (folder, valid) => { try { return readdirSync(folder).filter((n) => valid.test(n)).sort(); } catch { return []; } };

/** `lockMs`: how long a renewal may take before another process stops waiting for it. Longer than the request's own deadline. */
export function createTeamAccess({ root, fetch: request, now = Date.now, lockMs = 60_000 }) {
  const base = join(pastaConexoes(root), 'team');
  const folderOf = (person, connection) => {
    if (!PERSON.test(person ?? '') || !CONNECTION.test(connection ?? '')) throw new Error('team access: a person and a connection are required');
    return join(base, person, connection);
  };
  const aside = () => join(base, `.${randomUUID()}`);
  const read = (folder) => lerJson(join(folder, 'grant.json'));
  const ended = (g) => g.expired === true || !(g.bearer || g.access) || Boolean(!g.refresh && g.expira && g.expira <= now());

  // Windows refuses to rename a folder while someone reads a file in it: a few short tries.
  function move(from, to) {
    for (let tries = 0; ; tries++) {
      try { return renameSync(from, to); } catch (e) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || tries === 20) throw e;
        dormirParado(25);
      }
    }
  }
  // Takes the access out of its place and off the disk. null when there was none.
  function take(folder) {
    const gone = aside();
    try { move(folder, gone); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    const grant = read(gone) ?? {};
    rmSync(gone, { recursive: true, force: true, maxRetries: 20, retryDelay: 25 });
    return grant;
  }
  // Swaps the grant inside its own folder. false when it was cut, or another login took its place.
  function replace(folder, grant) {
    const temporary = join(folder, `${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify(grant), { mode: 0o600, flag: 'wx' });
      if (read(folder)?.id === grant.id) { move(temporary, join(folder, 'grant.json')); return true; }
    } catch (e) { if (e.code !== 'ENOENT') { rmSync(temporary, { force: true }); throw e; } }
    rmSync(temporary, { force: true });
    return false;
  }

  // The grant that may be used now. The address check keeps a token from going to another system connected later under the same name.
  function usable(person, connection, id) {
    const grant = read(folderOf(person, connection)), i = lerIntegracoes(root)?.[connection];
    if (!grant || (id && grant.id !== id) || ended(grant) || i?.equipe !== true || i.ativa === false || i.url !== grant.url) throw needsLogin();
    return grant;
  }

  // One renewal at a time per access, across processes: whoever creates the lock file renews, the others wait for the new grant.
  // The lock is never taken over: past `lockMs` its owner died, and the next number is up for whoever creates it first.
  async function renew(person, connection, seen) {
    const folder = folderOf(person, connection);
    for (let turn = 0; ;) {
      const waiting = usable(person, connection, seen.id);
      if (waiting.access !== seen.access) return waiting;
      const renewals = waiting.renewals ?? 0, lock = join(folder, `renew-${seen.id}-${renewals}-${turn}`);
      try { writeFileSync(lock, '', { mode: 0o600, flag: 'wx' }); } catch (e) {
        if (!['EEXIST', 'ENOENT'].includes(e.code)) throw e;
        let age = 0;
        try { age = Date.now() - statSync(lock).mtimeMs; } catch { /* just released */ }
        if (age > lockMs) turn++;
        else await new Promise((ok) => setTimeout(ok, 50));
        continue;
      }
      try {
        const grant = usable(person, connection, seen.id);
        if (grant.access !== seen.access) return grant;
        let fresh;
        try { fresh = { ...await renovar({ conexao: grant, buscar: request, agora: now }), renewals: renewals + 1 }; } catch (e) {
          if (!e.refused) throw e;
          expire(folder, grant);
          throw needsLogin();
        }
        if (replace(folder, fresh)) return fresh;
        await revogar({ conexao: fresh, buscar: request });
        throw needsLogin();
      } finally { rmSync(lock, { force: true }); }
    }
  }
  // Keeps only that the person had been in: the tokens are worth nothing now.
  const expire = (folder, { id, since, viaToken, url }) => replace(folder, { id, since, viaToken, url, expired: true, ended: now() });

  const held = ({ person, connection } = {}) => (person === undefined ? names(base, PERSON) : [person])
    .flatMap((p) => (connection === undefined ? names(join(base, p), CONNECTION) : [connection]).map((c) => ({ person: p, connection: c })));

  return {
    /** [{ person, connection, state: 'in' | 'expired', since, viaToken }], `since` being when that state began. Never the access. */
    list: (filter) => held(filter).flatMap((who) => {
      const g = read(folderOf(who.person, who.connection));
      return g ? [{ ...who, state: ended(g) ? 'expired' : 'in', since: ended(g) ? g.ended ?? g.expira ?? g.since : g.since, viaToken: g.viaToken === true }] : [];
    }),

    /**
     * What clienteMcp takes, plus the `id` of this login: another login is another `id`, and what was opened with this one stops working.
     * Throws `code: 'NEEDS_LOGIN'` when the person has no access of their own.
     */
    credentials({ person, connection }) {
      const { id } = usable(person, connection);
      let sent;
      return {
        id,
        cabecalho: async () => {
          let grant = usable(person, connection, id);
          if (grant.access && grant.refresh && grant.expira && grant.expira - now() < RENEW_BEFORE_MS) grant = await renew(person, connection, grant);
          sent = grant.bearer ?? grant.access;
          return { authorization: `Bearer ${sent}` };
        },
        // The system answered 401 to `sent`.
        renovar: async () => {
          const grant = usable(person, connection, id);
          if ((grant.bearer ?? grant.access) !== sent) return true; // another process already renewed it
          if (!grant.refresh) { expire(folderOf(person, connection), grant); throw needsLogin(); }
          await renew(person, connection, grant);
          return true;
        },
        buscar: (url, options) => buscaDoApp({ ...usable(person, connection, id), buscar: request })(url, options),
      };
    },

    /** `grant`: what trocarCodigo returned, or { url, bearer } for a pasted token. Takes the place of the one before. */
    save({ person, connection, grant }) {
      const folder = folderOf(person, connection), fresh = aside();
      mkdirSync(fresh, { recursive: true, mode: 0o700 });
      try {
        writeFileSync(join(fresh, 'grant.json'), JSON.stringify({ ...grant, id: randomUUID(), since: now(), viaToken: Boolean(grant.bearer) }), { mode: 0o600 });
        for (let tries = 0; ; tries++) {
          take(folder);
          mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
          try { move(fresh, folder); return; } catch (e) { if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(e.code) || tries === 20) throw e; }
        }
      } catch (e) { rmSync(fresh, { recursive: true, force: true }); throw e; }
    },

    /**
     * Deletes here first, then tries to revoke in the system. `{ removed, unconfirmed: [{ person, connection }] }`: a failed revocation is
     * not an error, and neither is a pasted token, which only its system can cancel.
     */
    async cut(target = {}) {
      const given = Object.entries(target);
      if (!given.length || given.some(([, v]) => typeof v !== 'string')) throw new Error('team access: say which person or connection to cut');
      const gone = held(target).flatMap((who) => { const grant = take(folderOf(who.person, who.connection)); return grant ? [{ who, grant }] : []; });
      if (target.person) try { rmdirSync(join(base, target.person)); } catch { /* still has another connection, or never existed */ }
      const confirmed = await Promise.all(gone.map(({ grant }) => grant.expired === true || revogar({ conexao: grant, buscar: request })));
      return { removed: gone.length, unconfirmed: gone.filter((_, i) => !confirmed[i]).map(({ who }) => who) };
    },
  };
}
