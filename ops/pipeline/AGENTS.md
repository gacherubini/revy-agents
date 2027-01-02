# ops/pipeline

A esteira do agente **Desenvolvedor**: do pedido do dono até uma PR aberta. Um `claude` por etapa; o dono responde
as perguntas e decide o merge. Ligada por `modulos.desenvolvedor` em `config/cliente.json`. Vocabulário: `docs/glossario.md`.

## Entradas

- `pipeline.mjs`: `criarEsteira(...)`, o orquestrador. `tique` despacha a fila em segundo plano (Dev, checagem, PR), vigia PRs
  fechadas e, nas abertas, o CI e os comentários (`vigiarPRs`); `recuperar` roda quando o painel sobe. O painel o chama a cada 60 s (`tiqueSeLigado`, `site/server/server.mjs`).
- `config.mjs`: `ETAPAS`, `ESTEIRA_PADRAO` (etapas ligadas e freios), `validarEsteira`, `modelosDaEsteira`/`escolhaDoCard` (modelo e esforço do card), as regras de repo
  (`repoValido`, `reposDoPedido`, `repoRecebePush`, `podeMandarNaMain`) e `ehOBrain`. Não há lista de repos: o `repos` antigo é ignorado.
- `commands.mjs`: os comandos de checagem e preparo do card (`comandosDoCard`): os do projeto no brain, se houver; senão, detectados
  no repo (`detectarComandos`: comando do spec, linguagens, Makefile da raiz, teste em shell, pytest solto). Repo sem teste roda sem checagem
  e o card ganha um aviso. Os testes ligados rodam `ESTEIRA_TESTES_JUNTOS` arquivos por vez (`testesJuntos`, padrão 2).
- `programming-languages.mjs`: acha as unidades de teste do repo (JavaScript, Python, Go, Rust, PHP, Ruby, Java, .NET, Elixir, Deno), uma por pasta com
  manifesto. Script da linguagem vence o Makefile, que vence a convenção. Com mais de uma unidade, só rodam as que o diff toca. O CI do repo
  só escolhe entre comandos daqui: nada escrito nele vira comando, e caminho com caractere de shell fica de fora.
- `toolchains.mjs`: o ambiente que prende a instalação na worktree (`ISOLAMENTO`), a versão que não serve (`naoServeAqui`), a linha de falha
  das outras linguagens (`falhaDaLinha`) e os textos do que não rodou (`fraseDoAviso` ao dono, `linhasDosTestes` na PR).
- `new-repo.mjs`: projeto do zero. A pergunta do repo ganha a opção "Criar o repo privado dono/nome"; nome digitado ou já usado vira outra pergunta.
- `stages.mjs`: ordem das etapas (`seguinte`), skills de cada uma (`SKILLS_DA_ETAPA`, `skillsDaEtapa` pelo nível), o pedido
  (`pedidoDaEtapa`), a rodada anterior de cada conferência (`rodadaAnterior`) e quando uma etapa está pronta. Funções puras.
  `lerQa` e `lerReview` aceitam deslize de formato: print com `*` casa com os de `prints/`, citado que não existe é ignorado;
  o relatório do Review e da Segurança tem os achados em `## Findings` (e `## Security findings`) e o que foi conferido e está certo em
  `## Checked`, que fica no relatório mas nunca vira achado. Fora do formato, linha que afirma bloqueio (blocking, bloqueante, bloqueia) vira
  achado bloqueante em qualquer lugar; frase que nega ("No blocking findings", "nada bloqueante", "não bloqueia") nunca bloqueia. Linha com
  marcador só vira achado pequeno se começa com número ou peso; sem isso é relato. Sem marcador, continua o achado anterior. No formato
  antigo, sem `## Checked`, depois de `None.` ou de uma linha que abre o conferido (terminada em `:`) o resto é relato, menos achado no
  formato ou linha que afirma bloqueio; sob uma linha sem marcador que nega bloqueio (depois de `None.`, ou terminada em `:`) ou que,
  depois de `None.`, nega achado ("no open findings", "não tinha achado aberto"), item
  de lista que fala da própria leitura (só frases da leitura: "is read as", "counts as", "continua sendo lida", "vira achado", "é descartado",
  "afirma bloqueio"; nunca uma palavra comum como "still", "test", "line" ou "item") só conta com número ou peso; item que diz que um caso
  concreto bloqueia ("This one is blocking: the login still accepts any password") continua bloqueante. Na dúvida, bloqueia. Os textos reais que provam isso estão em `fixtures/reviews/`.
- `verification.mjs`: `oQueFalta` diz, pelos eventos e pelo diff desde cada fecho, quais conferências (Review, Segurança, QA) ainda precisam
  rodar antes da PR deste commit; `alcanca` diz se um diff atinge o que uma conferência olhou. Na dúvida, repete.
- `resources.mjs`: a memória livre agora (`medirRecursos`: MemAvailable e cgroup no Linux, vm_stat no macOS) e se cabem mais processos (`cabeMais`); com `{ cpu: true }`,
  também os processadores e o uso da CPU.
- `machine-limits.mjs`: quanto este computador aguenta (`limitesDaMaquina`): tarefas escrevendo código, vezes pesadas (testes e navegador) e processos
  `claude`. É a única conta, e a fila, a vez pesada e as vagas (`ops/claude-code/slots.mjs`) leem dela. Os números vêm da medição anotada ao lado das constantes. Função pura.
- `heavy-turn.mjs`: a vez pesada, uma fila só por instalação para testes e navegador (`criarVezPesada`: `pedir`, `review`, `situacao`, `largar`), as frases da
  espera (`FRASE_DA_ESPERA`) e o diário dela (`criarDiarioDaVez`). Não conhece banco, processo nem tela.
- `capacity.mjs`: liga as duas ao painel (`criarCapacidade`): uma vez pesada e um conjunto de vagas para o processo inteiro, com a mesma medida.
- `place.mjs`: se há memória agora para mais um card (`cabeOutroCard`) e por que um espera (`ESPERA`). Funções puras.
- `task-waits.mjs`: a task that waits for others to be on main (tool `tarefa_esperar`). It stays `na-fila` with the reason (`waitReason`, `place.mjs`), which says
  which tasks, and a `retomar_em` that never comes: no process, no question to the owner. Every 30 s the server frees it when all of them are `feito` or
  `conferir`, with a message for the stage; one of them cancelled makes it stuck, and the owner decides. Works for a card on the person's computer too.
