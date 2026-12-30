## Findings
None.

Os dois pontos do relatório anterior (S1 e S2) eram só observações, sem achado aberto. O diff novo não mexeu neles.

O diff novo muda uma coisa. Depois de `None.`, qualquer linha sem marcador que negue bloqueio, como "I checked the code and found nothing blocking.", passa a abrir a lista do que foi conferido. Antes, só abria uma linha terminada em `:`. Sob essa linha, um item de lista só vira achado se começar com número de achado ou com peso. Li o código em volta e não achei caminho concreto de exploração.

- **Linha que bloqueia de verdade continua bloqueando.**
  - Um item com número ou peso ("R3 blocking: ...") ainda vira achado bloqueante.
  - Uma linha sem marcador que afirme bloqueio depois da lista também.
  - Uma linha que nega num trecho e afirma em outro ("No blocking issues, but this is blocking") não abre o conferido, porque `dizBloqueante` é falso só quando o que sobra depois das negações não é bloqueio.
  - Sem `None.` antes, o parágrafo não abre nada. Os testes novos cobrem esses casos.
- **O que o diff deixa passar.** Um item de lista sem número e sem peso, sob uma linha que nega bloqueio depois de `None.`, e que diga em palavras que algo bloqueia, é descartado. Quem escreve o relatório é o revisor, e ele já poderia escrever só `None.`, então o diff não dá poder novo a ninguém. Fica como observação, não como achado.
- **Expressão regular.** As palavras novas ("find", "found", "see", "paths", "achei", "caminhos" e parecidas) só ampliam uma lista fixa de alternativas. Não há trecho que repita sem limite, então não há risco de travar. A versão sem a opção global não guarda estado entre linhas.
- **Segredos, dependências e workflows.** O diff mexe em `stages.mjs`, num teste, num texto de documentação e num texto de exemplo. Nenhum traz segredo ou dado pessoal. Não há mudança de dependência, configuração ou workflow.
