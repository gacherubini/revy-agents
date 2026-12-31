// stdio MCP of a connection the team uses, for one person (BRAIN_PESSOA, fixed by the config and never by the model): the tools the
// owner released, called with that person's own access. It has no way to the owner's access: without a person on the team, it does not start.
import { teamServer } from '../agent/openclaw-names.mjs';
import { gravarDicas } from '../approval/hints.mjs';
import { raizDoWorkspace } from '../common/roots.mjs';
import { lerPessoas } from '../people/person.mjs';
import { lerIntegracoes, validarIntegracoes } from './integrations.mjs';
import { clienteMcp, criarLeituras, serve } from './mcp-connection.mjs';
import { createTeamAccess } from './team-access.mjs';

async function start() {
  const root = raizDoWorkspace(), person = process.env.BRAIN_PESSOA ?? '', connection = process.env.CONEXAO ?? '';
  const integration = validarIntegracoes(lerIntegracoes(root))[connection], people = lerPessoas(root);
  if (!integration?.equipe || !Object.hasOwn(people, person) || people[person].dono === true) throw new Error('not a team connection of this person');
  const { tools, url, definitions, nome = connection } = integration, access = createTeamAccess({ root });

  // The list is the saved one, the same before and after the login. A call checks the tool again in the app's own list.
  const saved = criarLeituras({ tools, rpc: async () => ({ tools: definitions }), aoListar: (all) => gravarDicas(root, teamServer(person, connection), all) });
  let open = null; // of one login: another login never uses what this one opened
  const executar = async (name, args) => {
    const login = access.credentials({ person, connection });
    if (open?.id !== login.id) open = { id: login.id, app: criarLeituras({ tools, rpc: clienteMcp({ url, ...login }) }) };
    return open.app.executar(name, args);
  };
  const describeError = (e) => (e?.code === 'NEEDS_LOGIN'
    ? `Nada foi feito: esta pessoa precisa entrar em ${nome} com a própria conta.`
    : `Não foi possível concluir em ${nome} com a conta desta pessoa.`);
  await serve({ nome: connection, listar: saved.listar, executar, describeError });
}
start().catch(() => { console.error('Conexão indisponível'); process.exitCode = 1; });
