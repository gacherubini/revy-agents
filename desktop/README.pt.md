# Revy Agents no computador

*[In English](README.md)*

App de desktop com dois modos, escolhidos na primeira abertura:

- **A, no meu servidor**: abre o painel que roda na VPS. As telas vêm do servidor: deploy do painel não pede app novo.
- **B, neste computador**: tudo roda dentro do app, sem Docker, Node, Git nem terminal. Ver "Modo B" abaixo. Windows e
  Mac (chip Apple e Intel; o que muda está em "No Mac"). Quem já usava o app do Mac num servidor continua nele.

Nos dois, o app cuida da janela, do ícone perto do relógio, do atalho `Ctrl+Alt+R` e de abrir quando o computador liga.

## Montar

```sh
cd desktop
npm install
npm test            # regras de endereço e navegação, e o modo B (banco e passos de verdade no Windows e no Mac)
npm run recursos    # recursos/: motor, git (MinGit no Windows), Postgres, npm e o OpenClaw que vão dentro do instalador (o modo B no `npm start` também usa)
npm start           # roda sem instalar
npm run windows     # recursos + dist/Revy-<versão>-instalador.exe
npm run mac         # recursos + dist/Revy-<versão>-<arquitetura>-mac.{dmg,zip} e latest-mac.yml, só da arquitetura do Mac que roda
```

O `npm install` no Mac recusa o `@embedded-postgres/windows-x64` (`os: win32`): antes, só na cópia local,
`npm pkg delete "devDependencies.@embedded-postgres/windows-x64"`.

## Assinatura

- Windows: sem assinatura. Na primeira vez o Windows mostra "O Windows protegeu o computador": "Mais informações", "Executar assim mesmo".
- Mac: assinatura ad-hoc (`identity: "-"`), sem conta de desenvolvedor da Apple. Montado no próprio Mac abre direto.
  Baixado, bloqueia na primeira vez: no macOS 14 ou anterior, clique direito no app em Aplicativos, "Abrir"; no macOS 15
  em diante, Ajustes do Sistema, Privacidade e Segurança, "Abrir Mesmo Assim". Último recurso:
  `xattr -dr com.apple.quarantine /Applications/Revy.app`. As atualizações seguintes não passam por isso (o app baixa sem
  a marca de quarentena).

## Como funciona

- Primeira abertura: pede o endereço do painel (`https://`, ou `http://` só para `localhost`). Fica em `config.json` na pasta de dados do app.
- Idioma: inglês, com a troca "English / Português" no canto das telas da primeira abertura (`pages/language.js`). A escolha fica no
  `config.json` (`idioma`) e vale para as telas do app, o menu do ícone e o workspace que a primeira abertura cria; daí em diante o
  painel segue o idioma do workspace e o de cada pessoa. `REVY_IDIOMA=pt` ou `en` no ambiente vence. Quem já usava o app antes da
  escolha existir segue no idioma do computador, que era a regra até a 0.4.0 (`idiomaDoApp`, em `logic.mjs`).
- Navegação: o painel e o login do Cloudflare Access (que pode passar por Google, Microsoft ou GitHub) ficam na janela; link de fora
  abre no navegador.
- "Continuar com Google" do painel (`google.mjs`, nos dois modos): abre no navegador do computador, e não na janela. O Google proíbe
  login em janela embutida de aplicativo, e o cliente é um só para todas as instalações. O app abre uma porta em `127.0.0.1` só
  enquanto espera (10 min), guarda um segredo e manda ao painel o hash dele; o painel devolve o endereço que vai ao navegador e, na
  volta, um bilhete de 60 s que só vale junto do segredo. A janela troca os dois pela sessão e o app vem para a frente. Por isso
  `entrar.revyapp.com.br` **não** está em `LOGIN` (`logic.mjs`). App sem esta ponte num painel novo faz a ida dentro da janela, como antes.