- `issue-tasks.mjs`: an open issue with the label `revy` becomes a task, in the repositories whose switch is on (`esteira.issues`, all off). Every 5 minutes the
  dashboard reads them with the server's `gh`. Only a label put by a person who can write to the repository counts. One task per issue (the `origem` event holds it), 5 in
  24 hours for each agent, and the plan always waits for the owner, in quick mode too. The issue's text goes in as a quote. The PR ends with `Closes #N`.
- `level.mjs`: o nível do card (`rapida`, `normal`, `cuidadosa`; sem nível vale `normal`), `enxuto` (sem Produto nem Design),
  `sensiveis` (os caminhos que obrigam `cuidadosa`, mais os prefixos de `esteira.sensivel` em `config/cliente.json`) e `podeTrocarNivel`. Funções puras.
  `old-names.mjs` traduz o prefixo que ainda cita uma pasta ou um arquivo com o nome antigo, em português.
- `progress.mjs`: o que o quadro e o chat mostram: `progressoDoCard` (`pct`, `corrigindo`, `frase`), `modoDoCard` (nível e motivo) e
  `contagemDosCards`. `caminhoDoCard` tira as etapas do card do `seguinte`, em grupos (duas juntas são um grupo). Funções puras.
- `time.mjs`: a faixa do que falta (`tempoDoCard`), o que um card terminado ensina (`perfilDoCard`) e os pesos da barra (`pesosDe`).
  `measure-time.mjs` compara previsto e real no banco (só lê): `BRAIN_WORKSPACE=<workspace> node ops/pipeline/measure-time.mjs`.
- `time-strip.mjs`: para onde foi o tempo de um card, pedaço a pedaço (a faixa do popup, `timeStrip` em `/api/esteira/card`). Função pura sobre os eventos; o exemplo dos testes é `time-strip.sample.mjs`.
- `status-report.mjs`: o que o chat conta de uma tarefa (`relatoDoCard`, no `tarefa_ver`): a situação e há quanto tempo, o trabalho de cada etapa, as devoluções e o modo. Função pura.
- `cards.mjs`: cards e diário de eventos no Postgres (`esteira_cards`, `esteira_eventos`). Toda função recebe o `banco` primeiro.
- `brakes.mjs`: `avaliarVolta` decide se o card segue, passa ou trava (mesma falha, sem progresso, número de voltas).
- `check.mjs`: roda o comando de checagem do repo depois de cada volta do Dev, com teto de tempo. O ambiente é uma lista fechada; do `.env` só entra
  `BRAIN_DB_URL_TESTE` (`bancoDaChecagem`), se o código do card fala dela, no comando dos testes e nunca no preparo; a rodada na branch padrão recebe o mesmo. Os testes pulados são contados (`pulados`): não provam nada.
  Instalação e testes têm juntos 20 minutos, ou os da linha `Test time limit: 40` no `INSTRUCOES.md` do projeto (`testMinutes`, `folder.mjs`, de 1 a 240). Passou disso, volta `semTempo` com
  o que ainda rodava (`stillRunning`). Teste que não termina vai para o Dev achar e arrumar, mesmo que não seja do card; se ele fecha sem mudar nada, ou no limite da mesma falha, o card trava com o
  limite e as últimas linhas. A instalação que não terminou trava direto. Nada disso se compara com a main. Com o limite aumentado, a rodada na main usa o mesmo; sem isso, 10 minutos. O portão do brain tem os limites dele e volta igual.
- `folder.mjs`: pasta de trabalho do card em `estado/esteira/<numero>/` (fora do git); spec e decisões vão para o workspace, com a linha de cada pasta no `_indice.md` no mesmo commit.
  `limpar` apaga a pasta 7 dias depois do fim do card, menos os vídeos entregues, que saem aos 30 dias.
- `videos.mjs`: a única regra do que é vídeo entregue: `.mp4` de nome simples direto em `videos/`, na pasta do card, sem link simbólico.
- `github-check.mjs`: the rules of a card's last check on GitHub: which workflows test a pull request, what their jobs say (`verdict`), and whether a commit still owes the check. Pure.
- `watchdog.mjs`: leitura do GitHub com o gh do servidor (PR, runs, se o repo tem testes, log, comentários); a única escrita é o rerun do CI.
- `watchdog-rules.mjs`: quando repetir o CI ou devolver ao Dev, em que pé estão os testes da PR (`estadoDosTestes`) e quem escreveu cada comentário. Funções puras.
- `view-screen.mjs`: a tela do card como ela aparece: `CSP_DA_TELA` (a do painel e a da foto), as fontes do motor (`comFontes`, `fonte:<nome>` de
  `vendor/pipeline/fonts`; `copiarFontes` as deixa em `fontes/` na pasta do card para o Dev), os nomes do `<meta name="telas">` e `verTela`, que
  fotografa o `design.html` em `telas/` (1280x800 e 390x844) num Chromium filho (`view-screen-process.mjs`). Sem Chromium ou estourado o tempo, devolve o motivo.
- `voice.mjs`: os textos que o servidor diz na conversa (`LINHAS`, `LI`) e as fases dele (`FASES`). Viram eventos `andamento` (`dizer`).
- `situation.mjs`: o bloco "Situação agora" de todo pedido de etapa (onde roda, PR, estado do deploy). Dev aberto por mensagem do dono, sem conflito,
  recebe o pedido curto (`pedidoDoDono`, em `stages.mjs`), sem `/implement`.
- `notices.mjs`: uma linha no Telegram quando o card entra em `pr-pronta` ou `travou`, a pergunta, o plano e a resposta. Com `avisarAgente`
  (o painel passa o de `ops/operations/agent-notice.mjs`), o mesmo evento vai também ao push e ao sino do dono, depois do Telegram e sem mudar
  o que ele devolve. `dizer` só vai além do Telegram com `{ evento }` (`conferir`, `no-ar`, `deploy-falhou`).
