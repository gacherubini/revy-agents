# Login da equipe: cada pessoa com a própria conta

*[In English](en/team-login.md)*

Você liga um sistema da empresa uma vez, e cada pessoa da equipe entra nele com a conta dela. Ninguém usa a sua conta nem a de um colega,
e cada um vê só o que a própria conta deixa.

## Como funciona

1. Em **Conexões**, ligue o sistema pelo endereço e marque **A equipe usa**. Se ele já está ligado, use a mesma chave na lista
   **Sistemas ligados**. Sistema que não pede login não pode ser marcado: ele não teria como saber quem está pedindo.
2. A pessoa pede algo daquele sistema no WhatsApp ou no Telegram. Se ainda não entrou, recebe um link só dela, na conversa particular.
   Para isso, o WhatsApp ou o Telegram dela precisa estar cadastrado em **Pessoas**.
3. Ela abre o link, confere o nome do sistema e o dela, e toca em **Entrar**. O login é no site do próprio sistema.
4. Depois de autorizar, ela toca em **Voltar para o WhatsApp** (ou Telegram) e envia a mensagem que já vai escrita. O Revy responde que a
   conta está ligada, e ela pede de novo o que queria. Se o aplicativo não abrir, a página tem a mensagem para copiar.

Ninguém copia token, e a senha não passa pela conversa nem pelo Revy.

São 10 minutos para cada parte: tocar em **Entrar**, terminar no site do sistema e enviar a confirmação. Se o tempo acabar, nenhuma conta
é ligada, e basta pedir de novo para receber outro link.

O link funciona uma vez. Abrir a página não gasta o link; tocar em **Entrar** gasta. A confirmação só vale vinda da conversa particular da
pessoa para quem o link foi feito, então abrir o link de um colega não liga a conta de ninguém.
A volta do login também só vale no mesmo navegador em que ela tocou em **Entrar**: se o sistema abrir outro navegador para o login, nada é ligado,
e a página pede para pedir outro link.

## O que acontece no seu caso

| O painel | O login da equipe |
|---|---|
| Tem endereço na internet, sem Cloudflare Access | Funciona. Não há nada a fazer. |
| Não tem endereço na internet | Nenhum link sai. Você cola um token para cada pessoa. |
| Tem endereço, atrás do Cloudflare Access | A pessoa para na tela do Access até você liberar as páginas do login. |

### Sem endereço na internet

É o caso do painel que só abre no próprio computador, na rede de casa ou por um túnel SSH. O link não teria para onde apontar, então o Revy
não manda nenhum, e o agente diz à pessoa para falar com você.

Há dois caminhos:

- **Dar um endereço ao painel.** Veja [Um endereço seu, com HTTPS](docker.md#um-endereço-seu-com-https) ou, num servidor novo,
  [instalar.md](instalar.md).
- **Colar um token por pessoa.** Gere o token na conta dela, no site do sistema. Em **Pessoas**, abra a ficha dela, vá à aba **Acesso** e
  cole no bloco **Sistemas da equipe**. O Revy confere o token no sistema antes de guardar. Ele vale só para aquela pessoa e não aparece de
  novo na tela.

O token por pessoa serve também para o sistema que não tem login automático, mesmo com o painel na internet. Nele também não sai link: o
agente diz à pessoa para falar com você.

### Atrás do Cloudflare Access

O Access pede o login dele antes de deixar alguém chegar ao painel, e em geral só você está na lista. A pessoa abre o link e não passa dali:
o link não é gasto e nenhum acesso é guardado. Para o login funcionar, libere **um caminho só**, no endereço do painel:

```
/team-login/*
```

Ele cobre tudo o que o navegador da pessoa pede ao painel, da entrada à volta:

| Endereço | Para quê |
|---|---|
| `/team-login/<link>` | a página do link e o botão **Entrar** |
| `/team-login/return` | a volta do site do sistema, com a mensagem de confirmação |
| `/team-login/static/…` | o visual dessas páginas: estilo, letras, ícone e o botão de copiar |

Na Cloudflare:

1. Abra **Zero Trust** > **Access controls** > **Applications**. No menu da aplicação do painel, escolha **Edit**.
2. Em **Destinations**, na parte **Public path overrides**, escolha **Manage public paths**.
3. No endereço do painel, escreva `/team-login/*` e escolha **Add path pattern**. O `/*` do fim é necessário: sem ele, as páginas continuam
   fechadas. Se a aplicação também tem o endereço dos apps do Desenvolvedor, não mexa nele.
4. Escolha **Apply** e depois **Save** na aplicação. Antes do **Save**, nada muda.

Para conferir, use uma janela anônima, com o endereço do seu painel:

- `https://painel.exemplo.com.br/team-login/teste` mostra "Este link não vale mais", sem pedir o login do Access;
- `https://painel.exemplo.com.br/` continua pedindo o login do Access.

**O que continua protegido:** todo o resto. O painel, a tela de senha (`/entrar`), os dados (`/api/`) e a volta do seu próprio login nos
sistemas seguem atrás do Access. Não libere nenhum deles: o login da equipe não os usa.

**O que fica aberto:** só essas páginas, e elas não abrem o painel. Sem um link que ainda valha, elas não mostram nome de pessoa nem de
sistema. Quem tem o link vê o nome da pessoa, o do sistema e o site onde a senha é digitada.

Os passos são os da [documentação da Cloudflare](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/#make-specific-paths-public),
em inglês.

## Como tirar o acesso

- **De uma pessoa, num sistema:** em **Pessoas**, na ficha dela, desconecte no bloco **Sistemas da equipe**. Ali você também vê quem já
  entrou e manda o link de novo.
- **De uma pessoa, em tudo:** remova a pessoa. Os acessos dela saem junto.
- **De toda a equipe, num sistema:** em **Conexões**, desligue **A equipe usa**. A tela diz antes quem perde o acesso, e você continua
  usando com a sua conta.

O Revy apaga o acesso aqui e pede ao sistema para cortar também. Se o sistema não confirmar, a tela avisa, para você conferir lá. Um token
colado o Revy não consegue cortar no sistema: apague-o também no site dele.
