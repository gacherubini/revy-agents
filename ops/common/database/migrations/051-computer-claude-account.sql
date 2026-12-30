-- The Claude account signed in on the person's computer, as it last said: { state, email, plan, org }. Null: it never said (an app from before this).
alter table developer_computers add column claude jsonb;
