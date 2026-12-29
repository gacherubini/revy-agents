-- Keep the Portuguese index unchanged and add independent English vectors.
-- The generated column backfills existing pieces and tracks new or updated ones.
alter table search_pieces add column words_en tsvector generated always as (
  to_tsvector('english', coalesce(case when left(place, 9) = 'planilha ' then substring(place from 10) end, '') || ' ' || text)
) stored;
create index search_pieces_words_en on search_pieces using gin (words_en);
create index busca_arquivos_busca_en on busca_arquivos using gin (to_tsvector('english', texto));
create index mensagens_busca_en on mensagens using gin (to_tsvector('english', texto));