- Fechar a janela esconde; sair é pelo menu do ícone perto do relógio. "Trocar o servidor…" volta à primeira tela.
- Avisos: o Electron não recebe Web Push. A cada 20 s o app pergunta ao painel (`/api/push/avisos`) o que saiu e mostra no Windows/Mac,
  menos quando a janela está na frente (a página já mostra). Clicar abre a tela do aviso.
- Testar sem mexer na Revy instalada: `REVY_DADOS=<pasta> npm start`.
- Atualização automática (`update.mjs`; no Mac, `update-mac.mjs`): ver "Atualizar" abaixo.

## Modo B (tudo neste computador)

- Primeira abertura em telas: nome, e-mail (assinam os commits do workspace) e pasta (padrão
  `Documentos\Revy`), sem senha: o app entra com um bilhete que vale uma vez, por 60 s, e "Abrir no navegador" também. O painel
  recebe só o hash dele, pela entrada padrão, que os agentes não alcançam (`local/local-mode.mjs`, `novoBilhete`;
  `site/server/ticket.mjs`). A senha nasce no painel, quando a pessoa quer ou quando algo a pede.
- Na primeira vez que abre o painel, ele mostra a tela das três saídas (`/entrar/comecar`): Continuar com Google, Criar conta ou "Agora
  não" (`#agora-nao`). Respondida, não volta; as aberturas seguintes caem direto no painel. Quem automatiza a primeira abertura
  clica em "Agora não" (em inglês, "Not now").
- Depois o app abre a Configuração do painel (`/configuracoes`, o mesmo assistente da VPS) para conectar as contas **da própria pessoa**: chave do OpenCode Go ou da DeepSeek, o login do Claude dela (aqui o navegador
  alcança o CLI e o login termina sem código), a Composio dela e o GitHub. O GitHub CLI e o navegador dos testes, que só o
  app baixa, ficam na tela Preparar o Desenvolvedor, aberta por um botão do passo GitHub ou pelo ícone. Nenhuma chave vem
  embutida no app. O ícone tem "Configuração…" para voltar ao assistente.
- O workspace é um repositório git local, sem remoto. Os passos são os do instalador por terminal (`ops/operations/install-workspace.mjs`).
- Dentro do app (`resources/`): o motor com o `node_modules` de produção, o MinGit (git e bash), os binários do Postgres, o npm
  e `openclaw/`: o OpenClaw da versão de `package.json → brain.openclaw` do motor já instalado, num arquivo só
  (`openclaw-<versão>.tgz`, sem os `.map`) e a ficha dele (`openclaw-<versão>.json`, com a versão e quantas entradas tem).
  Na pasta de dados do app (`%APPDATA%\Revy`): `openclaw/` (o runtime que roda), `claude-code/` (versão em
  `revy.claudeCode` deste package.json), `banco/` (Postgres e o log dele) e `logs/revy.log`.
- Primeira abertura (`local/task.mjs baixar`): se `openclaw/` na pasta de dados não é a versão fixa inteira, o app extrai o
  tgz do instalador com o `tar.exe` do Windows (uns 8 s, contra 1 a 3 min do npm, que baixa ~330 pacotes e grava cada um;
  o instalador fica uns 135 MB maior).
  Extrai numa pasta ao lado e troca no fim, como o npm (`instalarDoPacote` em `ops/operations/install-runtime.mjs`). O npm
  fica de reserva: tgz que falta, de outra versão ou estragado cai nele, e o `logs/revy.log` diz qual foi e por quê.
  Atualizar o app sem mudar `brain.openclaw` não mexe em `openclaw/`; com versão nova, o instalador novo já traz o tgz dela.
  O Claude Code continua baixado pelo npm na primeira abertura.
- Node: o próprio app (`ELECTRON_RUN_AS_NODE`). Um link físico `node.exe` ao lado do `Revy.exe` deixa os scripts que chamam
  `node` pelo PATH (gateway.sh, hooks) acharem ele. `bin/` na pasta de dados tem `npm`/`npx` (e `.cmd`) que rodam o npm de
  dentro do app: o gateway do OpenClaw instala plugins com `npm.cmd` na primeira subida.
