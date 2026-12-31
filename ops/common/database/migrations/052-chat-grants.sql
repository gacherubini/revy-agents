-- The owner hands named tasks to the Developer chat agent until they end (ops/pipeline/grant.mjs). Only the server writes a grant, from the
-- owner's own message in this chat or their tap on the `cuidar-tarefas` confirmation. `message`: the owner text it came from, or the confirmation they tapped.
create table chat_grants (
  id uuid primary key,
  chat uuid not null,
  person text not null,
  agent text not null,
  tasks bigint[] not null,
  message jsonb not null,
  state text not null default 'active' check (state in ('active', 'ended', 'stopped')),
  why text,
  created timestamptz not null default now(),
  ended timestamptz,
  -- A granted task the agent stopped acting on (ops/pipeline/grant.mjs): the same failure 3 times, or a blocking finding the team did not
  -- resolve. { "<task>": "repetiu" | "achado" }. The task stays in the grant, but every decision on it is the owner's again.
  held jsonb not null default '{}'
);
-- One active grant per chat: a new owner message widens it.
create unique index chat_grants_one_active on chat_grants (chat) where state = 'active';

alter table esteira_confirmacoes drop constraint esteira_confirmacoes_acao_check;
alter table esteira_confirmacoes add constraint esteira_confirmacoes_acao_check
  check (acao in ('aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar', 'criar', 'lembrar', 'reverter-main', 'corrigir-main', 'mandar-main', 'cuidar-tarefas'));
