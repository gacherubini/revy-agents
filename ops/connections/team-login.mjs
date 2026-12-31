// The login of each person to a connection the team uses, from the link to the confirmation: link (10 min, spent by the button) ->
// the system's page (10 min) -> code (10 min), which only counts when it arrives from the private chat of the person the link was made for.
// So neither opening someone's link nor sending one's own to someone connects an account to the wrong person: the code shows up only for who
// authorized, and is refused from any other chat. And the way back from the system only counts in the browser that pressed the button, so that
// sending someone the system's own login address (past the page that says whose link it is) connects nobody.
// The logins under way are in estado/conexoes/team-logins.json (0600, outside git). Of the link, the `state`, the code and the browser's secret,
// only the hash.
// Disconnecting someone is `disconnect`: `cancel` here and then `cut` in team-access.mjs, in this order.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { numberForms } from '../channel/whatsapp.mjs';
import { pastaConexoes } from '../common/paths.mjs';
import { dormirParado, gravarAtomico, lerJson } from '../common/util.mjs';
import { pegarTrava } from '../company/git-sync.mjs';
import { lerPessoas } from '../people/person.mjs';
import { lerIntegracoes } from './integrations.mjs';
import { TEAM_RETURN, iniciarLogin, loginHost, onlyToken, returnAddresses, revogar, trocarCodigo } from './mcp-login.mjs';

const STEP_MS = 10 * 60_000, LOCK_STALE_MS = 10_000;
const hash = (value) => createHash('sha256').update(String(value)).digest('hex');

// The code: 40 bits, without the letters and digits that look alike, and always with a letter.
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function newCode() {
  for (;;) {
    const c = Array.from(randomBytes(8), (b) => LETTERS[b % 32]).join('');
    if (/[A-Z]/.test(c)) return `${c.slice(0, 4)}-${c.slice(4)}`;
  }
}
/** The message the person sends to finish. `confirm` reads it in both languages. */
export const confirmationText = (system, code, language = 'pt') => `${language === 'en' ? 'Confirm' : 'Confirmar'} ${system}: ${code}`;
const CONFIRMATION = /^\s*confirm(?:ar)?\s[^\n]*:\s*(?=\S*[A-Z])([2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4})[\s.!]*$/i;

/**
 * `access`: createTeamAccess. `domain`: the installation's address on the internet; without it there is no link.
 * A `chat` is { channel: 'whatsapp' | 'telegram', agent, to }, where `to` is the number or id of the chat itself (of a group, the group's).
 */