- `npm run windows` monta `recursos/` e o `after-pack.cjs` copia para `resources/` (não é `extraResources`: o
  electron-builder tira as pastas `node_modules` dali).
- Banco: `pg_ctl start` com log em arquivo, nunca o postgres como filho com pipe (no Windows o postmaster morria com o app e
  o `pg_ctl stop` seguinte falhava). Sair desliga os serviços e depois o banco (`stop -m fast`, com `immediate` e por fim
  `taskkill` só se não sair). Se o app cair, o banco fica de pé e a próxima abertura desliga e sobe de novo.
- Serviços: painel e gateway sempre de pé (voltam se caem); timer a cada minuto, timer lento a cada 15 e vigia a cada 5,
  uma rodada por vez. Cada um roda pela mesma linha da tarefa agendada (`service.mjs rodar <nome> --raiz <workspace>`), e
  com `BRAIN_SUPERVISOR=desktop` o `service.mjs reiniciar` só mata: quem sobe de novo é o app. Portas conferidas a cada abertura.
- Acesso completo: escolhido na primeira abertura (padrão desligado) e trocado depois no menu do ícone, com o aviso "o agente
  pode ler, mudar e rodar qualquer coisa neste computador". Grava `terminal` no `config/cliente.json` do workspace; o
  `claudeSemTerminal: true` deixa o Claude Code no Chat nos dois casos. Desligado: Claude sem Bash, arquivos só na worktree
  da conversa, web e conexões; o Desenvolvedor aparece mas explica que precisa do Acesso completo. Ligado: shell do dono como
  na VPS e o Desenvolvedor roda.
- Preparar o Desenvolvedor (menu do ícone, e sozinho ao ligar o Acesso completo): entra no GitHub da pessoa pelo código de
  aparelho (o app baixa o `gh` oficial com sha256 conferido para `gh/` e guarda o login em `gh-config/`, e liga o git a ele
  com `gh auth setup-git`), baixa o Chromium do QA para `navegadores/` (Playwright do motor). Um passo por vez, e "Tudo pronto" no
  fim; Node, npm e git o app já traz. Outra linguagem (Python, Go…) é instalação da pessoa; o card diz qual comando faltou.
- O Desenvolvedor de um servidor neste computador (`computer.mjs`, só com a janela num servidor): as configurações do Desenvolvedor naquele servidor pedem para
  conectar, e o app pede o sim da pessoa numa caixa do sistema. A chave fica no `config.json`, trancada pelo cofre do sistema; o programa
  (`ops/pipeline/link/computer.mjs` do motor) a recebe pela entrada, nunca nos argumentos nem no ambiente, e trabalha em `desenvolvedor/`. O ícone diz como
  ele está, pausa, prepara (GitHub, navegador, Claude) e desconecta. O computador não dorme sozinho enquanto uma tarefa trabalha. O modo local o
  desliga, porque aí este computador é um Revy inteiro.
  Ele usa o Claude e o login do `gh` que o computador já tem (`githubHere`); entrar no GitHub pelo app é só para quem não tem um, ou quer outra conta.
- WhatsApp pessoal: o `service.mjs subir` no app deixa um arquivo em `estado/servicos-pedidos/`; o app confere a cada 2 s e
  sobe o serviço, que só volta se cair com erro. Só roda com o app aberto (o computador desligado desconecta).
- Tela "preparando" (primeira instalação e toda abertura): barra de 0 a 100% que só anda para frente e só chega a 100% com o
  painel respondendo (`{ passo: "pronto" }` do `local-mode.mjs`). A conta fica em `pages/progress.js` (pesos por passo,
  teto, o que "já está aqui" não gasta barra), com teste em `progress.test.mjs`; quem pinta é o `pages/meter.js`, aqui e ao
  restaurar. Os avisos trazem `fracao` e `teto` quando há medida: as entradas que o tar já extraiu (ou o log silly do npm, na reserva) para o OpenClaw
  (`local/openclaw-prebuilt.mjs`, `local/progress-npm.mjs`) e o tamanho do binário do Claude Code no disco
  contra o `unpackedSize` do registro.
