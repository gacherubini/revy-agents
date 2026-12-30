// Which Claude account the Developer's tasks spend when they run on the person's own computer: it is the one signed in there, whatever
// is chosen in the conversation. Without DOM: the menu (model-picker.mjs) only paints what comes out of here.
import { tx } from './language.mjs';
import { nomeDoLogin, usoDaConta } from './claude-code.mjs';
import { lidoHa } from './limits-format.mjs';

// `computer`: what /api/esteira/computador says, or null. `asked`: it was asked just now, not only what was kept from before.
// `card`: the menu is of a task that runs there, not of the chat that asks for tasks.
// `chosen`: the conversation's account, and `accounts` the server's; null with the accounts off, when there is nothing to choose.
// Returns { title, where, name, use, warning }, or null when there is nothing to say.
export function computerAccount({ computer, asked = true, card = false, chosen = null, accounts = null, now = Date.now() } = {}) {
  if (!computer) return null;
  const c = computer.claude, title = card ? tx('Conta') : tx('Conta das tarefas');
  const seen = Date.parse(computer.lastSeen ?? ''), where = computer.connected ? tx('no seu computador') : Number.isFinite(seen) ? lidoHa(seen, now) : '';
  const only = (warning) => ({ title, where, name: '', use: null, warning });
  if (!c) {
    if (computer.update === 'computer') return only(OLD_APP());
    if (computer.update) return null; // the server is the one behind, and the wait of the tasks already says it
    // Before it is asked, an app that just connected looks like an old one.
    if (computer.connected) return asked ? only(OLD_APP()) : null;
    return only(tx('Ligue o seu computador para ver a conta dele.'));
  }
  if (c.state === 'out') return only(tx('O Claude não está logado no seu computador. Entre nele para as tarefas rodarem.'));
  if (c.state !== 'signed') return only(tx('Ainda não consegui ver qual conta do Claude está no seu computador.'));
  const here = accounts?.find((a) => a.nome === c.account), name = here ? nomeDoLogin(here.nome) : c.email || tx('conta sem e-mail');
  // Only when it is surely another one: an account this server could not read is not called wrong.
  const other = !card && Boolean(accounts) && c.others?.includes(chosen);
  // In the chat the accounts above already say when the usage was read.
  const age = card && Number.isFinite(here?.limites?.lidoEm) ? tx`Uso ${lidoHa(here.limites.lidoEm, now).toLowerCase()}` : '';
  return { title, where: [where, age].filter(Boolean).join(' · '), name, use: here?.limites ? usoDaConta(here, now) : null,
    warning: other ? tx`A conta ${nomeDoLogin(chosen)} não está logada no seu computador. As tarefas vão usar a conta ${name}.` : '' };
}
const OLD_APP = () => tx('Atualize o aplicativo do Revy no seu computador para ver a conta dele.');
