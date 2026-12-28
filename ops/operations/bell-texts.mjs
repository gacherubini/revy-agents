// What the owner reads in the dashboard bell when something of the engine fails: one plain sentence that says what stopped, with no
// command, file or internal name. The alert channel (alert.mjs) keeps the technical text. Each function returns alertar()'s `bell`:
// { key, title, lines }. `key` is what rings at most once a day. English in site/server/language-en.mjs.
import { lerCrons } from "../approval/crons.mjs";
import { tx } from "../common/text.mjs";

const bell = (key, title, more) => ({ key, title, lines: more ? [title, more] : [title] });

// ---------- timer.mjs ----------
const cleanup = () => tx("A limpeza automática de dados antigos parou.");
const approvals = () => tx("Os avisos de pedidos de aprovação pararam de sair.");
const reviews = () => tx("O envio das revisões de código parou.");
const STEPS = {
  sincronizar: () => tx("As instruções dos agentes pararam de se atualizar."),
  permissoes: () => tx("As permissões dos agentes pararam de se atualizar."),
  historico: () => tx("As conversas do Telegram pararam de chegar ao painel."),
  sessoes: cleanup, "esteira-limpeza": cleanup, "whatsapp-pessoal-limpar": cleanup, limpeza: cleanup,
  expirar: approvals, "avisar-propostas": approvals, vencidos: approvals,
  tarefas: () => tx("As tarefas automáticas pararam de rodar."),
  sync: () => tx("O histórico dos arquivos parou de ser salvo."),
  busca: () => tx("A busca parou de se atualizar."),
  "suite-noturna": () => tx("A conferência dos testes da noite parou."),
  "whatsapp-pessoal": () => tx("O WhatsApp pessoal parou de funcionar."),
  prospeccao: () => tx("A Prospecção parou de funcionar."),
  backup: () => tx("O backup automático parou de rodar."),
  retomar: () => tx("As rotinas que esperavam uma resposta não continuaram."),
  delegacoes: () => tx("O acompanhamento dos pedidos entre agentes parou."),
  "coleta-fontes": () => tx("A leitura das fontes conectadas parou."),
  aprendizado: () => tx("O aprendizado dos agentes parou."),
  crons: () => tx("As rotinas e os lembretes pararam de rodar."),
  "rotinas-evento": () => tx("As rotinas que esperam um acontecimento pararam de rodar."),
  "reviews-enviar": reviews, "reviews-vigia": reviews,
};

const ROUTINE_FAILURES = {
  "passou do tempo e foi cortada": (name) => tx`A rotina "${name}" passou do tempo e foi cortada. Ela não rodou de novo: veja se o que ela ia fazer ficou pronto.`,
  "consulta ao gateway falhou": (name) => tx`A rotina "${name}" não terminou, porque o agente parou de responder. Ela não rodou de novo: veja se o que ela ia fazer ficou pronto.`,
  "horário inválido": (name) => tx`A rotina "${name}" não roda, porque o horário dela não é válido. Corrija na tela de Rotinas.`,
  "pessoa removida": (name) => tx`A rotina "${name}" não rodou, porque a pessoa dela não está mais cadastrada.`,
  "projeto não encontrado": (name) => tx`A rotina "${name}" não rodou, porque o projeto dela foi arquivado ou apagado.`,
  "conversa da rotina não abriu": (name) => tx`A rotina "${name}" não rodou, porque a conversa dela não abriu.`,
  "entrega falhou": (name) => tx`A rotina "${name}" rodou, mas o resultado não foi entregue.`,
  "lembrete entregue não saiu da lista": (name) => tx`O lembrete "${name}" foi enviado, mas não saiu da lista e pode repetir.`,
  "aviso da rotina falhou": (name) => tx`A rotina "${name}" deixou uma pergunta para você, e não consegui mandar.`,
};

function routineName(raiz, id) {
  try {
    const c = lerCrons(raiz).find((x) => x.id === id);
    return String(c?.nome || c?.pedido || "").replace(/\s+/g, " ").trim().slice(0, 80);
  } catch {
    return "";
  }
}

