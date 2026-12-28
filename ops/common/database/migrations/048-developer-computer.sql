-- The Developer on the person's own computer: which computer a card runs on (null: the server), the computers connected, and the two halves of the link that a
-- restart of the server cannot lose: the answer already given to a request, and what a person did on a card while its computer was away.
create table developer_computers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  platform text not null,
  key_hash text not null unique,
  link_version integer not null,
  created timestamptz not null default now(),
  last_seen timestamptz,
  paused boolean not null default false,
  removed timestamptz
);
alter table esteira_cards add column computer uuid references developer_computers (id);
create index esteira_cards_computer on esteira_cards (computer) where computer is not null;
create table developer_link_answers (
  computer uuid not null references developer_computers (id) on delete cascade,
  id uuid not null,
  answer jsonb not null,
  given timestamptz not null default now(),
  primary key (computer, id)
);
create index developer_link_answers_given on developer_link_answers (given);
create table developer_link_actions (
  id uuid primary key,
  place bigint generated always as identity,
  computer uuid not null references developer_computers (id) on delete cascade,
  card bigint references esteira_cards (numero) on delete cascade,
  name text not null,
  args jsonb not null,
  once boolean not null default false, -- now or never: home takes it (taken_by: that run of the program) before doing it
  taken_by uuid,
  asked timestamptz not null default now(),
  done timestamptz,
  result jsonb
);
create index developer_link_actions_waiting on developer_link_actions (computer, place) where done is null;
