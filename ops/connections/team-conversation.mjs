// The team's login inside the conversation: whoever asks a connection for something without having signed in gets the personal link in their
// private chat, and the confirmation they send back is read before the model (team-login.mjs has the login itself).
// The engine sends the link straight to the chat. The model only hears that it went, so it cannot take it anywhere else.
// The chat comes from the gateway's session key, never from the model: that of the conversation, or, in a request passed on by another agent,
// that of the conversation it came from. A routine or a task has none, and gets no link.
import { REVY, agenteDaEntrada, idDaEntrada, lerAgentes, pessoaDaEntrada } from '../agent/agents.mjs';
import { chaveDaSessao, sessaoDelegada } from '../agent/delegation.mjs';
import { enviosDoMotor } from '../approval/engine-sends.mjs';
import { destinoEhDaPessoa, enviarForaDaConversa } from '../approval/outside-conversation.mjs';
import { isRevyWhatsappOn, sendingNumber, whatsappAccountOfEntry } from '../channel/whatsapp.mjs';
import { noIdiomaDe, tx } from '../common/text.mjs';
import { estadoDoOpenClaw } from '../operations/spending.mjs';
import { agentesDaPessoa, lerPessoas } from '../people/person.mjs';
import { teamConnectionOf } from './integrations.mjs';
import { createTeamAccess } from './team-access.mjs';
import { createTeamLogin } from './team-login.mjs';

// The gateway gives the tool hook 15 s, and a WhatsApp send may take longer than that.
const WAIT_MS = 8_000;

// { entry, channel, to } of a messenger conversation. `to` is who the private chat is with, and null in a group. null for any other key.
function chatOf(sessionKey) {
  const [, entry, channel, kind, peer] = /^agent:([^:]+):(telegram|whatsapp):([^:]+):([^:]+)/.exec(sessionKey ?? '') ?? [];
  return entry ? { entry, channel, to: kind === 'direct' ? peer : null } : null;
}

// How to reach the person in private through the bot or number of this agent, by the registry: { channel, agent, registered, entrada, conta }, or null.
function wayTo(root, person, { entry, channel }) {
  const agent = agenteDaEntrada(entry), entrada = agent === REVY ? undefined : idDaEntrada(person, agent), profile = lerPessoas(root)[person];
  const whatsapp = channel === 'whatsapp', registered = whatsapp ? profile?.numero : profile?.telegram?.id, conta = whatsapp && entrada ? whatsappAccountOfEntry(root, entrada) : undefined;
  if (!registered || conta === null || !destinoEhDaPessoa(root, person, { canal: channel, destino: registered, entrada: whatsapp ? undefined : entrada })) return null;
  return { channel, agent, registered, entrada, conta };
}
/** The same from outside a conversation: where they spoke last ({ agente, canal }), if it still reaches them, or the first way that does. */
export function anyWayTo(root, person, last = null) {
  const agents = [REVY, ...agentesDaPessoa(lerPessoas(root)[person], lerAgentes(root))];
  const ways = [...(agents.includes(last?.agente) ? [[last.agente, last.canal]] : []), ...agents.flatMap((a) => [[a, 'whatsapp'], [a, 'telegram']])];
  for (const [agent, channel] of ways) {
    const way = agent === REVY && channel === 'whatsapp' && !isRevyWhatsappOn(root) ? null : wayTo(root, person, { entry: idDaEntrada(person, agent), channel });
    if (way) return way;
  }
  return null;
}