// An alert of the run ({ tipo, detalhe }), whose fixed text timer.mjs and git-sync.mjs write.
export function bellForTimer({ tipo, detalhe }, raiz) {
  if (tipo === "segredo") {
    const file = detalhe.split(": linha ")[0];
    return bell(`secret:${file}`, tx`Encontrei o que parece ser uma senha no arquivo ${file}.`, tx("O arquivo ficou fora do histórico. Tire a senha dele para salvar."));
  }
  if (tipo === "sem-push") return bell("no-push", tx("Os arquivos pararam de ser copiados para o GitHub."), tx("Eles continuam salvos aqui, e sigo tentando."));
  if (tipo === "conflito") return bell("conflict", tx("Os arquivos daqui e os do GitHub ficaram diferentes, e não consegui juntar."), tx("Alguém precisa escolher qual versão fica."));
  const routine = /^cron (\S+): (.*)$/.exec(detalhe);
  if (routine) {
    const [, id, cause] = routine, name = routineName(raiz, id);
    if (!name) return bell(`routine:${id}`, tx("Uma rotina falhou. Veja qual na tela de Rotinas."));
    return { key: `routine:${id}`, title: name, lines: [ROUTINE_FAILURES[cause]?.(name) ?? tx`A rotina "${name}" falhou.`] };
  }
  const task = /^tarefa (\S+) \(/.exec(detalhe)?.[1];
  if (task) return bell(`task:${task}`, tx`A tarefa "${task}" falhou.`);
  const step = detalhe.split(": ")[0], sentence = Object.hasOwn(STEPS, step) ? STEPS[step] : null;
  // Steps that stop the same thing for the person ring once: the key is the sentence.
  const title = sentence?.() ?? tx("Uma parte do Revy Agents parou de funcionar.");
  return bell(`step:${title}`, title, tx("O Revy Agents continua tentando sozinho."));
}

// ---------- watchdog.mjs ----------
// [when it breaks (and what that means), when it is back]. Without the first, the watchdog's own sentence is already plain.
const PROBLEMS = {
  banco: [() => [tx("O banco de dados está fora do ar."), tx("Conversas e aprovações não abrem até ele voltar.")], () => tx("O banco de dados voltou.")],
  "banco:migracao": [() => [tx("O banco de dados não terminou de atualizar."), tx("Conversas e aprovações não abrem até ele voltar.")], () => tx("O banco de dados terminou de atualizar.")],
  gateway: [() => [tx("Os agentes pararam de responder.")], () => tx("Os agentes voltaram a responder.")],
  "gateway:nao-pronto": [() => [tx("Os agentes ligaram, mas ainda não respondem.")], () => tx("Os agentes já respondem.")],
  "gateway:agente-travado": [() => [tx("Um agente travou e está recusando conversas.")], () => tx("O agente que tinha travado voltou a responder.")],
  "gateway:*": [() => [tx("Um canal de mensagens dos agentes está com problema.")], () => tx("O canal de mensagens dos agentes voltou.")],
  timer: [() => [tx("As rotinas e os lembretes estão parados.")], () => tx("As rotinas e os lembretes voltaram a rodar.")],
  "timer-lento": [() => [tx("As atualizações automáticas estão paradas."), tx("A busca e o histórico dos arquivos podem estar desatualizados.")], () => tx("As atualizações automáticas voltaram.")],
  backup: [null, () => tx("O backup voltou a funcionar.")],
  disk: [null, () => tx("O disco tem espaço livre de novo.")],
  "provedor:*": [() => [tx("O modelo de IA dos agentes está com problema."), tx("Confira a chave e o saldo da conta dele.")], () => tx("O modelo de IA dos agentes voltou a funcionar.")],
  "provedor:piso": [() => [tx("O saldo do modelo de IA está baixo."), tx("Coloque mais saldo para os agentes não pararem.")], () => tx("O saldo do modelo de IA voltou ao normal.")],
  "cliente:*": [() => [tx("As configurações do Revy Agents têm um erro."), tx("Enquanto isso, a parte com erro usa o padrão.")], () => tx("As configurações do Revy Agents foram corrigidas.")],
};
const problemTexts = (chave) => PROBLEMS[chave] ?? (/^provedor:.*:piso$/.test(chave) ? PROBLEMS["provedor:piso"] : PROBLEMS[`${chave.split(":")[0]}:*`]);

// `true` leaves the bell with the alert's own text.
export function bellForProblem({ chave }) {
  const broken = problemTexts(chave)?.[0];
  return broken ? bell(`vigia:${chave}`, ...broken()) : true;
}
export const bellForReturn = (chave) => bell(`vigia:${chave}:voltou`, problemTexts(chave)?.[1]() ?? tx("Um problema que avisei antes foi resolvido."));

// ---------- backup.mjs ----------
export const bellForBackup = {
  nightly: () => bell("backup", tx("O backup de hoje falhou."), tx("Ele tenta de novo sozinho. Até lá, o que mudou hoje está sem cópia.")),
  cloud: () => bell("backup-nuvem", tx("A cópia do backup na nuvem falhou."), tx("O backup de hoje existe só no computador onde o Revy Agents roda.")),
};
