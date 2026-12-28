# Revy Agents · site

Página de apresentação do Revy Agents, em português (`/`) e inglês (`/en/`). HTML, CSS e JS puros, sem build.

- `public/index.html` e `public/en/index.html`: a página em cada língua.
- `public/js/conversations.js` e `conversations.en.js`: a demo, a comparação, o bloco de empresas e a fábrica de software.
- `public/js/threads.js`: o fundo da primeira tela. Fios de luz saem de cada agente, na cor `--luz` dele, e desenham o "r" da marca.
- `public/js/texts.js`: os textos curtos que o `site.js` usa.

Rodar aqui: `npx serve public -l 5174`.

## Publicar

De dentro desta pasta: `npx wrangler pages deploy public --project-name revyapp --branch main`. Só `public/` vai para o ar.

Endereço: https://revyapp.com.br

- **Mudou algo em `css/` ou `js/`?** Aumente o `?v=` nos três HTML e nos `import` do `site.js`, todos com o mesmo número. A Cloudflare segura esses arquivos por 4 horas no navegador, e sem isso quem já visitou vê a página nova com o estilo antigo.
- `public/_redirects`: as páginas legais do produto que morava neste domínio continuam abrindo.
- O endereço antigo (`revy-agents.g-cherubini.workers.dev`) só leva para o novo: `npx wrangler deploy`, que publica `old-address/`.
- Voltar atrás: no painel da Cloudflare, Pages, `revyapp`, Deployments, Rollback.
