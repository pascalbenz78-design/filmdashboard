-- Gesehene und gemerkte Filme bleiben mit frischen Angaben erhalten (aktiv = false), auch wenn
-- kein Anbieter sie mehr führt. TMDB-Angaben dürfen höchstens sechs Monate alt werden.
alter table public.filme add column aufgefrischt_am date not null default current_date;
update public.filme set aufgefrischt_am = zuletzt_verfuegbar;

create or replace function public.filme_uebernehmen(p_filme jsonb, p_zahlen jsonb, p_erzwingen boolean default false)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  alt_netflix integer; alt_disney integer;
  neu_netflix integer; neu_disney integer;
  erster_lauf boolean;
begin
  select count(*) filter (where netflix), count(*) filter (where disney)
    into alt_netflix, alt_disney from public.filme where aktiv;
  select count(*) filter (where (f ->> 'netflix')::boolean),
         count(*) filter (where (f ->> 'disney')::boolean)
    into neu_netflix, neu_disney from jsonb_array_elements(p_filme) f
    where coalesce((f ->> 'aktiv')::boolean, true);
  erster_lauf := not exists (select 1 from public.filme);

  if neu_netflix = 0 or neu_disney = 0 then
    raise exception 'Ein Anbieter liefert keine Filme';
  end if;
  if not p_erzwingen and (neu_netflix < alt_netflix * 0.8 or neu_disney < alt_disney * 0.8) then
    raise exception 'Auffaellig wenige Filme';
  end if;

  insert into public.filme as alt (
    tmdb_id, imdb_id, titel, originaltitel, jahr, dauer, genres, laender, fsk_quelle,
    imdb_note, imdb_stimmen, darsteller, regie, plakat, inhalt_tmdb, netflix, disney, aktiv, neu_seit)
  select n.tmdb_id, n.imdb_id, n.titel, n.originaltitel, n.jahr, n.dauer, n.genres, coalesce(n.laender, '{}'), n.fsk_quelle,
    n.imdb_note, n.imdb_stimmen, n.darsteller, n.regie, n.plakat, n.inhalt_tmdb, n.netflix, n.disney, coalesce(n.aktiv, true),
    case when erster_lauf or n.aktiv is false then null else current_date end
  from jsonb_to_recordset(p_filme) as n (
    tmdb_id integer, imdb_id text, titel text, originaltitel text, jahr smallint, dauer smallint,
    genres text[], laender text[], fsk_quelle smallint, imdb_note numeric, imdb_stimmen integer,
    darsteller text[], regie text[], plakat text, inhalt_tmdb text, netflix boolean, disney boolean, aktiv boolean)
  on conflict (tmdb_id) do update set
    imdb_id = excluded.imdb_id, titel = excluded.titel, originaltitel = excluded.originaltitel,
    jahr = excluded.jahr, dauer = excluded.dauer, genres = excluded.genres, laender = excluded.laender,
    fsk_quelle = excluded.fsk_quelle, imdb_note = excluded.imdb_note,
    imdb_stimmen = excluded.imdb_stimmen, darsteller = excluded.darsteller, regie = excluded.regie,
    plakat = excluded.plakat, inhalt_tmdb = excluded.inhalt_tmdb,
    netflix = excluded.netflix, disney = excluded.disney,
    neu_seit = case when excluded.aktiv and not alt.aktiv then current_date else alt.neu_seit end,
    zuletzt_verfuegbar = case when excluded.aktiv then current_date else alt.zuletzt_verfuegbar end,
    aktiv = excluded.aktiv, aufgefrischt_am = current_date;

  update public.filme set aktiv = false, netflix = false, disney = false
  where (aktiv or netflix or disney) and tmdb_id not in (select (f ->> 'tmdb_id')::integer from jsonb_array_elements(p_filme) f);

  -- TMDB erlaubt höchstens 6 Monate Zwischenspeicherung.
  update public.filme set titel = null, originaltitel = null, jahr = null, dauer = null,
    genres = '{}', laender = '{}', fsk_quelle = null, darsteller = '{}', regie = '{}', plakat = null, inhalt_tmdb = null
  where not aktiv and aufgefrischt_am < current_date - interval '5 months';

  insert into public.laeufe (erfolgreich, zahlen) values (true, p_zahlen);
end;
$$;
