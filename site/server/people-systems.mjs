// "Team systems" on a person's sheet: the state of each system the team uses, and what the owner does there for that person: send the link again,
// paste a token and disconnect. The access itself never comes out, and the link only goes to the person's chat.
import { lerIntegracoes, teamConnections } from '../../ops/connections/integrations.mjs';
import { clienteMcp, listarTools } from '../../ops/connections/mcp-connection.mjs';
import { buscaDoApp, hasLogin, onlyToken } from '../../ops/connections/mcp-login.mjs';
import { marcaDaFonte } from '../../ops/connections/source-search.mjs';
import { createTeamAccess } from '../../ops/connections/team-access.mjs';
import { createTeamLogin } from '../../ops/connections/team-login.mjs';
import { turnsOf } from '../../ops/observability/turns.mjs';
import { lerPessoas } from '../../ops/people/person.mjs';
import { naFila } from './agents.mjs';
import { erro } from './skills.mjs';

/**
 * The person's sheet, one line per system the team uses: { id, nome, marca, estado, desde, expira, viaToken, soToken }. `estado`: 'entrou' | 'nao-entrou' |
 * 'confirmar' | 'precisa-entrar'. `marca`: the address of its logo, when there is one. `expira` only comes while a link or a confirmation is waiting, and then `desde` is its time. Never the access.
 */
export function systemsOf(root, person, at) {
  let all, connections;
  try { all = lerIntegracoes(root); connections = teamConnections(root); } catch { return []; } // unreadable: the rest of the sheet still opens
  if (!connections.length) return [];
  const access = createTeamAccess({ root, now: () => at }), held = access.list({ person }), waiting = createTeamLogin({ root, access, now: () => at }).pending({ person });
  const owner = lerPessoas(root)[person]?.dono === true;
  return connections.map((id) => {
    const marca = marcaDaFonte(root, id), line = { id, nome: all[id].nome ?? id, ...(marca && { marca }), estado: 'nao-entrou', desde: null, expira: null, viaToken: false, soToken: onlyToken(root, id) };
    if (owner) return { ...line, estado: hasLogin(root, id) ? 'entrou' : 'nao-entrou', viaToken: line.soToken };
    // Someone who asked again while still on the system's page has two: the one that only needs the message counts, or else the newest.
    const mine = waiting.filter((w) => w.connection === id), grant = held.find((g) => g.connection === id), link = mine.find((w) => w.state === 'confirming') ?? mine.at(-1);
    if (grant?.state === 'in') return { ...line, estado: 'entrou', desde: grant.since, viaToken: grant.viaToken };
    return { ...line, ...(grant && { estado: 'precisa-entrar', desde: grant.since }), ...(link && { ...(link.state === 'confirming' && { estado: 'confirmar' }), desde: link.since, expira: link.expires }) };
  });
}

const CHANNEL = { whatsapp: 'WhatsApp', telegram: 'Telegram' };

const nameOf = (root, id) => lerIntegracoes(root)[id]?.nome ?? id;
/** `access`, `login`, `conversation`: createTeamAccess, createTeamLogin and createTeamConversation. The server has already checked the owner and the person. */
export function createPeopleSystems({ root, access, login, conversation, fetch }) {
  // The system, for someone who signs in with their own account: the owner uses the one they connected. Read again after every wait.
  function systemFor(person, id) {
    const profile = lerPessoas(root)[person];
    if (!profile) throw erro(404, 'Pessoa não encontrada.');
    if (typeof id !== 'string' || !teamConnections(root).includes(id)) throw erro(404, 'Este sistema não está mais ligado para a equipe.');
    if (profile.dono === true) throw erro(409, 'O dono usa o próprio login, em Conexões.');
    return { system: nameOf(root, id), url: lerIntegracoes(root)[id].url };
  }
  // Does the system answer to this token? The error does not carry it.
  async function tryToken({ system, url }, token) {
    const ask = buscaDoApp({ url, buscar: fetch });
    let status;
    try { await listarTools(clienteMcp({ url, cabecalho: async () => ({ authorization: `Bearer ${token}` }), buscar: async (...a) => { const r = await ask(...a); status = r.status; return r; } })); } catch {
      if ([400, 401, 403].includes(status)) throw erro(400, `O ${system} recusou este token. Confira se ele foi copiado inteiro e se é da conta desta pessoa.`);
      throw erro(502, `O ${system} não respondeu, e o token não foi salvo. Tente de novo em alguns minutos.`);
    }
  }

  // Out of one system, or of all without `connection`: { unconfirmed: [system name] }, of those that did not confirm the cut.
  async function disconnect(which) {
    const { unconfirmed } = await login.disconnect(which);
    return { unconfirmed: unconfirmed.map(({ connection }) => nameOf(root, connection)) };
  }

  return {
    /** { canal, expira }: which channel it went by and until when it counts. */
    async link(person, { id }) {
      const { system } = systemFor(person, id);
      const last = await Promise.resolve(turnsOf(root)?.lastChat(person)).catch(() => null); // no database: any channel that reaches them
      const { how, reason, channel, expires } = await conversation.resend({ person, connection: id, system, last });
      if (how === 'failed') throw erro(502, `O link não saiu: o ${CHANNEL[channel]} não respondeu. Tente mandar de novo.`);
      if (reason === 'no-login') throw erro(409, 'Este sistema não tem login automático. Cole o token da pessoa.');
      if (how !== 'sent') throw erro(409, reason === 'no-address' ? 'O painel não tem endereço na internet, então o link não sai.' : 'O link não tem para onde ir. Ligue o WhatsApp ou o Telegram desta pessoa em Permissões.');
      return { canal: channel, expira: expires };
    },

    /** Kept only after the system accepted it, and never shown again. */
    async token(person, { id, token }) {
      const target = systemFor(person, id);
      if (typeof token !== 'string' || !/^[^\s]{8,4096}$/.test(token)) throw erro(400, 'Token inválido.');
      await tryToken(target, token);
      return naFila(root, async () => {
        if (systemFor(person, id).url !== target.url) throw erro(409, 'O endereço deste sistema mudou. Tente de novo.');
        await login.cancel({ person, connection: id });
        access.save({ person, connection: id, grant: { url: target.url, bearer: token } });
        return { ok: true };
      });
    },

    desconectar: (person, { id }) => naFila(root, () => { systemFor(person, id); return disconnect({ person, connection: id }); }),

    /** Everything of who was removed, or of a name about to be registered. Without the queue: removePerson and addPerson are already in it. */
    leave: (person) => disconnect({ person }),
  };
}