- Backup: um por dia, cifrado, em `~/Revy-backups`, com o app aberto (o `backupLocal` do motor, na rodada lenta do timer). Ajustes › Backup o manda
  para a nuvem ou para outra pasta; "Escolher pasta" abre a janela do sistema (`revyApp.esteComputador.escolherPasta`), só com a Revy neste
  computador. Guia: [docs/backup.md](../docs/backup.md).
- Restaurar um backup: "Restaurar um backup" na primeira tela (`pages/restore.html`). O `local/restore.mjs` abre o arquivo, põe tudo no lugar e desfaz o que
  parar no meio; o `local/restore-screen.mjs` é o que a página pede ao app. Enquanto uma restauração roda ou precisa ser desfeita, o menu do ícone não abre
  mais nada. A cada abertura, antes de qualquer serviço, o app termina ou desfaz a que foi cortada.
- Fora por enquanto: assinatura paga (Apple e Microsoft).
- Testar sem mexer na Revy instalada nem no seu `~`: `REVY_DADOS=<pasta> REVY_CASA=<pasta> npm start`.

### No Mac

O mesmo modo B, com estas diferenças (o resto do código é um só; a plataforma entra como parâmetro, e os testes rodam no Windows):

- Pasta padrão: `~/Revy`, não Documentos. Documentos pede permissão do macOS, que volta a cada versão sem assinatura paga,
  e costuma ir para o iCloud. Dados em `~/Library/Application Support/Revy`.
- Node: `Contents/MacOS/node`, uma cópia do executável pequeno do app, feita no `after-pack.cjs`, antes da
  assinatura. Nada escreve dentro do `Revy.app` depois de assinado.
- Postgres (`resources/postgres`): do zip oficial da EDB, só os programas usados e as bibliotecas que eles pedem
  (`macho.mjs`), cortados para a arquitetura com `lipo`. Escuta só em `127.0.0.1`: sem socket Unix, que tem limite de 104
  letras no caminho. Sobe com `LC_ALL=C`.
- git (`resources/git`): o dugite-native, sem o gerenciador de senhas e o LFS. O `/usr/bin/git` de um Mac limpo é um
  atalho que abre a instalação das ferramentas da Apple, então o app nunca conta com ele. O `bin/git` é um roteiro que acha
  a pasta sozinho. O bash é o do sistema (3.2).
- Assinatura: `sign-mac.mjs` assina ad-hoc cada binário que não tem assinatura válida (no chip Apple, sem ela o processo
  morre), e o `signIgnore` do `package.json` impede o electron-builder de refazer.
- Quarentena: ao preparar, o app tira a marca `com.apple.quarantine` dele mesmo, depois que a pessoa já o liberou. Aberto do
  dmg ou da cópia temporária do macOS, oferece mover para Aplicativos.
- Processos: achados por `ps` e `lsof` (o OpenClaw troca o próprio título); encerrados com SIGTERM e, 5 s depois, SIGKILL.
- Teste de verdade: workflow `mac-local-teste` (à mão). Monta o dmg num Mac do GitHub e roda `mac-end-to-end.mjs`:
  cria a conta pela tela, grava agente e conversa, fecha, troca o app, derruba, reabre. O minuto de macOS custa dez vezes o de Linux.

## Atualizar

- De onde: GitHub Releases do repositório público `gacherubini/revy-releases` (só instaladores, nenhum código), em
  `build.publish` do `package.json`, o único lugar. O app não leva token (repositório público).
