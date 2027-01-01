-- Stichworte für die spätere Suche per Beschreibung. Sie werden in der App nicht angezeigt.
alter table public.zusammenfassungen add column stichworte text[] not null default '{}';
