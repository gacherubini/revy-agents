-- The server wakes the Developer chat agent when a task the owner handed it needs action (ops/pipeline/wake-up.mjs). No model asks
-- "done yet?": a tick reads the new events of the granted tasks and queues one row per chat. `sending` is set before the turn runs,
-- so a restart midway never runs it twice.
alter table chat_grants
  -- The last event read per task: { "<task>": <event id> }. A task starts at the newest event when it joins, so its past never wakes.
  add column seen jsonb not null default '{}',
  -- The spending cap hit during a wake-up: the agent acts on nothing until the owner names the tasks again.
  add column paused text,
  -- The final wake-up (summary) was queued, once, after all the tasks ended.
  add column summed boolean not null default false;

create table chat_wakeups (
  id bigserial primary key,
  chat uuid not null,
  person text not null,
  agent text not null,
  grant_id uuid not null references chat_grants (id) on delete cascade,
  -- [{ "numero": 45, "tipo": "plano" }, ...]: what happened; several events of one chat merge into one row.
  events jsonb not null,
  due timestamptz not null,
  state text not null default 'waiting' check (state in ('waiting', 'sending')),
  created timestamptz not null default now()
);
-- One waiting wake-up per chat: new events join it.
create unique index chat_wakeups_one_waiting on chat_wakeups (chat) where state = 'waiting';