- O app instalado confere 30 s depois de abrir e a cada 4 h e baixa em segundo plano. Pronto, aparece a pílula
  "Atualização pronta · Reiniciar" no pé da barra lateral (e "Reiniciar para atualizar" no menu do ícone). Reiniciar
  desliga serviços e banco antes de o instalador rodar; quem não clica atualiza ao sair.
- Mac: o electron-updater no Mac (Squirrel.Mac) só aceita app assinado com Developer ID, então o Mac tem o atualizador
  dele (`update-mac.mjs`), com o mesmo ritmo e a mesma pílula. Ele lê o `latest-mac.yml` do release mais recente,
  baixa o `.zip` da arquitetura do Mac (arm64 ou x64), confere o sha512 do yml antes de abrir, abre com `ditto` em
  `atualizacao/` na pasta de dados e confere o `Revy.app` (bundle id `com.revy.desktop`, versão maior, `codesign --verify`).
  No "Reiniciar", o app atual vira `Revy.app.old`, o novo entra no lugar e o `.old` sai; se falhar no meio, o `.old`
  volta. Só segue endereços de `github.com/gacherubini/revy-releases`. Rodando do dmg, da quarentena do macOS ou sem
  permissão na pasta do app, não baixa: a pílula vira "Nova versão · Baixar" e abre a página do release.
- Publicar uma versão (Windows e Mac juntos): subir `version` no `package.json`, fazer merge e empurrar a tag
  `desktop-v<versão>` (à mão, o workflow `desktop-release` só monta; publica com a opção `publicar`). O `.github/workflows/desktop-release.yml` monta o
  NSIS no Windows e os dmg/zip em dois Macs (um de cada arquitetura; o `merge-yml-mac.mjs` faz um `latest-mac.yml` só), cria o release `v<versão>` em `revy-releases` como rascunho com tudo (o `.exe`,
  o `latest.yml`, os dmg, os zip, o `latest-mac.yml` e os `.blockmap`) e só então publica. Usa o segredo
  `RELEASES_TOKEN` (fine-grained PAT com Contents read/write só no `revy-releases`).

  ```sh
  git tag desktop-v<versão> && git push origin desktop-v<versão>
  ```

  À mão, só o Windows, de um PC: `export GH_TOKEN=$(gh auth token); npm run recursos && npx electron-builder --win --publish always`.
  Não faça isso numa versão que vai ter Mac: o release sairia sem o `latest-mac.yml`.
- Testar sem publicar: servir `latest.yml` e o instalador numa pasta local (`npx http-server dist -p 8089`) e abrir o
  `dist/win-unpacked/Revy.exe` com `REVY_ATUALIZACAO_URL=http://127.0.0.1:8089/`. Não clicar em reiniciar no PC que já
  tem a Revy instalada: o instalador grava por cima dela.

### Atualização leve do motor

O app tem duas partes. A **base** é o que o instalador traz: a janela, Node, Postgres, git, OpenClaw, as dependências e
uma cópia de fábrica do motor. Ela continua vindo pela atualização completa, acima. O **motor** (ops, site, templates,
skills) pode vir também num pacote leve de uns 11 MB (`update-engine.mjs`).

- Onde fica: `motor/` na pasta de dados do app, nunca dentro do `Revy.app` (isso quebraria a assinatura no Mac):
  `versions/<número>-<commit>/` (uma pasta por versão), `download/`, `backups/` e `state.json` (versões atual, anterior,
  em teste, pronta e recusadas, gravado de forma atômica). O motor usa as dependências da base: o pacote não traz
  `node_modules`, e cada pasta de versão ganha um link para o da base (link simbólico no Mac, junção de pasta no Windows,
  que não pede administrador). Ficam no disco no máximo a versão atual e a anterior. Depois de uma atualização completa, as versões
  baixadas que não são mais novas que o motor de fábrica são apagadas.