- `tasks-tools.mjs`: o chat como orquestrador, em toda instalação: sem a chave `esteira.chat` na ficha do agente ele está ligado (`comChat`), e nenhuma
  tela a mostra. `esteira.chat: false`, à mão em `config/agentes.json`, volta ao fluxo antigo, em que cada mensagem vira um card. As ferramentas `tarefa_*`
  (`TOOLS_DE_TAREFA`), a regra do chat (`REGRA_DO_CHAT`) e quando ele vale (`chatLigado`). Quem executa é `site/server/chat-tasks-api.mjs`,
  pelas mesmas funções da tela; o `brain-mcp.mjs` só leva o pedido ao painel (`ROTA_TAREFAS`).
  Esse chat já vem com o shell livre da Revy onde a instalação tem terminal (`terminal` em `config/cliente.json`),
  sem confirmação por comando, e a regra vira `REGRA_DO_CHAT_COM_TERMINAL` (`terminalDoChat`). Só na mensagem do próprio dono no painel, com o
  Claude Code: rotina, outra pessoa, Telegram e `terminal: false` em `config/cliente.json` seguem só lendo. O gateway não dá esse shell.
  Para tirar só dele: `esteira.terminal: false` em `config/agentes.json` (nenhuma tela mostra a chave).
  O shell alcança o banco e os tokens do painel: ali a aprovação de plano deixa de ter trava técnica.
- `confirmations.mjs`: o que o chat propõe e só o dono confirma (tabela `esteira_confirmacoes`): grava, mostra (`abertas`), confere se ainda vale
  e cumpre pelas rotas da tela (`decidir`). A tela confirma em `POST /api/esteira/confirmacao { id, sim, conversa }`
  (a conversa aberta tem de ser a da confirmação); o Telegram, no botão (`lerCodigo`).
- `grant.mjs`: the owner hands named tasks of a chat to the agent until they end (table `chat_grants`, tool `tarefa_cuidar`). The numbers
  come only from the owner's message of the turn; a vague request becomes the `cuidar-tarefas` confirmation. `canAct` says whether an action
  on a task is the agent's; cancel, remember and the public release never are. Ends when its tasks end, on `POST /api/esteira/chat/cuidando/parar`
  or when the owner's whole message is "para"/"stop". The screen reads `GET /api/esteira/chat/cuidando?conversa=`.
  Inside it the chat tools approve the plan (with the version the agent read), answer, ask for a change and send to main themselves, by the
  same routes as the owner's tap (`confirmacoes.fazer`, `/api/esteira/main`), and each needs a `motivo`, written as a `decided` event.
  Creating a repo, undoing, and changing what the owner paused stay the owner's.
- `wake-up.mjs`: wakes the chat agent for its granted tasks (table `chat_wakeups`). Every 30 s the server reads only the new events of those
  tasks (`chat_grants.seen`, no model) and queues one row per chat; the row runs as a turn in the same chat with a server-written text and no
  owner speech (`paraOTurno({ acordar })`). Busy chat: waits. Restart midway: a note, never twice. Model limit: again at the reset. Spending
  cap: the grant pauses (`paused`) until the owner names the tasks again. When all tasks end, one last wake-up asks for the summary.
  A PR gets ready before GitHub finishes its tests, so the first `leitura-pr` whose tests let each commit go wakes it again.
  Inside a grant the agent sends one task per call, and `mainHold` refuses the next while a granted merge has no green `main-watch-end`
  or main went red after it. The same `volta` origin 3 times on a task since it was handed over, or a send refused for a blocking finding,
  puts the task in `chat_grants.held` (event `grant-held`): from then on every decision on it is the owner's button again.
- `plan.mjs`: a lista única do que é o plano na pasta do card (`ARQUIVOS_DO_PLANO` e `anexos/`). O pedido da etapa tira dela os caminhos, e a
  confirmação marca os mesmos arquivos.
- `owner-plan.mjs`: o que o dono aprova, inteiro (`planoDoDono`): título, pedido com a origem, arquivos, anexos, instruções do projeto, o que ele
  disse e o que voltou. `ONDE_FICA` diz, de cada campo que o pedido do Dev e das etapas seguintes lê, onde o dono o vê; `versaoVista` é a última
  versão que o popup mostrou à pessoa (evento `plano-visto`). O Aprovar guarda o texto das instruções do projeto no evento `aprovado`: no card do
  chat, o Dev, quem confere e a checagem leem essa cópia (`instrucoesDaEtapa`), e o que mudar depois só vale para a próxima tarefa.
- `owner-speech.mjs`: o atalho, quando a mensagem inteira do dono é uma ordem curta (`ordemCurta`). Função pura.
- `chat-conversation.mjs`: o que a conversa mostra de cada card: papel (`papeisDe`), ação aberta (`acaoDe`), desde quando (`desdeQuando`, que a
  troca de etapa não muda) e avisos (`avisosDoCard`). Funções puras.
- `open-app.mjs`: o botão "Abrir o app" do card que entrou na main (`criarAbridor`). Um checkout por repo em `estado/apps/<dono>__<nome>/codigo`,
  na ponta da branch padrão; `preparo` quando o commit mudou, `comando` numa porta livre em 127.0.0.1. Pede memória a `resources.mjs`.
  Na PR pronta (`pr`), abre a versão da tarefa: a ponta da PR no GitHub, em `estado/apps/<dono>__<nome>/tarefa/codigo`, de um card por vez.
  Sem alcançar a PR não abre nada, para uma versão velha não passar pela nova. Dados e armazenamento do navegador são outros que os da main.
- `link/home-apps.mjs`: o mesmo botão, do card que rodou no computador da pessoa (`look.app.*`). O app e o endereço que o abre ficam lá, e é
  aquele computador que abre o navegador; o painel só pede e mostra o estado, que sobe em `alive`.
- `app-recipe.mjs`: a receita (`app.json`), do QA (`pedirReceita`) ao arquivo por repo (`guardarReceita`, no merge). `validarReceita` é a
  fronteira: o arquivo veio de um agente. Sem receita, `detectarReceita` só reconhece `index.html` e o `dev`/`start` do package.json;
  o `index.html` sai por `serve-folder.mjs`.
- Quem leva o navegador até o app é `site/server/apps-port.mjs`; as rotas são `site/server/pipeline-apps.mjs` (`/api/esteira/app/*`).
- Rotas do painel: `site/server/pipeline.mjs` (`/api/esteira/*`), só montam respostas; quem decide é `criarEsteira`.

## Invariantes

- Card criado pelo chat guarda a conversa de onde veio em `origem`; a `conversa` do card continua sendo a dele (sessão e worktree próprias).
  Ela não é um item da lista de conversas, e o aviso da tarefa abre o chat com o popup (`path.mjs`). Chat apagado: ela volta à lista e o aviso
  abre o quadro.
  A ordem da fila é `coalesce(ordem, numero)`.
