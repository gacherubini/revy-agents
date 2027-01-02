-- The Developer chat may ask the owner to confirm a change of a task's repository (ops/pipeline/confirmations.mjs).
alter table esteira_confirmacoes drop constraint esteira_confirmacoes_acao_check;
alter table esteira_confirmacoes add constraint esteira_confirmacoes_acao_check
  check (acao in ('aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar', 'criar', 'lembrar', 'reverter-main', 'corrigir-main', 'mandar-main', 'cuidar-tarefas', 'trocar-repo'));