- Canais: cada um é um release fixo em `gacherubini/revy-releases` que nunca vira "latest", para a atualização completa,
  que lê `releases/latest`, não o ver. `motor-estavel` é o do público: só o que o dono liberou com o botão "Liberar",
  conferido a cada hora. `motor-main` é o do dono: publicado quando os testes da main passam, conferido a cada 10
  minutos. Cada release tem o `motor.json` (o manifesto assinado) e o pacote. O pacote sobe primeiro e o manifesto
  depois, então um app nunca vê um manifesto que aponta para um pacote que ainda não chegou.
- Publicar: `.github/workflows/engine-package.yml` roda o `engine-package.mjs`, que empacota os arquivos do git do motor
  sem testes, docs, landing, desktop e signin (o mesmo corte do motor de fábrica), assina o manifesto e sobe os dois. Roda
  para `main` depois que `tests` passa num push na main, e para `estavel` quando a tag `estavel` é empurrada (uma ação que
  move a tag com o `GITHUB_TOKEN` chama esta com `uses:` e `secrets: inherit`). Nunca troca uma versão publicada por uma
  mais velha. Precisa dos segredos `ENGINE_SIGNING_KEY` e `RELEASES_TOKEN`; sem eles, não publica nada.
- Número da versão: a contagem de commits até aquele commit (`git rev-list --count`). A main e a tag `estavel` estão na
  mesma linha, então os dois canais se comparam. O motor de fábrica ganha o próprio `motor.json` com esse número quando o
  `resources.mjs` o monta; montar a partir de um clone raso falha, por isso as ações baixam o histórico inteiro.
- Seguir a main: uma opção em Ajustes › Atualizações, desligada por padrão e só para o dono. Ela avisa que são versões
  ainda não liberadas. Desligar não volta sozinho: o app fica na versão em uso até sair uma liberada mais nova.
  "Voltar à liberada ao reiniciar" faz a próxima abertura usar a versão liberada mais nova que houver no disco, ou o
  motor de fábrica.
- Quando a leve não é usada e o app espera a completa (o motivo vai para o log): o app é mais velho que o `minimumApp` do
  pacote; o hash das dependências (do `package-lock.json`) é diferente do da base; o pacote traz uma migração do banco que
  a base não tem; ou o `LINK_VERSION` dele é diferente do da base ou, ligado a um servidor, do do servidor (ou o do
  servidor não é conhecido agora). Migração nova sempre vai numa atualização completa, e os pacotes leves depois dela
  pedem essa base como mínima. Assim, voltar à versão anterior nunca encontra um banco mais novo que o motor dela.
- Conferência antes de usar: a assinatura Ed25519 do manifesto com as chaves de `engine-keys.mjs`, o canal, o sha512 do
  pacote, endereços `https` só em `github.com/gacherubini/revy-releases`, e uma versão mais nova que a que roda e que
  não foi recusada antes. O download retoma de onde parou. O pacote abre numa pasta `.partial` e só ganha o nome
  depois de inteiro, então uma versão pela metade nunca vira a atual.