/** `env`: of the gateway (domain, state folder, bot tokens). `send`: enviosDoMotor. `log(text)` never gets the link. */
export function createTeamConversation({ root, env = process.env, fetch, now = Date.now, send = enviosDoMotor(root, { ambiente: env }), waitMs = WAIT_MS, log = console.error }) {
  const access = createTeamAccess({ root, fetch, now });
  const login = createTeamLogin({ root, access, fetch, now, domain: String(env.PAINEL_DOMINIO ?? '').trim().toLowerCase() || null });

  // { how: 'sent' | 'alive' | 'confirming' | 'failed' | 'refused', reason?, expires? }. `way`: wayTo. `renew`: another link even with one alive, which dies.
  async function sendLink({ person, connection, system, way, renew }) {
    if (!way) return { how: 'refused', reason: 'no-channel' };
    const { channel, agent, registered, entrada, conta } = way, to = channel === 'whatsapp' ? sendingNumber(env.OPENCLAW_STATE_DIR || estadoDoOpenClaw(env), registered) : registered;
    const made = await login.invite({ person, connection, chat: { channel, agent, to }, renew });
    if (!made.url) return made.alive ? { how: made.confirming ? 'confirming' : 'alive' } : { how: 'refused', reason: made.refused };
    const secret = made.url.split('/').at(-1);
    const text = noIdiomaDe(person, () => `${tx`Para usar o ${system} aqui, entre com a sua conta: ${made.url}`}\n\n${tx('O link é só seu, funciona uma vez e vale 10 minutos. No fim, volte para esta conversa e envie a mensagem que vai aparecer pronta.')}`);
    const sending = enviarForaDaConversa(root, { canal: channel, pessoa: person, destino: { chat: to, ...(conta && { conta }) }, entrada }, text, send).then(() => 'sent', async (e) => {
      // The error of a command carries the whole command, with the link in it.
      log(`o link de @${person} para ${connection} não saiu: ${String(e?.message ?? e).replaceAll(secret, '…')}`);
      if (login.peek(secret)) await login.cancel({ person, connection }).catch(() => {}); // a newer link meanwhile stays
      return 'failed';
    });
    let timer;
    const slow = new Promise((ok) => { timer = setTimeout(ok, waitMs, 'sent'); });
    try { return { how: await Promise.race([sending, slow]), expires: made.expires }; } finally { clearTimeout(timer); }
  }

  return {
    /**
     * What the model reads instead of the tool's result when the person has no access of their own, or null when the call may go on (another
     * tool included). It sends the link when there is a conversation: `sessionKey` is the gateway's, and nothing in a routine.
     */
    async missingLogin({ entry, sessionKey, session, toolName }) {
      const person = pessoaDaEntrada(entry), server = /^(.+?)__/.exec(toolName ?? '')?.[1];
      const found = server ? teamConnectionOf(root, server, [person]) : null;
      if (!found) return null;
      try { access.credentials({ person, connection: found.connection }); return null; } catch (e) { if (e.code !== 'NEEDS_LOGIN') throw e; }
      const from = chatOf(sessaoDelegada(root, entry, session) ? chaveDaSessao(root, entry, session) : sessionKey);
      const how = from && pessoaDaEntrada(from.entry) === person ? (await sendLink({ person, ...found, way: wayTo(root, person, from) })).how : 'nowhere';
      return `Nada foi feito: esta pessoa precisa entrar em ${found.system} com a própria conta. ${{
        sent: 'Um link só dela está indo para a conversa particular dela. Diga para ela abrir o link, entrar, confirmar na conversa e pedir de novo.',
        alive: 'O link que mandei há pouco para a conversa particular dela ainda vale. Diga para ela abrir o link, entrar, confirmar na conversa e pedir de novo.',
        confirming: 'Ela já entrou no sistema e falta só confirmar. Diga para ela mandar, na conversa particular dela, a mensagem que apareceu na página depois de entrar, e pedir de novo.',
        failed: 'Não consegui mandar o link agora. Diga para ela pedir de novo daqui a pouco.',
        refused: 'Não há como mandar o link de entrada para ela. Diga para ela falar com o dono.',
        nowhere: 'O link de entrada só sai quando ela mesma pede algo pelo WhatsApp ou pelo Telegram. Diga isso e siga sem esta ferramenta.',
      }[how]} Não tente outro caminho.`;
    },

    /** The dashboard's "send the link again", where the person spoke `last` ({ agente, canal }): { how, reason?, channel, expires }, as in sendLink. */
    async resend({ person, connection, system, last }) {
      const way = anyWayTo(root, person, last);
      return { ...(await sendLink({ person, connection, system, way, renew: true })), channel: way?.channel };
    },

    /** The answer to a confirmation, or null when the message is not one. Outside the private chat of who got the link it is refused. */
    async confirm({ entry, sessionKey, text }) {
      const chat = chatOf(sessionKey), person = pessoaDaEntrada(entry);
      if (!chat) return null;
      let r;
      try { r = await login.confirm({ person, chat: { channel: chat.channel, to: chat.to }, text }); } catch (e) {
        log(`a confirmação de @${person} falhou: ${e?.message ?? e}`);
        return noIdiomaDe(person, () => tx('Não consegui ligar a conta agora. Envie a mensagem de novo daqui a pouco.'));
      }
      if (!r) return null;
      return noIdiomaDe(person, () => (r.done
        ? tx`Pronto, a sua conta do ${r.system} está ligada. Pode pedir de novo.`
        : tx('Esta confirmação não vale, e nenhuma conta foi ligada. Peça de novo o que você queria para receber outro link.')));
    },
  };
}