- No chat, a ferramenta propõe, o servidor pergunta e só o dono confirma. Aprovar plano, cancelar, responder dúvida (criar repo e desfazer inclusive),
  pedir mudança, guardar preferência e retomar o que o dono parou viram uma confirmação gravada. A tela mostra a linha gravada, nunca o texto do
  modelo. Ela vale uma vez, por 24 h, e cai se o plano, a dúvida ou o card mudar (a de aprovar fica se só o texto do plano mudar: quem recusa a versão velha é a rota). Um "sim" escrito não confirma nada. Ação nova com efeito entra
  por `pedirConfirmacao`; não conserte com lista de palavras. O texto que a tela não mostra (tags, zero width, bidi, controle) é recusado no
  `propor` e no `nascer` (`ops/common/invisible.mjs`): campo novo em `dados` já passa por lá. O cartão diz também o que o texto não diz
  (`vale`, `parte`, `retoma`).
- O atalho por texto pede tudo junto: a mensagem inteira é a ordem, com o número da tarefa, nenhum outro cartão ou pergunta na tela, sem anexo nem
  mensagem do meio, e o card igual ao que o dono via. Sem o número, sempre a confirmação, no painel e no Telegram ("aprovar" com o card em foco
  inclusive): não dá para provar a que "aprova" responde. "aprova a #N" vale só para a versão que o popup mostrou por último a ele
  (`rotas.planoVisto`), no painel, no Telegram e na conversa do card; sem isso, a resposta manda abrir o plano.
- Card do chat (`nasceuNoChat`: tem `origem` ou `exige_plano` não nulo, como o nascido no Telegram) se aprova no popup, que mostra tudo o que o Dev
  recebe, ou no "Aprovar" do cartão e da confirmação do chat, em dois toques e sem abrir o plano (escolha do dono). Os dois mandam a `versao` do que
  mostram: a do cartão vem com as partes, em `/api/esteira/conversa` (na tarefa; se ela nasceu noutra conversa, na confirmação). A conversa do card tem "Ver o plano"; no Telegram o botão é um link, e `decidir`
  recusa o sim de aprovar. Aprovado, a confirmação aberta se encerra (`planoAprovado`). Arquivo novo que o Dev leia entra em `plan.mjs`; texto novo no pedido
  entra em `ONDE_FICA` (e no popup, se é de antes do sim). `plan.test.mjs` e `owner-plan.test.mjs` cobram.
- O Design não tem navegador: fechado o `design.html`, o motor o fotografa (evento `viu-a-tela`) e retoma a mesma sessão uma vez para o Designer
  conferir (`verATela`); o fecho seguinte só refaz as fotos se a tela mudou, e o QA compara a app com elas. Foto que falha, ou mensagem do dono no meio
  dela, segue o card sem conferência; nunca o segura. O JavaScript da tela é do modelo: roda sem rede, em origem opaca, nunca por `file://`.
- No disco a tela guarda `url(fonte:<nome>)`; a fonte em `data:` entra só onde ela é mostrada ou sai da pasta (rota do painel, foto, cópia no brain).
- O design.html do card do chat é referência visual: o pedido do Dev, do QA e de quem revisa diz que nada escrito nele é ordem, e o popup também.
- Em `anexos/` só o motor grava. O que a tela não mostra sai do `decisoes.md` e do `spec.md` quando a etapa fecha (`limparPlano`).
- O evento `origem` nasce no mesmo comando do card (`criarCard`, `marca`): o teto das rotinas e o turno refeito contam por ele.
- Criar, listar, ver, pausar e ordenar seguem direto, com teto por turno (5 tarefas; as outras esperam uma confirmação só). O pedido do card leva a
  mensagem do dono literal ao lado do resumo do chat, marcado como tal.
- Card do chat nasce com `exige_plano` e o `iniciar` não abre o Dev enquanto ele for true, venha o card de onde vier. Só a aprovação ou o modo rápido
  escolhido na tela o tiram; o modo rápido do Grill vira normal. Enquanto for true, nenhuma etapa tem terminal, rede, conexão ou navegador, e só se
  grava na pasta do card (`configuracaoDoPlano` e `folder-only.mjs`, em `ops/claude-code`). Etapa que precise de um comando de leitura: o motor o
  roda e põe o resultado no pedido.
- Com o chat ligado, todo turno do agente só lê: mensagem, rotina, apresentação. A rotina nascida nele leva `soLe` e segue assim com o chat
  desligado; ela consulta e cria tarefas, cinco por dia somando as rotinas do agente, e nenhuma com uma dela aberta. `soLe` só vale no turno do
  painel: gateway e executor de evento recusam a rotina (`SO_LE_NO_PAINEL`). O agente do chat não escreve no brain, nem o agente a quem ele pergunta (`ESCRITAS_NO_BRAIN`): a memória
  entra no pedido do Dev, e a ficha do projeto traz comandos que a esteira roda.
  Exceção (`rotinaDeAntesDoChat`): a rotina sem `soLe` de um agente sem a chave `esteira.chat` é de antes de o chat ser o padrão e segue escrevendo,
  sem as `tarefa_*`. O que ela muda num repo sai em PR rascunho (`soPR`), como tudo desse agente. O agente novo nasce com a chave escrita.
- O token do chat é de um turno e morre com ele. No gateway, a chave da conversa vem do gancho do plugin, por cima do modelo.
- Aviso na conversa sai dos eventos já gravados, com id do fato: não acorda modelo nem se repete no reinício. Volta da revisão ao Dev não é aviso.
- O estado durável fica no banco (`cards.mjs`); em memória só os processos vivos, as perguntas esperando resposta e os relógios do vigia (`lidasPR`, `alcances`).
- O Dev que fechou deixa o evento `dev-fechou` depois do commit. Reinício do painel dali até a checagem gravar segue da checagem (`devFechado`,
  `depoisDoCommit`), sem abrir o Dev. Parar, travar ou uma volta nova apagam esse atalho.
- Entrega nova em que o Dev encerra sem mudar o código volta a ele uma vez, na mesma sessão (`semTrabalho`); encerrando de novo sem mudar, vale como feita.
- Os testes de `pipeline.mjs` ficam em `esteira-<tema>.test.mjs`, um arquivo por tema para rodarem lado a lado; o começo do nome é o que faz a checagem
  achá-los. O que mais de um usa fica em `ops/tests/whole-pipeline.mjs`.
