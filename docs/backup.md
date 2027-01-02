# Backup

*[In English](en/backup.md)*

O Revy Agents faz um backup por dia, sozinho: memória, conversas, arquivos, banco e chaves, num arquivo cifrado. No começo ele fica no
mesmo computador. Se o disco quebrar, a cópia vai junto.

Em **Ajustes › Backup**, o dono escolhe onde ele fica:

| Opção | O que acontece | Protege se o computador quebrar? |
| --- | --- | --- |
| **Nuvem** (recomendada) | a cópia fica no computador e outra vai para a sua conta num serviço de armazenamento | sim |
| **Uma pasta que eu escolher** | a cópia vai para um HD externo ou uma pasta sincronizada | só se a pasta for de outro disco ou sincronizada |
| **Só neste computador** | como já era | não |

A mesma tela mostra a última cópia, diz se ela chegou na nuvem e tem o botão **Testar agora**. Se uma cópia falhar, o sino avisa.

## Guarde a chave em outro lugar

O backup só abre com a chave dele. Ela mora no mesmo computador que o Revy Agents: se ele quebrar, for roubado ou apagado, a chave vai
junto, e aí nem a cópia da nuvem abre. Ninguém consegue recuperá-la para você.

Faça isto hoje, em qualquer uma das três opções:

1. Em **Ajustes › Backup**, clique em **Ver a chave** e digite a sua senha do painel. Quem ainda não tem senha cria uma ali.
2. Clique em **Copiar a chave** e guarde num gerenciador de senhas ou num papel, fora deste computador.

Quem tem a chave e uma cópia lê tudo, inclusive as suas senhas e chaves de serviços. Não guarde a chave no mesmo lugar das cópias.

## Ligar a nuvem

Serve qualquer serviço compatível com S3, na sua conta. Dois exemplos, vistos em 31 de dezembro de 2026:

