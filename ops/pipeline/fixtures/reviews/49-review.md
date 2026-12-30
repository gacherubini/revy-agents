## Findings
None.

Os cinco achados abertos (R1 a R5) foram resolvidos e nenhum continua valendo. Não rodei os testes: só li o diff e o código.
- **R1:** `freios.processos` saiu de `conferirVaga` (inclusive o caso `soUm`) e de `despacharFila`. O código só compara com o limite da máquina (`cardLimit`, `tarefas`, `2 * tarefas`).
- **R2:** `validarEsteira` agora pula `processos`, com qualquer valor, e não dá erro. O valor não volta a ser gravado, então some no próximo Salvar. `agents.mjs` passa por `validarEsteira`, e o resto do bloco de freios fica intacto.
- **R3:** `limitesDaMaquina` não tem mais a opção `teto`. O teste do teto escrito à mão foi removido.
- **R4:**
  - Há teste novo em `many-cards.test.mjs`: com `processos: 1` ou `2` gravado e um computador com folga, a terceira tarefa começa e não fica esperando por falta de lugar.
  - `config.test.mjs` e `agents.test.mjs` cobrem o `processos` antigo.
  - Os testes que ainda usavam o teto foram ajustados: o caso do freio saiu de "no room, one card only", e `many-cards-turn`, `revision`, `chat-card` e `chat-tasks-api` não o usam mais.
  - O teste de QA sem vaga (`pipeline-verify.test.mjs`) agora enche as vagas do `claude` em vez de gravar `processos: 1`.
- **R5:** `ops/pipeline/AGENTS.md` e os comentários em `config.mjs`, `machine-limits.mjs` e `pipeline.mjs` descrevem a regra nova. Não sobrou nenhuma referência ativa ao teto. O que resta são documentos antigos de plano em `docs/superpowers`, que são histórico.

## Security findings
None.

O S1 anterior era só uma observação de que o diff mexia só em testes, e isso mudou: o diff agora tem o código de produção. O que mudou não abre falha. O `processos` vindo do arquivo é descartado sem ser usado, as checagens dos outros freios continuam valendo, e não entra segredo, permissão nem entrada de fora nova.
