-- Filme ohne IMDb-Kennung oder IMDb-Bewertung werden mitgeführt und lassen sich in der App einblenden.
alter table public.filme alter column imdb_id drop not null;
