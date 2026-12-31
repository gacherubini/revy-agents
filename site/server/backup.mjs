// The Backup tab of Settings on the server: what each refusal says to the person, and the routes over ops/operations/backup-control.mjs.
// server.mjs has already checked the session, the owner and the origin. No answer carries the bucket's keys.
import { changeDestination, readKey, startBackup } from '../../ops/operations/backup-control.mjs';
import { guideAddress } from './guide.mjs';
import { erro } from './skills.mjs';

export const BACKUP_POST_ROUTES = ['/api/backup/destination', '/api/backup/run', '/api/backup/key'];

export const REFUSALS = {
  'endpoint-missing': 'Preencha o endereço.',
  'endpoint-https': 'O endereço precisa começar com https://, sem senha nem “?”.',
  'bucket-missing': 'Preencha o nome do bucket.',
  'access-key-missing': 'Preencha a chave de acesso.',
  'secret-key-missing': 'Preencha a chave secreta.',
  'bad-keys': 'O serviço não reconheceu essas chaves. Confira a chave de acesso e a chave secreta.',
  'bucket-not-found': 'Não existe um bucket com esse nome nessa conta. Confira o nome.',
  'no-permission': 'As chaves não têm permissão nesse bucket. Confira o nome do bucket e se elas podem ler, gravar e apagar.',
  'wrong-region': 'O serviço usa outra região. Copie a que aparece no painel dele.',
  unreachable: 'Não consegui chegar a esse endereço. Confira a internet e o endereço.',
  'folder-missing': 'Escolha uma pasta.',
  'folder-incomplete': 'Cole o caminho completo, começando por / ou pela letra do disco.',
  'folder-not-found': 'Essa pasta não existe no computador onde o Revy Agents roda.',
  'folder-is-file': 'Esse caminho é de um arquivo. Escolha uma pasta.',
  'folder-not-writable': 'Não consigo gravar nessa pasta. Libere a escrita ou escolha outra.',
  'folder-inside-revy': 'Essa pasta é do próprio Revy Agents. Escolha uma fora dela.',
  'folder-bad-character': 'O caminho tem um símbolo que não consigo salvar. Mude o nome da pasta ou escolha outra.',
  other: 'Não consegui trocar o lugar do backup. Tente de novo daqui a pouco.',
};
// Where the tab's links lead: how to turn the cloud on, and how to change the folder in Docker.
export const GUIDES = {
  cloud: { pt: 'docs/backup.md', en: 'docs/en/backup.md' },
  docker: { pt: 'docs/backup.md#trocar-a-pasta-no-docker', en: 'docs/en/backup.md#change-the-folder-in-docker' },
};
export const backupGuides = (language) => ({ cloud: guideAddress(GUIDES.cloud, language), docker: guideAddress(GUIDES.docker, language) });

const sentence = ({ code, status }) => (code === 'other' && status ? `O serviço recusou o teste (erro ${status}). Tente de novo daqui a pouco.` : REFUSALS[code]);

// { status, body }. `prove(password)` is true with the right one and throws after too many wrong: it comes before anything else, so a wrong
// password never reaches the cloud service.
export async function writeBackup(path, { senha, ...data }, { prove, ...options }) {
  if (path === '/api/backup/run') return { status: 200, body: startBackup(options) };
  if (prove(senha) !== true) throw erro(403, 'A senha não confere.');
  if (path === '/api/backup/key') return { status: 200, body: { key: readKey(options) } };
  try { return { status: 200, body: await changeDestination({ ...options, change: data }) }; } catch (e) {
    if (!Object.hasOwn(REFUSALS, e.code ?? '')) throw e;
    return { status: 400, body: { erro: sentence(e), code: e.code, ...(e.status && { status: e.status }) } };
  }
}