export function createTeamLogin({ root, access, fetch: request, now = Date.now, domain }) {
  const file = join(pastaConexoes(root), 'team-logins.json'), lock = `${file}.lock`;
  const read = () => { const list = lerJson(file); return Array.isArray(list) ? list : []; };
  // Reads, changes and saves with nobody in between, in any process. `fn` is synchronous and takes milliseconds; it changes the list in place.
  function change(fn) {
    mkdirSync(pastaConexoes(root), { recursive: true, mode: 0o700 });
    for (let tries = 0; !pegarTrava(lock, Date.now(), LOCK_STALE_MS); tries++) {
      if (tries === 3000) throw new Error('team login: the list is busy');
      dormirParado(5);
    }
    try {
      const list = read(), before = JSON.stringify(list), out = fn(list), after = JSON.stringify(list);
      if (after !== before) gravarAtomico(file, after, 0o600);
      return out;
    } finally { rmSync(lock, { force: true }); }
  }
  const alive = (r) => r.expires > now();
  const at = (list, step, secret) => list.find((r) => r.step === step && r.key === hash(secret) && alive(r));
  const take = (list, which) => { const gone = list.filter(which); for (const r of gone) list.splice(list.indexOf(r), 1); return gone; };
  const drop = (id) => change((list) => take(list, (r) => r.id === id));
  const goOn = (id, fields) => change((list) => { const r = list.find((x) => x.id === id); if (r) Object.assign(r, fields, { expires: now() + STEP_MS }); return r ? { ...r } : null; });
  // Revokes what was authorized and will not be used. Who the system did not confirm.
  async function revoke(gone) {
    const held = gone.filter((r) => r.grant), ok = await Promise.all(held.map((r) => revogar({ conexao: r.grant, buscar: request })));
    return held.filter((_, i) => !ok[i]).map(({ person, connection }) => ({ person, connection }));
  }

  // null when this person does not use this connection as part of the team (now: it is read again at every step).
  function target({ person, connection }) {
    const all = lerIntegracoes(root), people = lerPessoas(root);
    const i = Object.hasOwn(all, connection) ? all[connection] : null, p = Object.hasOwn(people, person) ? people[person] : null;
    return i?.equipe === true && i.ativa !== false && p && p.dono !== true ? { system: i.nome ?? connection, url: i.url } : null;
  }
  // Is it the private chat of this person? By the registry: of a group, `to` is the group's.
  function isOwnChat(person, chat) {
    const p = lerPessoas(root)[person];
    if (chat?.channel === 'telegram') return Number.isSafeInteger(p?.telegram?.id) && String(chat.to) === String(p.telegram.id);
    return chat?.channel === 'whatsapp' && typeof p?.numero === 'string' && numberForms(p.numero).includes(chat.to);
  }

  async function cancel(which = {}) {
    const given = Object.entries(which);
    if (!given.length || given.some(([k, v]) => !['person', 'connection'].includes(k) || typeof v !== 'string')) throw new Error('team login: say which person or connection to cancel');
    const gone = change((list) => take(list, (r) => given.every(([k, v]) => r[k] === v)));
    return { removed: gone.length, unconfirmed: await revoke(gone) };
  }

  return {
    /**
     * { url, expires } | { alive: true, confirming? } | { refused: 'no-login' | 'no-address' | 'no-private-chat' }. With a live link, or with only
     * the confirmation missing (`confirming`), only `renew` makes another. The `url` goes to the person's chat and nowhere else: neither log nor
     * model.
     */
    async invite({ person, connection, chat, renew = false }) {
      if (!target({ person, connection })) throw new Error('team login: not a team connection of this person');
      if (onlyToken(root, connection)) return { refused: 'no-login' };
      if (!domain) return { refused: 'no-address' };
      if (!isOwnChat(person, chat)) return { refused: 'no-private-chat' };
      const link = randomBytes(32).toString('base64url'), since = now(), expires = since + STEP_MS;
      const { kept, gone } = change((list) => {
        const same = (r) => r.person === person && r.connection === connection;
        const going = renew ? null : list.find((r) => same(r) && alive(r) && !['opening', 'signing'].includes(r.step));
        if (going) return { kept: going.step === 'sent' ? { alive: true } : { alive: true, confirming: true } };
        // Still on the system's page, or gone from it: another link goes, and whoever is there can still finish.
        const before = take(list, (r) => same(r) && (renew || !alive(r)));
        list.push({ id: randomUUID(), person, connection, chat: { channel: chat.channel, agent: chat.agent }, step: 'sent', key: hash(link), since, expires });
        return { gone: before };
      });
      if (kept) return kept;
      await revoke(gone);
      return { url: `https://${domain}/team-login/${link}`, expires };
    },

    /** What the page shows. Spends nothing. null alike for a link used, expired, replaced or altered. */
    peek(link) {
      const r = at(read(), 'sent', link), t = r && target(r);
      return t ? { person: r.person, system: t.system, host: loginHost(root, r.connection, t.url), expires: r.expires } : null;
    },

    /**
     * Spends the link: { redirect, system } | { failed: true, system }, when the system did not answer | null, as in `peek`.
     * `browser`: a secret that only the browser that pressed the button keeps, and brings back to `finish`.
     */
    async start(link, browser = '') {
      const r = change((list) => {
        const found = at(list, 'sent', link), t = found && target(found);
        return t ? { ...Object.assign(found, { step: 'opening', key: null, browser: hash(browser), expires: now() + STEP_MS }), ...t } : null;
      });
      if (!r) return null;
      const login = await iniciarLogin({ raiz: root, nome: r.connection, url: r.url, redirect: `https://${domain}${TEAM_RETURN}`, redirects: returnAddresses(domain), buscar: request }).catch(() => null);
      if (!login?.oauth) { drop(r.id); return { failed: true, system: r.system }; }
      const { state, ...pending } = login.pendente;
      return goOn(r.id, { step: 'signing', key: hash(state), login: pending }) && { redirect: login.url, system: r.system };
    },

    /**
     * The way back from the system: { result: 'confirm', person, system, chat, code, expires } | { result: 'denied' | 'failed' | 'other-browser', system } |
     * null for a `state` nobody waits for. The code exists only in this answer, for the page of who authorized.
     */
    async finish({ state, code, error, browser = '' }) {
      const r = change((list) => {
        const found = at(list, 'signing', state), t = found && target(found);
        return t ? { ...Object.assign(found, { step: 'finishing', key: null, expires: now() + STEP_MS }), ...t } : null;
      });
      if (!r) return null;
      if (r.browser !== hash(browser)) { drop(r.id); return { result: 'other-browser', system: r.system }; }
      const grant = !error && code ? await trocarCodigo({ raiz: root, nome: r.connection, pendente: r.login, code, buscar: request, agora: now }).catch(() => null) : null;
      if (!grant) { drop(r.id); return { result: error === 'access_denied' ? 'denied' : 'failed', system: r.system }; }
      const secret = newCode(), saved = goOn(r.id, { step: 'confirming', key: hash(secret), login: undefined, grant, since: now() });
      if (!saved) { await revoke([{ ...r, grant }]); return null; } // cancelled, or replaced by a newer link, meanwhile
      return { result: 'confirm', person: r.person, system: r.system, chat: r.chat, code: secret, expires: saved.expires };
    },

    /**
     * A message that arrived in `chat` from `person`: null when it is not a confirmation | { done: true, system } | { refused: true }. The code
     * is spent by whoever sends it: from another person or another chat, the access that was waiting is revoked and nobody is connected.
     */
    async confirm({ person, chat, text }) {
      const code = CONFIRMATION.exec(text ?? '')?.[1].toUpperCase();
      if (!code) return null;
      const r = change((list) => {
        const found = at(list, 'confirming', code);
        if (!found) return null;
        take(list, (x) => x === found);
        const t = target(found), right = found.person === person && t?.url === found.grant.url && isOwnChat(person, chat);
        if (!right) return { gone: [found] };
        access.save({ person, connection: found.connection, grant: found.grant });
        // Connected: whatever else this person had open for this connection is over.
        return { system: t.system, gone: take(list, (x) => x.person === person && x.connection === found.connection) };
      });
      if (r) await revoke(r.gone);
      return r?.system ? { done: true, system: r.system } : { refused: true };
    },

    /** [{ person, connection, state: 'sent' | 'confirming', since, expires }] */
    pending: ({ person, connection } = {}) => read().filter((r) => alive(r) && (person === undefined || r.person === person) && (connection === undefined || r.connection === connection))
      .map((r) => ({ person: r.person, connection: r.connection, state: r.step === 'confirming' ? 'confirming' : 'sent', since: r.since, expires: r.expires })),

    /** Ends links and confirmations, and revokes what was waiting. `{ removed, unconfirmed }`, as in `cut`. */
    cancel,

    /** Out: the links and confirmations first, so none becomes an access after the cut. Each person and connection comes once in `unconfirmed`. */
    async disconnect(which) {
      const waiting = await cancel(which), gone = await access.cut(which);
      return { removed: gone.removed, unconfirmed: [...waiting.unconfirmed.filter((w) => !gone.unconfirmed.some((g) => g.person === w.person && g.connection === w.connection)), ...gone.unconfirmed] };
    },

    /** Deletes what expired and revokes what nobody confirmed in time. The dashboard calls it every minute. */
    sweep: async () => { if (read().some((r) => !alive(r))) await revoke(change((list) => take(list, (r) => !alive(r)))); },
  };
}
