-- Send to main from the chat (`mandar-main`): the owner confirms on a button when their message alone is not the order.
alter table esteira_confirmacoes drop constraint esteira_confirmacoes_acao_check;
alter table esteira_confirmacoes add constraint esteira_confirmacoes_acao_check
  check (acao in ('aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar', 'criar', 'lembrar', 'reverter-main', 'corrigir-main', 'mandar-main'));
