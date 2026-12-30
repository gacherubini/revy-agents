-- A stable id per message: `ordem` is renumbered when a save puts a message in the middle, so the dashboard's page cursor
-- ("before this message") is the id, which moves with the row. Existing rows get theirs now.
alter table mensagens add column mid bigint generated always as identity;
create unique index mensagens_mid on mensagens (mid);