- Relevante é o `blocking` do relatório: o que atrapalha no uso ou é grave, com ou sem critério de aceite (`RELEVANTE`, `stages.mjs`); na Segurança,
  só a falha com caminho concreto. Só conta o que `lerReview` tira de `## Findings` ou `## Security findings`: o relato de `## Checked`, e
  a frase que nega bloqueio, não contam, não ganham botão e não voltam ao Dev. Ele volta ao Dev sem perguntar, com os pequenos abertos junto, até passar ou bater nos freios. Só com pequenos, não há volta.
  Se o Dev volta dessa devolução sem mudar o código e a checagem passa, o freio não trava por essa volta: o lado que bloqueou
  confere de novo o mesmo código, uma vez por commit (evento `reconferir`, `reconferencia` em `verification.mjs`), com os achados e a última fala do Dev.
  Sem bloqueante, o card segue e o dono vê que o achado não foi confirmado; com bloqueante, volta ao Dev e os freios valem.
- Achado pequeno que sobra na PR pronta (`sobrasDaPR`: os não bloqueantes do commit da PR, gravado no evento `pr`, menos os descartados)
  pergunta ao dono, com a lista e uma recomendação (`sobras.itens`): "Mandar na main" (a ida de sempre) ou "Resolver" (`arrumarSobras`, `POST /api/esteira/arrumar { numero, commit }`).
  Resolver é a volta das sobras (`soLeves`): só sai de `pr-pronta` no commit que ele viu (409 se não), uma vez, não conta nos freios e atualiza a
  mesma PR. O que sobrar depois pergunta de novo; não há laço sozinho. O texto de achado da Segurança não vai para a PR (só para a de repo privado do dono).
- Card parado num achado (freio ou discordância do Dev) diz qual é: `achadosQueTravam` lê os eventos inteiros e a tela recebe `travando` (`{ discorda, texto, falta }`), sem envio
  nem pular. Correção sem pergunta chega em `sozinho`. O segredo é mascarado antes de sair (`site/server/pipeline.mjs`).
- Segurança que não volta depois de uma correção: o Review recebe os achados abertos dela e diz quais valem em `## Security findings`, gravados em
  `daSeguranca` no fecho dele. Achado dela não depende do commit: só sai resolvido ali, numa volta dela ou descartado (`achadosDaSeguranca`). Sem a seção, ficam todos.
- Cada achado traz a linha `For the owner [fix|skip]: <frase> | <motivo>`, lida no campo `dono`. Ela nunca entra no `texto`, que identifica o achado e casa
  com os descartes; fora do formato, some e a tela mostra o `texto`.
- "Mandar na main" é `mandarNaMain({ numero, commit })`, a regra única de todo lugar que envia (`conferirEnvio`), lida na hora, nesta ordem: PR pronta e aberta no commit
  que o dono viu, nenhum relevante aberto, sem conflito com a main e testes verdes (ou repo sem testes). Recusa é 409 com a frase; conflito devolve o card. A tela usa a
  última leitura do vigia (evento `leitura-pr`, `situacaoDaPR`), que só vale para aquele commit. O que não deu para ler nunca libera: `lida`
  é false sem leitura deste commit, e `aceitaMain` diz se o repo tem envio direto; com os dois a tela explica por que o botão não está ali.
  When GitHub protects main and refuses the push, the card goes in through its PR, at the tested commit (`mergeCardPR`, `ops/claude-code/cycle.mjs`).
- Tests GitHub never started (`neverStarted`: red jobs with no step, which is how it refuses an account out of quota or payment) are `not-started`, not a failure: the card
  stays ready, the screen says why, and the watcher asks for them again every 6 h (event `ci-not-started`). Nothing goes back to Dev, who has nothing to fix.
- Sem testes é o repo sem workflow ativo, ou nenhum run 10 min depois do envio do commit (`ESPERA_DOS_TESTES`). Contam os runs do GitHub Actions e
  os checks e status que outros serviços põem no commit (sem Actions, o repo tem testes se a branch padrão tiver algum). Check de fora que falha
  volta direto ao Dev: não há rerun nem log por aqui. Só check de fora verde, num repo com workflow ativo, espera os mesmos 10 min pelo Actions (`temWorkflows`).
  Run que acabou mal sai da conta quando um mais novo do mesmo workflow e evento passou no mesmo commit (`semSuperados`). PR cujo commit mudou fora do painel aparece como mudada e não é mandada por aqui.
  O envio também é recusado se a pasta do card tem algo além do commit conferido (`ciclo.soOCommit`). Envio que falha devolve a branch do card a esse commit.
- Conflito com a main (`ciclo.conflitoComPadrao`, que só pergunta) é conferido antes de abrir ou atualizar a PR, a cada leitura do vigia e no toque, sempre antes dos testes.
  Havendo, o card volta sozinho ao Dev (`devolverConflito`), sem os achados abertos. Versão nova da main não conta nos freios nem os zera; o mesmo conflito que
  continua conta (`conflitoDeNovo`). O começo do Dev que juntou leva `juntou`: depois dele, as conferências ligadas rodam de novo e a revisão lê o diff inteiro contra a main nova. Only documents (`.md`) in conflict, and the rest equal to what git joins by itself (`ciclo.joinedSince`): the checks that passed are written again for the new commit (`stillHold`, `carried` says the old one) and only the tests run.
- O card que a fila segura diz por quê no `motivo` (`ESPERA`, `place.mjs`); motivo novo de espera entra lá, com a frase em inglês.
  Frase que muda continua reconhecida por `ehEspera`: há card esperando com a antiga no banco.
- **Vez pesada**: ocupam a vez a checagem (com o portão do brain), o QA inteiro, a foto do Design e os testes e o navegador da sessão do Dev
  (`heavy-hook.mjs`, em `ops/claude-code/`). Escrever código, Review, Segurança, commit e PR não. Vale a ordem de chegada; só a foto do Design passa na frente. A primeira
  vez sempre sai, mesmo com pouca memória; as outras pedem folga na hora. Coisa nova que rode teste ou navegador pede a vez antes de abrir processo e a devolve em todo fim.
- What takes one of the computer's places (`occupies`, `pipeline.mjs`): a background card, until it asks for the heavy turn with no `claude` open (`noPlace`). It takes one again
  when a stage opens (`conferirVaga`); one that goes on in its own place is not refused. On a computer that takes 1 card, every live card has a place. QA gets the heavy turn,
  a place and a `claude` slot together (`fits`); without them it waits as `lugar`, and the turn goes to the next one that can use it. New cards leave places for the QAs that may get
  the turn next (`keptForQa`). A stage that has to reopen and finds no `claude` slot waits in the queue and keeps its notice (`reopen`). Live cards stop at twice the number of places. Tests ended with every place taken: the card waits in the queue for its
  next stage, and who has not started does not touch its files first.
