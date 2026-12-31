-- A chat waiting for the Claude limit to reset (issue #158, site/server/chat-wait.mjs): the message that hit the limit, which the
-- dashboard sends again at `resume_at`. `sending` is set before the send, so a restart midway never sends it twice.
create table chat_waits (
  chat uuid primary key,
  person text not null,
  resume_at timestamptz not null,
  turn jsonb not null,
  state text not null default 'waiting' check (state in ('waiting', 'sending')),
  again boolean not null default false,
  created timestamptz not null default now()
);
-- One waiting chat per person: each send uses their plan.
create unique index chat_waits_one_per_person on chat_waits (person) where state = 'waiting';
