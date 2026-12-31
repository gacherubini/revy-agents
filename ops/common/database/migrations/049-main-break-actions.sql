-- The two buttons on the main break card (issue #101): Desfazer (`reverter-main`) and Corrigir (`corrigir-main`) go through the owner's confirmation too.
alter table esteira_confirmacoes drop constraint esteira_confirmacoes_acao_check;
alter table esteira_confirmacoes add constraint esteira_confirmacoes_acao_check
  check (acao in ('aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar', 'criar', 'lembrar', 'reverter-main', 'corrigir-main'));