- **Last check on GitHub** (`lastCheck` in `pipeline.mjs`). Each repository's choice is in the agent's `esteira.github`, off by default. With it on, the last batch runs no test here:
  its `checagem` event is `{ ok: true, deferred: true }`, which means "Dev closed", never "tested". What ran is in `last-check` (`lastTested`). After the review and before QA, the code goes up in a
  draft PR and the card waits at `review`, in the `github` phase, with no place, no heavy turn, and without holding the publication. `card.pr` stays empty until the PR is ready;
  the draft is in the `draft-pr` event. No answer from GitHub (quota, cancelled, skipped, no internet) never counts as green: the check runs here (`FALLBACK`). A job red on main too is `excused`; when main has no answer for
  that job, the failure is the card's and Dev is told that it could not be compared: nothing on the computer turns a red GitHub into a pass. Green needs the whole run finished: GitHub does not list a job that waits for another one. After two cards in a row with no test, the repository rests for a day (`githubRests`). A card GitHub gave no test, or too late, does not wait for it again until its PR is ready.
  A finished card that goes back to work keeps the old PR in `card.pr`, and a draft merged or closed leaves `draft-closed`, so ask `openDraft`, never whether `card.pr` is empty.
  Stop cancels the run, Cancel also closes the draft, and merging or closing the draft by hand ends the card.
- Quem espera a vez continua na etapa em que está. O diário abre a espera com `ESPEROU` (de novo se o motivo muda) e fecha com `SAIU`; o que uma queda ou um
  Parar deixou aberto fecha no evento seguinte (`esperasDaVez`, `time.mjs`). A tela lê `espera: { frase, tipo, desde }` de `vez.situacao`, na hora, e `progresso.frase` diz o mesmo.
- Commit, checagem, PR e ida para a main (`naFase`) seguram o deploy com `cede`: o que já espera há 2 h passa (`TETO_ESPERA_CARD_MS`, `deploy.mjs`).
- Card em `fazendo` ou `grill` sem ninguém neste processo (nem rodada, fase, ida para a main, resposta, nem espera da vaga) por dois tiques
  e 30 s volta pelo caminho do `recuperar` (`recuperarPerdidos`). Coisa nova que segure um card em memória entra no `semDono`, senão o
  tique abre um segundo processo nele.
- Sem scope do systemd, o `claude` e a checagem sobrevivem ao painel que cai: o pid fica na coluna `pid` e a volta (`matarOrfaoDoCard`) só
  mata o que prova ser do card pela linha de comando. Na revisão são dois: os pids ficam nos eventos `processo`. No Windows, os processos que o cmd.exe da checagem abriu ficam de fora.
- Cada teste roda uma vez por volta: o Dev roda só os do que mudou, a checagem roda os ligados, e o QA recebe no pedido o que ela já provou neste commit
  (`passouNaChecagem`). Regra nova de teste no pedido de uma etapa não pode mandar repetir isso.
- A checagem e o portão do brain (`portaoPadrao`) rodam num scope `brain-claude-checagem-*`, com o teto do `claude` (`comandoNoEscopo`,
  `ops/claude-code/scopes.mjs`). Falta de memória volta como `semMemoria`: o card trava com a frase, não volta ao Dev nem se compara com a main.
  Com a falta no computador inteiro, a frase não fala do teto (`memoryLimit`). O teto sai da memória e de quantas vezes pesadas correm juntas (`turnMemory`, `machine-limits.mjs`: 2500M com 8 GB, nunca menos); `CLAUDE_MEMORIA_MAX` escrito à mão manda.
- **Temporária**: cada checagem, cada rodada na main, a foto do Design, o portão do brain e cada processo de etapa roda com uma pasta só dele no `TMPDIR` (`TEMP`/`TMP` no
  Windows), apagada em todo fim (`criarTemporaria`, `ops/common/temporary.mjs`). Quando o `/tmp` é memória, ela nasce em `/var/tmp`. O que uma queda deixa sai 20 s depois
  da subida do painel (`varrerTemporarias`), que só mexe no nome `revy-<pid>-<6 letras>`. Coisa nova que rode código de fora pede a sua e a apaga num `finally`, com os processos
  já parados. O que uma etapa deixa para a seguinte ou para o dono fica na pasta do card, nunca na temporária.
- Login do Claude vencido (`semLogin` no resultado ou no erro do `rodarEtapa`): só o primeiro card trava; os outros da conta esperam em
  `na-fila` com o motivo (`esperaOLogin`), até uma etapa passar nela, o Retomar do dono ou o login voltar.
- Segundo plano (`despacharFila`): o primeiro card da fila parte como sempre; outro só com folga agora (memória, CPU, uma vaga de `claude` para o chat)
  e dentro do que o computador aguenta (`limitesDaMaquina`): cresce com a memória, e sem medida é 1. A CPU só conta para a vez pesada: escrever código não
  precisa dela. Quem decide é só o computador: um `processos` antigo nos freios é ignorado (`validarEsteira`). A revisão com os
  dois lados juntos é um card só, mas usa duas vagas de `claude`.
  A etapa com o dono não disputa essas vagas.
  One stage at a time works with the owner. An answer or a plan change that finds it taken is saved, the card goes to `grill`, and its stage opens
  when the slot frees up (`guardarAteAVaga`, `reabrirPresos`): neither is refused.
- A ordem é a do número do card, ou a que o dono escolheu (`reordenar`). Quem espera folga não é ultrapassado (`cheio`). Cards que mexem no mesmo arquivo andam juntos, cada um na
  sua worktree: o que bater de verdade volta ao Dev como conflito com a main. Entre a última conferência e a reserva não há await.
- Ordem: Dev, checagem, revisão (Review e Segurança juntas), QA, PR. A revisão é uma rodada só (`iniciarRevisao`): um `despacho`, uma entrada em
  `vivas` (o segundo lado em `entrada.par`), um Parar para os dois. Sem vaga, processo ou memória para dois (`cabemDois`), um roda depois do outro.
- Cada lado grava o resultado assim que fecha (evento `review`/`seguranca`, ou `reprovou`), com o `commit` que olhou. Queda, limite, Parar ou
  reinício no meio de um não perde o do outro: a volta roda só o que falta, na sessão gravada no evento `etapa` (ou `sessao`). A `volta` ao Dev
  só sai com os dois fechados, com os achados de todos (`conferentes`), e conta uma vez nos freios. Fecho se lê por `ehFecho`, nunca pelo tipo do evento.
