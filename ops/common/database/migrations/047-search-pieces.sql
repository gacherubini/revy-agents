-- The search keeps the whole text of a file, in pieces of about a page, and no longer one row with the beginning of it.
-- `place` is the page, slide or sheet; `line`, the number of the piece's first line or row in the file (null where it would say
-- nothing, as in a PDF). `truncated` marks the last piece of a file that passes the ceiling in ops/files/documents.mjs.
-- `words` is the text ready for the search: computing it again for every match took seconds with whole files.
create table search_pieces (
  path text not null,
  piece integer not null,
  signature text not null,
  place text,
  line integer,
  text text not null,
  truncated boolean not null default false,
  words tsvector not null,
  primary key (path, piece)
);
create index search_pieces_words on search_pieces using gin (words);
create index search_pieces_truncated on search_pieces (path) where truncated;

-- One row when every file was read at least once, with the git HEAD of the last sweep. It lives here and not in `busca_estado` because
-- the backup leaves out the data of these two tables together: restored, they are empty and the timer fills them again.
create table search_state (
  id boolean primary key default true check (id),
  head text not null
);

-- `busca_arquivos` and `busca_estado` stay as they are: the search answers from them until the first full read ends, and the previous
-- version, if an update goes back, goes on from where it stopped.
