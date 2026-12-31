## Findings
None.

Este card não abre nenhuma falha de segurança. O relatório anterior também não tinha achado aberto, então não há nada para repetir. Esta é a verificação do card inteiro depois da junção com a main.

- **Junção:** o `release.yml` manteve tudo o que a main trouxe. O passo que move a `estavel`, o `light-package` (que roda quando a tag mudou e usa `secrets: inherit`) e a fila `release` estão como antes. O card só acrescentou as saídas do job `release` e os jobs `site` e `summary`. O `light-package` continua sem receber os segredos da Cloudflare de outro jeito. O `site-publico.yml` só teve o comentário trocado.
- **Commit publicado:** o `ref` passado ao site vem da saída `sha` do job de liberação. Esse valor é calculado por `release.mjs` e pelo passo do app, e o texto que a pessoa digita no campo "commit" não vai direto para ele. No site, o `ref` só escolhe o commit do `checkout`. O resumo lê o `sha` e o resultado do site por variáveis de ambiente, e não dentro do texto do script. Nada de fora chega a um comando.
- **Segredos:** o job `site` passa só `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`, sem `inherit`. O `RELEASES_TOKEN` e o token com permissão de escrita não chegam ao site. O site roda com `contents: read` e o resumo com `permissions: {}`. Os segredos não aparecem em log, erro nem resumo.
- **Quando o site roda:** o `if` do site não usa `always()`. Por isso, se o job de liberação falhar, por exemplo se falhar ao mover a tag, o site é pulado, mesmo com a `action` já gravada. Uma recusa (`refuse`) também não casa com a lista. O site só roda depois que a tag foi movida ou quando o commit já estava liberado.
- **Gatilhos e filas:** o `release.yml` continua com `workflow_dispatch` e o `site-publico.yml` com `workflow_call` e `workflow_dispatch`. As filas `release` e `site-publico` têm nomes diferentes, então uma não trava a outra.
- **Documentação e teste:** os textos só descrevem o novo comportamento. O teste novo checa o `if`, a lista de segredos e as permissões, e não cria acesso novo.

O `site-publico.yml` já aceitava, antes deste card, qualquer commit digitado à mão em "Run workflow", por quem tem acesso de escrita. O card não mudou isso nem passou a alcançar mais coisa, então não conta como achado.