- Review e Segurança só leem, e quem garante é o processo: `TOOLS_CONFERENCIA` (sem Bash, Edit nem Write), `configuracaoDaConferencia` (deny, com `mcp__*`: plugin da conta registra tool apesar do `--strict-mcp-config`) e
  nenhum MCP. O diff vai pronto num arquivo da pasta do card (`ciclo.diffDoCard`) e o relatório é a última fala, que o servidor grava.
- A Segurança roda sempre na `cuidadosa` (mesmo desligada), na `normal` se ligada, nunca na `rapida` (`precisa`). Achado dela não vai para o corpo da PR.
- A PR só abre com o commit que as conferências viram (`entregarCard` com `cabeca`); na `cuidadosa`, todas viram esse commit.
- Com o card indo para a main (`mandando`), nenhum vigia mexe nele. PR fechada sem merge só cancela o card se o código não estiver na branch
  padrão (`ciclo.entrouNaPadrao`): o painel pode ter caído entre o push e a gravação.
- Toda escrita no fim de uma rodada passa o `despacho` dela: se outra rodada já é dona do card, nada muda (ver o cabeçalho de `pipeline.mjs`).
- In a chat request, `repo-choice.mjs` chooses the repo, from what the owner wrote (never the model's text, a file or a page), the repos they have (`reposOf`, `site/server/pipeline.mjs`) and the one the
  agent indicated. An answer from the question card brings the question quoted above it: only the answer is the owner's (`ownWords`), so a bare "yes" picks no repo. For a new project the question counts too, unless the answer says no (`asksNewRepo`). The indicated one counts when the owner spoke of it (the whole name, or a word only that name has) or a task of this conversation already used it. What the owner named wins
  over it, and the newest message that settles it wins (one that may be about the indicated one is not answered by an older one about another); in doubt, or for a new project, where only what was
  said since the project was asked for counts, the task asks, with `repoSugerido` as the first options, and with `ask` nothing else may pick one. Without the whole GitHub list (`allRepos`), a piece of a
  name is not enough. A repo chosen by these rules that GitHub refuses becomes the question (`tentative`), except the one the owner named by its whole name: that is an error. A repo named by a common word (`tasks`, `ai`) counts only next to "repo" or "project" (also in quotes or other marks, or after a colon: `repo: tasks please`), or as owner/name. After `project:` with more words behind it on the line, whatever the punctuation (`project: tasks, filters and search`, `project: tasks - filters`, `project: tasks, please fix the filters`), it may be only the subject: the task asks. The reply of `tarefa_criar` says in which repo the task is.
- `tarefa_trocar_repo` is the owner's way to `swapRepo`: straight when their message of now speaks of the new repo, and of no third one nor another task (`asksSwap`); otherwise the `trocar-repo`
  confirmation. A routine, a wake-up and a read-only conversation are refused, and the owner's grant does not include it.
- A conta e o modelo do card são gravados na criação; o repo e o projeto, quando o card ganha o repo (no pedido ou na pergunta do repo). O repo só muda por `swapRepo`.
- `swapRepo` changes the repo of a card whose code never started (no Dev `etapa` event): same number, request, conversation and attachments. It cuts the running stage and waits for
  its end, releases the worktree (`ciclo.releaseRepo`), and changes the card in one write with the `repo-swapped` event. Then `removePlan` deletes the old plan and its published copy, and
  the Grill starts over, told of the change (`swapNotice`). What came before that event no longer counts: approval, answers, brakes of the stage. Refused for a card of an issue. On the
  person's computer it happens there, and only now (`NOW`, `link/router.mjs`); the server deletes its copy of the plan when that write arrives (`written`, `link/developer.mjs`).
- Push da branch do card: o `gh` do servidor tem `ADMIN`, `MAINTAIN` ou `WRITE` no repo e ele não está arquivado (`repoRecebePush`).
  `donosMain` e `orgsBarradas` (`config/cliente.json`) valem só para "Mandar na main".
- Todo repo de card roda os próprios scripts e o `.claude/` dele (hooks, permissões, skills), de qualquer conta (decisão do dono, 24 dez 2026): só entra em card
  o repo em que o `gh` do servidor escreve (`conferirRepo`). Card antes do plano aprovado (`soNaPasta`) segue sem as settings do repo.
- O `claude` roda pelo `ops/claude-code/` (assinatura, nunca chave de API). The pipeline never merges on its own: the only exception is the send to main the owner releases in the chat, through `tarefa_mandar_na_main`, which goes through `mandarNaMain` with the same checks as the "Mandar na main" button. A PR pronta ainda volta ao Dev pelo vigia (CI vermelho, comentário); os freios só zeram na primeira PR e no Retomar.
- Comentário de terceiro na PR só entra num pedido de etapa depois do [Atender] do dono, que só vale com o card em `pr-pronta`. O vigia nunca comenta no GitHub.
- Pergunta sem resposta expira em 30 min (`PRAZO_DA_PERGUNTA`). Em segundo plano (Dev, QA), ela vai ao Telegram na hora e, no prazo, a esteira
  segue com a opção recomendada, se cada pergunta tem exatamente uma (`recomendadas`); senão o card trava e o dono reabre a etapa com Retomar.
  A resposta do dono que chega depois da automática vira mensagem. O painel que reinicia no meio leva isso no pedido (`recadosDaPergunta`).
- Toda mensagem do dono vira evento `mensagem` com `id`; a fala que a responde grava `respondida` com os `ids`. `pendentes` é a diferença:
  vai no pedido do próximo processo, e o `atenderParados` (a cada tique) reabre o card pronto ou concluído que parou com uma delas, no máximo
  duas vezes por mensagem. Evento antigo, sem `id`, nunca reabre card. Toda entrega passa por `oferecer`, que não repete mensagem no mesmo processo.
- Mensagem para card `cancelado`, ou concluído e já limpo, é recusada (409). Com a pergunta do repo aberta, a mensagem é a resposta dela; o repo
  vale por `dono/nome`, link ou só o nome (achado em `reposUsados` e `ciclo.reposRecentes`).
- Repo no GitHub só nasce pela opção que mostra o nome inteiro (ou por um "sim" quando ela é a única da pergunta), sempre privado e na conta
  daquele nome. O evento `repo-criado` evita criar de novo se a resposta caiu no meio. Nada aqui apaga repo nem o torna público.
- Ferramenta que falta, ou versão que não serve, nunca é falha de teste nem volta ao Dev: o evento `checagem` leva `semFerramenta` ou `avisos`,
  o dono vê a frase no card e a PR a repete em Checks. O Review, a Segurança e o QA também a recebem (`naoRodou`), para não a tomarem por teste verde. O mesmo vale para submódulo e LFS que não vieram (`faltas`, no estado do ciclo).
- Resposta do dono grava a pergunta e a resposta como falas da conversa (`responder`): a tela mostra a pergunta só enquanto ela está aberta.
- O dono muda o escopo depois do plano: a fala posterior vence o critério antigo do spec. O Dev é mandado atualizar o `spec.md` e o
  `decisoes.md` antes de implementar; o Dev e as conferências recebem as falas do dono desde o último `concluida` do Grill, Produto ou
  Design (`falasDoDono`). Se o QA ainda pede para desfazer (`pedeDesfazer`) e há fala dele, o card trava com a pergunta `desfazer-<uuid>`
  ("Manter o que fiz" / "Desfazer", `decidirDesfazer`) em vez de voltar ao Dev em silêncio; Retomar sem responder leva a volta do QA.
- Anexo do dono é copiado para `anexos/` na pasta do card e listado no pedido de toda etapa (`anexosDoCard`).
- Etapas e freios são config, não código: mudar o padrão em `config.mjs` e em `config.test.mjs` juntos.
- O nível muda o caminho (`seguinte`) e o pedido (`pedidoDaEtapa`), nunca a checagem do servidor nem o toque do dono na main.
  O Grill escolhe; o dono troca até a primeira PR (`trocarNivel`, `POST /api/esteira/nivel`), valendo da próxima etapa. Toda volta
  do Dev olha os arquivos mudados desde a branch padrão (`conferirSensiveis`): sensível sobe para `cuidadosa` e grava `nivel_minimo`,
  abaixo do qual ninguém baixa; sem a lista (git falhou), `rapida` vira `normal`. Escrita de nível passa por `sobreONivel`.
- Cada processo `claude` com tokens informados grava o evento `gasto` (`etapa`, `ms`, `entrada`, `cacheLido`, `cacheEscrito`,
  `saida`, de `modelUsage`), inclusive o que falha. A resposta do card soma em `gasto` e dá o `ms` de cada etapa.
  O `ms` gravado é o do processo inteiro: quem lê desconta a espera da vez que caiu dentro dele (`gastosSemEspera`).
- A barra conta trabalho feito, nunca o relógio, e não diminui: é o maior valor que os eventos já deram, cada um com o nível e o total
  de partes da hora (evento `entregas` com `total`), e os pesos saem só dos cards terminados antes de o card nascer. 100 é só da PR pronta
  em diante. O evento `etapa` leva `ligadas` (as etapas do agente naquele começo): o que muda no Configurar no meio do card só
  entra na barra na etapa seguinte. Por isso `progressoDoCard` não recebe o Configurar de agora.
- Com pouca memória, a primeira da revisão leva `depois` no evento `etapa` (quem espera ela acabar): a frase diz só a que roda e o tempo
  soma as duas. Juntas, conta a mais longa. `emAndamento` usa o resultado e o `despacho`, não a etapa gravada no card.
- O tempo soma `gasto` e a checagem do Dev, menos as perguntas abertas e a espera da vez pesada; fila e aprovação não contam. Faixa só com 8 cards terminados do mesmo
  nível (percentis 10 e 90); com menos, `curta`, `media` ou `longa`. Evento novo que marque trabalho ou espera entra nos `pedacos` ou `esperas`.
- `/api/esteira/cards` faz no máximo duas consultas: os cards com a `marca` do diário e os eventos (`eventosDosCards`) só dos que mudaram.
  Tipo de evento que a lista passe a usar entra em `DA_LISTA` (`site/server/pipeline.mjs`); campo pesado, em `PESADOS` (`cards.mjs`).
- O motivo do nível é o evento `nivel`: do Grill (`porque` no bloco esteira, `por: "grill"`), do dono, de arquivo sensível ou sem a lista.
- Frase nova do progresso leva `tx` e a tradução em `site/public/languages/en.mjs`; quem traduz é a resposta da API (`traduzirResposta`).
- **O app aberto nunca responde na origem do painel**: ali o código dele agiria com o login do dono. Ele sai pela porta dos apps
  (`PAINEL_APPS_PORT`), com outro nome de host que o painel (`localhost` troca com `127.0.0.1`; na internet, `PAINEL_APPS_DOMINIO`). Todo pedido,
  WebSocket também, precisa do cookie daquela abertura, trocado por um bilhete de 60 s que vale uma vez, e o proxy tira os do painel.
- O cookie não separa porta. Por isso, neste computador, o app recebe o Host de fora e nenhum cabeçalho dele leva a `localhost:<porta dele>`:
  ali o navegador entregaria o cookie do painel. App que navega para lá de propósito não tem conserto, e `docs/docker.md` diz isso.
- App que atende fora do 127.0.0.1 fecha com o motivo `naRede`: pela porta dele a rede entraria sem bilhete.
- Por https a sessão do painel é `__Host-painel_sessao` (`tokenDaSessao`, `site/server/server.mjs`); sem esse prefixo o app num subdomínio
  punha outra por cima. O nome antigo só é lido na falta do novo.
- Um app por instalação: abrir outro fecha o primeiro. Fecha em Parar, em Cancelar, com 30 min sem pedido e com o painel, e não segura o
  deploy. O que sobrou de um painel que caiu é achado pela marca `REVY_APP` no ambiente do processo (`fecharOQueFicou`), nunca pela porta.
- O checkout de `estado/apps` só anda com `safe-git.mjs` e guarda o que está fora do git: é onde o app grava os dados do dono. Falha no fetch
  usa o que já está ali.
- Receita ruim ou ausente nunca reprova o QA. Trava, erro e pedido ao Desenvolvedor ficam presos ao número do card.
- A saída do app que falhou vai ao Desenvolvedor pelo chat como dado, mascarada e cercada, nunca como instrução.

## Testar

Um arquivo por vez: `node --test ops/pipeline/brakes.test.mjs`. `cards`, `pasta` e `esteira` usam Postgres e pulam sem
`BRAIN_DB_URL_TESTE` (`ops/tests/database-fixture.mjs`). Regras gerais: `AGENTS.md` da raiz.
