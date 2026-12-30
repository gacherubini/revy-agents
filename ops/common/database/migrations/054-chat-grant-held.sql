-- A granted task the agent stopped acting on (ops/pipeline/grant.mjs): the same failure 3 times, or a blocking finding the team did not
-- resolve. { "<task>": "repetiu" | "achado" }. The task stays in the grant, but every decision on it is the owner's again.
alter table chat_grants add column held jsonb not null default '{}';
