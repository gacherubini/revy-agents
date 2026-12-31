## Findings
None.

Antes eram dois pontos sem achado, S1 e S2, ambos só observações, e nenhum mudou neste diff.

O diff novo faz uma coisa. Quando uma linha sem marcador abre a lista do que foi conferido e nega bloqueio, por exemplo "Checked, nothing blocking:", os itens de lista sob ela só contam se começarem com número de achado ou peso. Conferi o código ao redor e não achei caminho bloqueante.

- **Linha que bloqueia de verdade continua bloqueando.** Sob essa abertura, um item com número ou peso ("R3 blocking: ...", "[blocking] ...") ainda vira achado. Uma linha sem marcador depois da lista também. O cabeçalho precisa negar bloqueio, então "Checked against the spec:" sozinho não protege nada. Os testes novos cobrem esses casos.
- **O que o diff novo deixa passar.** Um item de lista sem número e sem peso, sob uma abertura que nega bloqueio, que diga em palavras que algo bloqueia, é descartado. É o caso do relatório 57 de segurança, e foi decisão do spec. Quem escreve esse texto é o revisor, não alguém de fora. Ele teria que negar bloqueio no cabeçalho e afirmar no item, e o formato novo pede a seção `## Checked` e os números. Não vejo como alguém de fora faça isso por conta própria, então fica como observação e não como achado.
- **Expressão regular.** As palavras novas de negação ("deny", "nega", "negando") só ampliam uma lista de alternativas fixas. A segunda expressão, sem a opção global, não guarda estado entre linhas. Não há risco de travar nem de comportamento estranho.
- **Segredos, dependências e workflows.** O diff mexe em `stages.mjs`, num teste e em dois textos de exemplo. Os textos de exemplo não trazem segredo nem dado pessoal. Não há mudança de dependência, configuração ou workflow.