| Serviço | De graça | Pede cartão? |
| --- | --- | --- |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | 10 GB por mês | sim, cartão ou PayPal, mesmo para usar só a parte grátis |
| [Backblaze B2](https://www.backblaze.com/cloud-storage/pricing) | os primeiros 10 GB | não |

Acima disso, os dois cobram por GB. Para saber quanto você vai usar, multiplique o tamanho da última cópia, que aparece na tela, pelos dias
guardados: 7 no app e na instalação sem Docker no seu computador, 14 no Docker e nos servidores.

Crie **um bucket só para esta instalação**. Duas instalações no mesmo bucket apagam as cópias uma da outra.

### No Cloudflare R2

1. No [painel da Cloudflare](https://dash.cloudflare.com/), abra **Storage & databases › R2 › Overview** e conclua a assinatura do R2.
2. Crie um bucket, por exemplo `backup-revy`. Ele já nasce privado; deixe assim.
3. De volta ao **Overview**, em **Account Details**, clique em **Manage**, ao lado de **API Tokens**, e em **Create Account API token**.
4. Em **Permissions**, escolha **Object Read & Write** e limite a chave a esse bucket. Uma chave com data para vencer para de enviar nesse dia.
5. Copie o **Access Key ID** e o **Secret Access Key**. O segundo não aparece de novo.

| No Revy Agents | O que pôr |
| --- | --- |
| **Endereço** | `https://<número da conta>.r2.cloudflarestorage.com`. Num bucket criado com a jurisdição da União Europeia, `https://<número da conta>.eu.r2.cloudflarestorage.com` |
| **Bucket** | o nome do bucket |
| **Região** | deixe vazio |
| **Chave de acesso** | o Access Key ID |
| **Chave secreta** | o Secret Access Key |

### No Backblaze B2, sem cartão

1. Crie a conta do [B2 Cloud Storage](https://www.backblaze.com/sign-up/cloud-storage) e, nela, um bucket **Private**. Copie o **Endpoint** dele.
2. Em **Lifecycle Settings** do bucket, escolha **Keep only the last version of the file**. Sem isso, as cópias antigas que o Revy Agents
   apaga ficam escondidas e continuam ocupando espaço.
3. Em **Application Keys**, crie uma chave nova só para esse bucket, com **Read and Write**. A chave principal da conta (Master) não serve.
4. Copie o **keyID** e o **applicationKey**. O segundo não aparece de novo.

| No Revy Agents | O que pôr |
| --- | --- |
| **Endereço** | o Endpoint com `https://` na frente, como `https://s3.us-east-005.backblazeb2.com` |
| **Bucket** | o nome do bucket |
| **Região** | a parte do meio do Endpoint, como `us-east-005` |
| **Chave de acesso** | o keyID |
| **Chave secreta** | o applicationKey |

### Na tela

1. Em **Ajustes › Backup**, escolha **Nuvem** e preencha os campos.
2. Clique em **Ligar a nuvem** e digite a sua senha do painel.
3. O Revy Agents grava e apaga um arquivo pequeno no bucket, para conferir. Se algo estiver errado, ele diz o que é e não salva nada.
4. A primeira cópia começa na hora. Quando **Na nuvem** disser **Enviada**, está pronto.

Ficam no bucket todas as cópias dos últimos dias; as mais antigas saem sozinhas depois de cada envio. Uma cópia com mais de 5 GB não
sobe. Para desligar, escolha outra opção: as chaves do bucket saem do computador, e as cópias que já estão lá ficam.

## Em cada tipo de instalação

A tela é a mesma nas três, e nada precisa ser reiniciado.

- **App do computador:** abra os Ajustes no próprio app. A cópia do dia só sai com o app aberto. Se o app está ligado a um servidor, a
  tela e o backup são os do servidor.
- **Com Docker:** abra o painel no navegador. A nuvem continua ligada depois de atualizar ou reiniciar o container. A opção de pasta não
  aparece: veja [Trocar a pasta no Docker](#trocar-a-pasta-no-docker).
- **Sem Docker, no seu computador ou num servidor:** abra o painel no navegador. Quem já tinha preenchido `BACKUP_S3_*` ou
  `BACKUP_DESTINO` no `.env` vê a configuração na tela, sem refazer nada.

## Usar outra pasta

Escolha **Uma pasta que eu escolher**. No app, clique em **Escolher pasta**. No navegador, cole o caminho completo, no computador onde o
Revy Agents roda: `/Volumes/HD Externo/Revy` ou `D:\Revy`, por exemplo. A pasta precisa existir e ficar fora das pastas do Revy Agents.

Se o HD estiver desligado na hora, a cópia falha e o sino avisa. Ligue-o e clique em **Testar agora**. As cópias que estavam na pasta de
antes ficam lá.

### Trocar a pasta no Docker

No Docker as cópias ficam no volume `backups`. Para guardá-las em outro disco, na pasta do motor (a do `compose.yml`):

1. Crie a pasta e leve para ela as cópias que já existem. O último comando é só para Linux: dá a pasta ao usuário do Revy Agents no
   container.

   ```sh
   mkdir -p /mnt/hd/revy-backups
   docker compose cp revy:/backups/. /mnt/hd/revy-backups
   sudo chown -R 1000:1000 /mnt/hd/revy-backups
   ```

2. Crie o arquivo `compose.override.yml`. Não mude o `compose.yml`: isso pode travar as atualizações.

   ```yaml
   services:
     revy:
       volumes:
         - type: bind
           source: /mnt/hd/revy-backups   # no Windows, D:/revy-backups
           target: /backups
           bind:
             create_host_path: false
   ```

3. Se o `.env` dessa pasta tem uma linha `COMPOSE_FILE`, como nos servidores instalados com uma linha, acrescente o arquivo no fim dela:
   `COMPOSE_FILE=compose.yml:compose.dominio.yml:compose.override.yml`.
4. Rode `docker compose up -d` e clique em **Testar agora**. O arquivo do dia aparece na pasta.

Com o disco desligado, o Revy Agents não sobe. É de propósito: sem o `create_host_path: false`, o Docker criaria uma pasta vazia no disco
de sempre, e você acharia que está protegido. A tela continua avisando que o backup existe só neste computador, porque de dentro do
container não dá para saber de que disco é a pasta.

## Restaurar no app

O app do computador põe o backup de volta: arquivos, conversas e chaves. O backup do Windows serve no Mac, e o contrário.

| De onde é o backup | Dá para restaurar no app? |
| --- | --- |
| App do computador, no Windows ou no Mac | sim |
| Docker | sim |
| Sem Docker, no seu computador (`"local": true` no `config/cliente.json`) | sim |
| Servidor sem Docker | não: ele não leva a pasta inteira. Use o [terminal](#abrir-uma-cópia-baixada) |

Você precisa do arquivo, que termina em `.gbb`, e da chave. Ele está na pasta dos backups (`Revy-backups`, se você não trocou) ou no site
do serviço de nuvem. No Docker, [copie-o do volume](docker.md#backup).

1. Desligue o Revy Agents do computador antigo. Com os dois ligados, cada mensagem recebe duas respostas e, no mesmo bucket, um apaga as
   cópias do outro.
2. [Baixe o app](https://github.com/gacherubini/revy-releases/releases/latest), instale e abra. Na primeira tela, clique em **Restaurar um
   backup**. Quem já usa o app chega lá pelo menu do ícone perto do relógio, em **Trocar de modo…** (ou **Trocar o
   servidor…**, se o app está ligado a um).
3. Clique em **Escolher…** e pegue o arquivo. Cole a chave em **Chave do backup** e clique em **Abrir o backup**.
4. Confira a data, o tamanho e de quem é. Nada muda no computador até você confirmar.
5. Em **Pasta da Revy**, fique com a que aparece ou escolha outra, vazia. Escolha também o que os agentes podem fazer neste computador:
   **Padrão** ou **Acesso completo**. Vale o que você marcar aqui, e não o que estava no backup.
6. Clique em **Restaurar**. No fim, clique em **Abrir o Revy Agents**. A senha do painel volta a ser a do backup. Talvez seja preciso
   entrar de novo no GitHub e no Claude.

**Se já houver um Revy Agents no computador,** o backup entra na pasta dele e toma o seu lugar: os dois não se juntam. Em vez de
**Restaurar**, o botão é **Continuar**. Na tela seguinte, marque o sim e clique em **Substituir e restaurar**. Antes da troca, o app guarda
uma cópia do que será substituído. Ela fica em `Revy-backups`, numa pasta `antes-de-restaurar-<data e hora>`, abre com a mesma chave que
você colou, não vai para a nuvem e não sai sozinha. Se algum arquivo mudar depois que essa cópia começar, a pasta antiga também fica, ao
lado, com `antes-de-restaurar-<data e hora>` no fim do nome: a última tela diz onde.

**Se só houver restos de um Revy Agents que o app não conhece,** como os dados dos agentes sem o resto, o botão é **Pôr de lado e
restaurar**. Nada é apagado: eles ficam ao lado, com `antes-de-restaurar-<data e hora>` no fim do nome, e a última tela diz onde.

**Se o backup não abrir,** a chave não é a desse arquivo, ou o arquivo está danificado ou veio pela metade: a mensagem é a mesma. Confira a
chave e, se ela estiver certa, baixe o arquivo de novo. Se o app disser que o backup é de uma versão mais nova, atualize o app e tente
outra vez.

## Abrir uma cópia baixada

Para só olhar o que há numa cópia, ou para restaurar no Docker. Para voltar a usar o Revy Agents neste computador, veja
[Restaurar no app](#restaurar-no-app).

Baixe o arquivo pelo site do serviço. O nome tem a data e a hora: `openclaw-...-AAAA-MM-DD-HHMMSS.tgz.gbb`. Você precisa também da chave.

**A cópia é de uma instalação com Docker, e você quer restaurar no Docker:** ponha o arquivo na pasta `backups` do motor e siga
[Restaurar, ou mudar de computador](docker.md#restaurar-ou-mudar-de-computador). O comando põe tudo no lugar.

**A cópia é do app ou de uma instalação sem Docker:** os comandos abaixo a abrem numa pasta vazia, em qualquer computador com Git e
[Node 24](https://nodejs.org/). Eles vêm em duas partes, porque a primeira termina pedindo a chave. No Mac e no Linux, rode a primeira:

```sh
git clone https://github.com/gacherubini/revy-agents.git
cd revy-agents
read -rs BACKUP_CHAVE
```

Quando o download terminar, o terminal espera a chave: cole-a e aperte Enter. Nada aparece. Depois rode a segunda parte:

```sh
export BACKUP_CHAVE
node ops/operations/backup.mjs restaurar "$HOME/Downloads/<arquivo>.tgz.gbb" "$HOME/revy-aberto"
```

No Windows, no PowerShell, rode a primeira parte:

```powershell
git clone https://github.com/gacherubini/revy-agents.git
cd revy-agents
$env:BACKUP_CHAVE = Read-Host "Chave do backup"
```

Quando aparecer `Chave do backup:`, cole a chave e aperte Enter. Depois rode a segunda parte:

```powershell
node ops/operations/backup.mjs restaurar "$HOME\Downloads\<arquivo>.tgz.gbb" "$HOME\revy-aberto"
```

`restaurado` quer dizer que abriu. `chave errada ou arquivo corrompido` quer dizer que a chave não é a dessa cópia, ou que o arquivo não
baixou inteiro. Na pasta ficam os seus arquivos e a memória, o banco (`brain-banco.dump`) e os logins, agora **sem cifra**: apague-a
quando terminar, e feche o terminal.

Isso só abre a cópia; quem a põe de volta é o [app](#restaurar-no-app). A de um servidor sem Docker volta à mão, na ordem que está no começo
de [`ops/operations/backup.mjs`](../ops/operations/backup.mjs). Não copie nada por cima de um Revy Agents em uso.