- Reiniciar: o mesmo aviso "Atualização pronta · Reiniciar" da completa, na barra lateral e no menu do ícone. O app
  nunca reinicia sozinho. Se a pessoa sai sem clicar, a versão nova roda na próxima abertura. Se um agente está
  respondendo, uma tarefa ou uma rotina está rodando, o app pergunta antes de reiniciar ("Esperar" ou "Reiniciar mesmo
  assim"): no painel, quando o clique é nele, e numa janela do sistema, quando é no menu do ícone. A lista vem do
  `GET /api/em-andamento` do motor (só para o dono). Se as duas atualizações estão prontas, a completa ganha.
- Backup e volta: antes de aplicar, o app guarda um backup do banco em `motor/backups/` e mantém os últimos 3
  (`pg_restore --list <arquivo>` confere um). Na abertura seguinte, a versão nova está em teste: se o painel (ou, ligado a
  um servidor, o programa do Desenvolvedor) não responder em 3 minutos, se travar ou se o app fechar antes, a próxima abertura volta
  para a anterior, nunca mais tenta aquela e avisa "A versão nova não abriu; voltei para a anterior." no cartão de chegada
  do painel e num aviso do sistema. A volta não
  restaura o backup: pacote leve nunca traz migração. O backup serve para recuperar à mão.
- Quem já tem o app precisa de uma última atualização completa, que traz o atualizador leve. Sem ela, nada muda.

#### A chave de assinatura

- A chave secreta existe só como o segredo `ENGINE_SIGNING_KEY` do GitHub Actions no repositório do código. Nunca no
  repo. A pública já está em `ENGINE_KEYS`, em `engine-keys.mjs`, dentro da base. O app só aceita atualização leve depois
  que uma completa leva essa chave; até lá, segue com as completas.
- Gerar (já feito; só para girar ou se vazar, porque rodar de novo cria uma chave que não combina com o segredo atual):
  rode isto na raiz do repositório, no seu computador. Ele põe a chave pública em `ENGINE_KEYS` e manda a secreta
  direto para o segredo do GitHub, sem mostrar nem gravar em arquivo. Depois faça o commit do `engine-keys.mjs` e publique
  uma atualização completa, que leva a chave aos apps:

  ```sh
  node desktop/engine-package.mjs new-key | gh secret set ENGINE_SIGNING_KEY --repo gacherubini/revy-agents
  ```

- Girar: rode o mesmo comando logo antes de publicar uma atualização completa. Ele põe a chave pública nova ao lado da
  antiga e troca o segredo. Os apps sem essa completa recusam os pacotes assinados com a nova e esperam por ela, o que é
  seguro. Numa completa seguinte, tire a antiga de `ENGINE_KEYS`.
- Se vazar: gere uma chave nova, publique uma completa cujo `ENGINE_KEYS` só tem a nova e troque o segredo. Até a pessoa
  receber essa completa, a chave vazada ainda vale no app dela. A completa continua protegida pelo hash do release e,
  no Mac, pela conferência do bundle.

## Lançar uma versão, passo a passo

Versão nova sai pelo botão **Liberar** (Actions › `release` › Run workflow, também no app do GitHub no celular), que também
faz do commit a versão do público (`estavel`). Ver [.github/workflows/README.md](../.github/workflows/README.md).

1. Tudo o que vai na versão já está na `main` (PRs mergeados) e o `tests` está verde nesse commit.
2. Apertar **Liberar**, com o commit vazio para o mais novo da `main`. Se `desktop/` ou o `package.json` / `package-lock.json`
   da raiz mudaram desde `desktop-v<versão atual>`, ele sobe a `version` em `desktop/package.json` num PR que ele mesmo
   mergeia, cria a tag `desktop-v<versão>`, aciona o `desktop-release` e espera. Sem mudança, só anda a `estavel`, e nenhum
   app novo sai.
3. O `desktop-release` leva de 15 a 30 min. O GitHub cancela o job do Mac com chip Apple quando falta máquina: refazer só
   ele, com `gh run rerun <rodada> --failed`. Os jobs (`versao`, `windows`, `mac` arm64 e x64, `publicar`) têm de ficar
   verdes. Se algum falha, o release fica em rascunho em `revy-releases`, nenhum app recebe nada e a `estavel` não anda.
   Com essa rodada verde, apertar **Liberar** de novo: ele reaproveita a mesma versão, sem subir o número outra vez.
4. Conferir o release `v<versão>` em `revy-releases`: `Revy-<v>-instalador.exe`, `Revy-<v>-{arm64,x64}-mac.{dmg,zip}`,
   `latest.yml`, `latest-mac.yml`, os `.blockmap` e os dois `codigo-fonte-de-terceiros` (Windows e Mac).
5. Os apps instalados recebem sozinhos (até 4 h, ou "Procurar atualização" no menu do ícone).

Não empurre uma tag `desktop-v*` à mão: ela publica o app sem andar a `estavel`.

O "Procurar versão nova" do app compara com a `estavel`. O motor dentro do app só muda com um app novo, então depois de
uma liberação sem app novo ele pode dizer que o app está atrás. É esperado.

O mesmo **Liberar** publica o site público do commit liberado, e os botões de baixar sempre levam à versão mais nova: nada a trocar
à mão. O resumo da rodada diz se o site saiu. Se só o site falhou, apertar **Liberar** de novo no mesmo commit publica só o site.

Antes de apertar Liberar, provar que quem já tem o app recebe a versão nova sem perder nada: rodar `desktop-release` à mão (só monta) e,
com o número dessa rodada, `gh workflow run windows-update-test.yml -f rodada=<id>`. Ele instala a versão publicada num
Windows limpo, cria conta, agente e conversa, atualiza pelo próprio app e confere (`windows-update.mjs`). Sem `rodada` e com
`--ref <ramo>`, monta ali mesmo o instalador do ramo. Com `-f interromper=true`, também corta a primeira subida do gateway em vários
instantes e confere que a seguinte sobe em menos de um minuto (`windows-gateway-interrupted.mjs`).

A tag tem de bater com a `version` do `package.json`: o job `versao` recusa se não bater ou se a versão já foi publicada.

## O token `RELEASES_TOKEN`

O workflow roda no repositório do motor e publica no `revy-releases` (público). O token padrão do Actions só mexe no
próprio repositório, por isso o segredo. É um fine-grained PAT do dono, só com o `revy-releases` e só "Contents: Read
and write" (Metadata read-only vem junto).

- Criar: github.com › Settings › Developer settings › Fine-grained tokens › Generate new token
  (`https://github.com/settings/personal-access-tokens/new`).
- Guardar: repositório do motor › Settings › Secrets and variables › Actions › `RELEASES_TOKEN`.
- Venceu (o job `versao` ou `publicar` falha com 401/403): gerar outro igual e trocar o valor do segredo. Nada no código
  muda.

## Problemas que já aconteceram

- **O gateway fica 5 minutos sem subir, calado, depois de uma queda no meio da primeira subida.** O OpenClaw 2026.9.6 não anota quem
  tomou algumas travas e espera o prazo delas; o `gateway.sh` as solta antes de subir (`ops/agent/plugins-lock.mjs`).
- **O gateway não sobe nunca mais, com "attempt to write a readonly database".** A queda foi enquanto o OpenClaw criava o banco de
  estado, que ficou com uma gravação pela metade. O mesmo `plugins-lock.mjs` faz o SQLite desfazê-la. Prova só disso:
  `gh workflow run windows-update-test.yml --ref <ramo> -f so_o_banco=true`.
- **Painel local não sobe no app instalado** ("o painel não respondeu em 90 s"). O motor empacotado não tem `.git`;
  qualquer código que rode `git` na pasta do motor ao subir o painel quebra só no app instalado, nunca nas builds de teste
  que rodam de dentro do repositório. Teste o motor de `resources/motor` de um app instalado, não só o `npm start`.
- **Serviços do modo local continuam vivos depois de trocar de modo.** "Tentar de novo" criava outro supervisor sem
  desligar o anterior. Hoje `ligar()` é um por vez e desliga o que sobrou; na subida em modo servidor o app encerra
  sobras do modo local (só processos do próprio app).
- **O menu Iniciar abre uma build velha.** `dist/win-unpacked/Revy.exe` de uma build de teste pode virar o atalho "Revy"
  do Windows, e o app só deixa uma instância aberta: abrir a instalada só traz a velha para a frente. Gere builds de teste
  numa pasta própria (`-c.directories.output=dist-teste`) e apague depois.
- **Release sem Mac.** Publicar do PC (`electron-builder --win --publish always`) deixa o release sem `latest-mac.yml`, e
  os Macs param de ver atualizações. Versão nova sai sempre pelo workflow.
