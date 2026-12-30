// Which Claude account the Developer's tasks spend when they run on the person's own computer: it is the one signed in there, whatever
// is chosen in the conversation. Without DOM: the menu (model-picker.mjs) only paints what comes out of here.
import { tx } from './language.mjs';
import { nomeDoLogin, usoDaConta } from './claude-code.mjs';
import { lidoHa } from './limits-format.mjs';

// `computer`: what /api/esteira/computador says, or null. `card`: the menu is of a task that runs there, not of the chat that asks for tasks.
// `chosen`: the conversation's account, and `accounts` the server's; null with the accounts off, when there is nothing to choose.
// Returns { title, where, name, use, warning }, or null when there is no computer.
export function computerAccount({ computer, card = false, chosen = null, accounts = null, now = Date.now() } = {}) {
  if (!computer) return null;
  const c = computer.claude, title = card ? tx('Conta') : tx('Conta das tarefas');
  const seen = Date.parse(computer.lastSeen ?? ''), where = computer.connected ? tx('no seu computador') : Number.isFinite(seen) ? lidoHa(seen, now) : '';
  const only = (warning) => ({ title, where, name: '', use: null, warning });
  if (!c) return only(computer.connected || computer.update === 'computer' ? tx('Atualize o aplicativo do Revy no seu computador para ver a conta dele.') : tx('Ligue o seu computador para ver a conta dele.'));
  if (c.state !== 'signed') return only(tx('O Claude não está logado no seu computador. Entre nele para as tarefas rodarem.'));
  const here = accounts?.find((a) => a.nome === c.account), name = here ? nomeDoLogin(here.nome) : c.email || tx('conta sem e-mail');
  // Only when it is surely another one: an account this server could not read is not called wrong.
  const other = !card && Boolean(accounts) && c.others?.includes(chosen);
  return { title, where, name, use: here?.limites ? usoDaConta(here, now) : null,
    warning: other ? tx`A conta ${nomeDoLogin(chosen)} não está logada no seu computador. As tarefas vão usar a conta ${name}.` : '' };
}
