// How a source of the Map is connected, in words the owner understands. The card and the side list say the same.
// Only what Revy knows: nobody measured the service, so nothing here says that it works (Evidence Rule, site/DESIGN.md).
//
//   sourceSituation(item) -> { text, more, short, tone, under }   item: one of `conexoes` from /api/estado
//     text, more   the card's sentence and, when something is missing, what to do
//     short        the line in the list
//     tone         null | 'warn' | 'error' | 'off' (not connected)
//     under        below the name: the address of the system or the account; '' when there is none
import { tx } from './language.mjs';

export function sourceSituation(item) {
  const { nome, estado, via, nota = '', sistema, contas } = item, is = (text, short, more = {}) => ({ text, more: '', short, tone: null, under: sistema?.endereco ?? nota, ...more });
  if (estado === 'falha recente') return is(tx('Falhou nas últimas 24 horas.'), tx('Falhou nas últimas 24 horas'), { tone: 'error', more: tx('Se continuar, confira a conta ou fale com quem cuida do serviço.') });
  if (estado === 'sem login') return is(tx('Falta entrar de novo.'), tx('Falta entrar de novo'), { tone: 'warn', more: tx`Enquanto isso, os agentes não usam o ${nome}. Em Conexões, ligue pelo mesmo endereço.` });
  if (estado === 'não configurado' || estado === 'sem token') return is(tx`Ainda não está ligado, então os agentes não usam o ${nome}.`, tx('Não está ligado'), { tone: 'off', under: '' });
  if (estado === 'sem conta') return is(tx('Falta ligar uma conta. Escolha o app em Conexões.'), tx('Falta ligar uma conta'));
  if (sistema) return sistema.podeEquipe ? is(tx('Ligado com a sua conta.'), tx('Com a sua conta')) : is(tx('Ligado sem login. Só você usa.'), tx('Sem login, só você usa'));
  if (via === 'workspace') return is(tx('Ligado na instalação do Revy.'), nota || tx('Na instalação do Revy'));
  if (via !== 'composio') return is(tx('Ligado no Revy.'), nota || tx('Ligado no Revy'));
  if (contas?.length > 1) return is(tx('Ligado pela Composio, com as contas abaixo.'), tx`${contas.length} contas`);
  if (!nota) return is(tx('Ligado pela Composio.'), tx('Pela Composio'));
  return is(nota.includes(', ') ? tx('Ligado pela Composio, com as contas acima.') : tx('Ligado pela Composio, com a conta acima.'), nota);
}
