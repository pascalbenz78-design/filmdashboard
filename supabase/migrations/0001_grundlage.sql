-- Filmdashboard: Tabellen, Zugriffsschutz und Übernahme der Filmdaten.

-- Wer darf hinein? Genau die hier eingetragenen Konten, nicht jedes angemeldete.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table private.inhaber (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table private.inhaber enable row level security;
revoke all on private.inhaber from public, anon, authenticated;

create function private.ist_inhaber() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.inhaber where user_id = (select auth.uid()));
$$;
revoke all on function private.ist_inhaber() from public, anon;
grant execute on function private.ist_inhaber() to authenticated;

-- Filmdaten. Nur der Datenabruf schreibt hier.
create table public.filme (
  tmdb_id integer primary key,
  imdb_id text not null,
  titel text,
  originaltitel text,
  jahr smallint,
  dauer smallint,
  genres text[] not null default '{}',
  fsk_quelle smallint check (fsk_quelle in (0, 6, 12, 16, 18)),
  imdb_note numeric(3, 1),
  imdb_stimmen integer,
  darsteller text[] not null default '{}',
  regie text[] not null default '{}',
  plakat text,
  inhalt_tmdb text,
  netflix boolean not null default false,
  disney boolean not null default false,
  aktiv boolean not null default true,
  neu_seit date,
  zuletzt_verfuegbar date not null default current_date
);

create table public.zusammenfassungen (
  tmdb_id integer primary key references public.filme (tmdb_id),
  text text not null,
  pruefen boolean not null default false,
  erstellt_am timestamptz not null default now()
);

-- Einträge von Hand. Der Datenabruf fasst diese Tabelle nie an.
create table public.fsk_von_hand (
  tmdb_id integer primary key references public.filme (tmdb_id),
  fsk smallint not null check (fsk in (0, 6, 12, 16, 18)),
  geaendert_am timestamptz not null default now()
);

create table public.markierungen (
  tmdb_id integer primary key references public.filme (tmdb_id),
  gesehen boolean not null default false,
  merkliste boolean not null default false,
  geaendert_am timestamptz not null default now()
);

create table public.laeufe (
  id bigint generated always as identity primary key,
  beendet_am timestamptz not null default now(),
  erfolgreich boolean not null,
  meldung text,
  zahlen jsonb not null default '{}'
);

alter table public.filme enable row level security;
alter table public.zusammenfassungen enable row level security;
alter table public.fsk_von_hand enable row level security;
alter table public.markierungen enable row level security;
alter table public.laeufe enable row level security;

revoke all on public.filme, public.zusammenfassungen, public.fsk_von_hand,
  public.markierungen, public.laeufe from public, anon, authenticated;

grant select on public.filme, public.zusammenfassungen, public.laeufe to authenticated;
grant select, insert, update, delete on public.fsk_von_hand, public.markierungen to authenticated;
grant select, insert, update, delete on public.filme, public.zusammenfassungen,
  public.fsk_von_hand, public.markierungen, public.laeufe to service_role;

create policy inhaber_liest on public.filme
  for select to authenticated using ((select private.ist_inhaber()));
create policy inhaber_liest on public.zusammenfassungen
  for select to authenticated using ((select private.ist_inhaber()));
create policy inhaber_liest on public.laeufe
  for select to authenticated using ((select private.ist_inhaber()));
create policy inhaber_alles on public.fsk_von_hand
  for all to authenticated
  using ((select private.ist_inhaber())) with check ((select private.ist_inhaber()));
create policy inhaber_alles on public.markierungen
  for all to authenticated
  using ((select private.ist_inhaber())) with check ((select private.ist_inhaber()));

-- Übernimmt einen vollständigen Abruf in einem Zug. Schlägt etwas fehl,
-- bleibt der alte Stand unverändert.
create function public.filme_uebernehmen(p_filme jsonb, p_zahlen jsonb, p_erzwingen boolean default false)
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
    into neu_netflix, neu_disney from jsonb_array_elements(p_filme) f;
  erster_lauf := not exists (select 1 from public.filme);

  if neu_netflix = 0 or neu_disney = 0 then
    raise exception 'Ein Anbieter liefert keine Filme';
  end if;
  if not p_erzwingen and (neu_netflix < alt_netflix * 0.8 or neu_disney < alt_disney * 0.8) then
    raise exception 'Auffaellig wenige Filme';
  end if;

  insert into public.filme as alt (
    tmdb_id, imdb_id, titel, originaltitel, jahr, dauer, genres, fsk_quelle,
    imdb_note, imdb_stimmen, darsteller, regie, plakat, inhalt_tmdb, netflix, disney, neu_seit)
  select n.tmdb_id, n.imdb_id, n.titel, n.originaltitel, n.jahr, n.dauer, n.genres, n.fsk_quelle,
    n.imdb_note, n.imdb_stimmen, n.darsteller, n.regie, n.plakat, n.inhalt_tmdb, n.netflix, n.disney,
    case when erster_lauf then null else current_date end
  from jsonb_to_recordset(p_filme) as n (
    tmdb_id integer, imdb_id text, titel text, originaltitel text, jahr smallint, dauer smallint,
    genres text[], fsk_quelle smallint, imdb_note numeric, imdb_stimmen integer,
    darsteller text[], regie text[], plakat text, inhalt_tmdb text, netflix boolean, disney boolean)
  on conflict (tmdb_id) do update set
    imdb_id = excluded.imdb_id, titel = excluded.titel, originaltitel = excluded.originaltitel,
    jahr = excluded.jahr, dauer = excluded.dauer, genres = excluded.genres,
    fsk_quelle = excluded.fsk_quelle, imdb_note = excluded.imdb_note,
    imdb_stimmen = excluded.imdb_stimmen, darsteller = excluded.darsteller, regie = excluded.regie,
    plakat = excluded.plakat, inhalt_tmdb = excluded.inhalt_tmdb,
    netflix = excluded.netflix, disney = excluded.disney,
    neu_seit = case when alt.aktiv then alt.neu_seit else current_date end,
    aktiv = true, zuletzt_verfuegbar = current_date;

  update public.filme set aktiv = false
  where aktiv and tmdb_id not in (select (f ->> 'tmdb_id')::integer from jsonb_array_elements(p_filme) f);

  -- TMDB erlaubt höchstens 6 Monate Zwischenspeicherung.
  update public.filme set titel = null, originaltitel = null, jahr = null, dauer = null,
    genres = '{}', fsk_quelle = null, darsteller = '{}', regie = '{}', plakat = null, inhalt_tmdb = null
  where not aktiv and zuletzt_verfuegbar < current_date - interval '5 months';

  insert into public.laeufe (erfolgreich, zahlen) values (true, p_zahlen);
end;
$$;
revoke all on function public.filme_uebernehmen(jsonb, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.filme_uebernehmen(jsonb, jsonb, boolean) to service_role;
