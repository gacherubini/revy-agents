# Revy Agents · site

Página de apresentação do Revy Agents, em português (`/`) e inglês (`/en/`). HTML, CSS e JS puros, sem build.

- `public/index.html` e `public/en/index.html`: a página em cada língua.
- `public/js/conversations.js` e `conversations.en.js`: a demo, a comparação, o bloco de empresas e a fábrica de software.
- `public/js/threads.js`: o fundo da primeira tela. Fios de luz saem de cada agente, na cor `--luz` dele, e desenham o "r" da marca.
- `public/js/texts.js`: os textos curtos que o `site.js` usa.

Rodar aqui: `npx serve public -l 5174`.

## Publicar

O site sai sozinho pelo GitHub Actions. Ninguém precisa rodar comando.

- **Prévia** (`.github/workflows/site-previa.yml`): a cada merge na `main` que mexe em `landing/`, o site vai para https://preview.revyapp.pages.dev. O endereço é sempre o mesmo. O site público não muda, e a prévia não aparece no Google (`X-Robots-Tag: noindex`). Se duas prévias saírem seguidas, a mais nova vence. Também dá para rodar em Actions, "Site preview", **Run workflow**.
- **Público** (`.github/workflows/site-publico.yml`): publica https://revyapp.com.br exatamente do commit liberado. Quem chama é o botão "Liberar" (`release.yml`), logo depois de a tag `estavel` apontar para o commit. Se o "Liberar" recusa ou falha antes disso, o site não muda. Se só o site falhar, o app e o motor continuam liberados, e o resumo do "Liberar" diz que o site ficou na versão anterior. Para publicar de novo: apertar "Liberar" outra vez no mesmo commit (só o site sai de novo), ou Actions, "Public site", **Run workflow**, com o commit. Uma publicação espera a outra terminar.
- **Botões de baixar**: apontam para `/baixar/windows`, `/baixar/mac-arm` e `/baixar/mac-intel`, nas duas línguas. A função `functions/baixar/[plataforma].js` pergunta ao GitHub a última versão publicada de `gacherubini/revy-releases` e manda para o instalador certo. Ela guarda a resposta por 10 minutos. Rascunho e pré-lançamento ficam de fora. Se algo falhar, a pessoa cai na página da última versão. Nunca é preciso trocar link a cada versão.

Só `public/` e `functions/` vão para o ar. Os dois workflows rodam de dentro desta pasta. Por isso a pasta `functions/` vai junto.

### Chave da Cloudflare

Sem estes dois segredos, os dois workflows param logo no começo e dizem qual falta. Faça uma vez só:

1. **Criar a chave.** Na Cloudflare, abra o ícone da sua conta, **My Profile**, **API Tokens**, **Create Token**, **Create Custom Token**.
   - Nome: `revyapp-github`.
   - Permissions: **Account** › **Cloudflare Pages** › **Edit**. Só essa.
   - Account Resources: **Include** › a sua conta.
   - **Continue to summary**, **Create Token**. Copie a chave que aparece: ela só é mostrada uma vez.
2. **Achar o número da conta.** No painel da Cloudflare, abra **Workers & Pages**. O **Account ID** fica na coluna da direita. Ele também aparece no endereço do navegador, logo depois de `dash.cloudflare.com/`.
3. **Guardar no GitHub.** No repositório `gacherubini/revy-agents`, abra **Settings**, **Secrets and variables**, **Actions**, **New repository secret**. Crie dois:
   - `CLOUDFLARE_API_TOKEN`: a chave do passo 1.
   - `CLOUDFLARE_ACCOUNT_ID`: o número do passo 2.
4. **Testar.** Em **Actions**, "Site preview", **Run workflow**. Quando ficar verde, abra https://preview.revyapp.pages.dev.

A chave fica só nos segredos do GitHub. Ela nunca vai num arquivo, numa conversa ou num print. PR de fork não roda esses workflows e não vê os segredos. Se a chave vazar, apague-a em **API Tokens** e crie outra.

Na Cloudflare, a branch de produção do projeto `revyapp` deve ser `main` (Workers & Pages, `revyapp`, Settings). Publicar com outro `--branch` gera uma prévia, e não o site público.

### Só em emergência

Se o GitHub Actions estiver fora do ar, de dentro desta pasta: `npx wrangler pages deploy public --project-name revyapp --branch main`. Isso publica o que está no seu computador, e não o commit liberado.

Endereço: https://revyapp.com.br

- **Mudou algo em `css/` ou `js/`?** Aumente o `?v=` nos três HTML e nos `import` do `site.js`, todos com o mesmo número. A Cloudflare segura esses arquivos por 4 horas no navegador, e sem isso quem já visitou vê a página nova com o estilo antigo.
- `public/_redirects`: as páginas legais do produto que morava neste domínio continuam abrindo.
- O endereço antigo (`revy-agents.g-cherubini.workers.dev`) só leva para o novo: `npx wrangler deploy`, que publica `old-address/`.
- Voltar atrás: no painel da Cloudflare, Pages, `revyapp`, Deployments, Rollback.
