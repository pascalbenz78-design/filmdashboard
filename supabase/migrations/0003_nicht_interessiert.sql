-- Filme, die nicht interessieren, werden ausgeblendet und nie vorgeschlagen.
alter table public.markierungen add column uninteressant boolean not null default false;
