-- Pegar todo este bloque en Supabase -> SQL Editor -> Run
create table if not exists public.app_config (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_config enable row level security;

-- Solo usuarios autenticados pueden leer (nadie anonimo de internet puede ver tus links)
drop policy if exists "Solo usuarios autenticados leen config" on public.app_config;
create policy "Solo usuarios autenticados leen config"
  on public.app_config
  for select
  to authenticated
  using (true);

-- OPCIONAL (mas estricto): cambia el policy de arriba por este usando tus dos emails reales:
-- create policy "Solo Matias y Sabri"
--   on public.app_config
--   for select
--   to authenticated
--   using ((auth.jwt() ->> 'email') in ('tu_email@gmail.com', 'email_de_sabri@gmail.com'));

-- Carga inicial (reemplaza los valores antes de darle Run):
insert into public.app_config (id, data)
values (
  'main',
  '{
    "tmdb_api_key": "TU_TMDB_API_KEY",
    "addons": [
      { "name": "Latinobrid", "manifestUrl": "https://TU_ADDON_LATINOBRID/manifest.json" },
      { "name": "LatinoBox", "manifestUrl": "https://TU_ADDON_LATINOBOX/manifest.json" },
      { "name": "Torrentio", "manifestUrl": "https://TU_ADDON_TORRENTIO/manifest.json" },
      { "name": "Nuvia", "manifestUrl": "https://nuvia.jns.lol/stremio/manifest.json" }
    ],
    "xtream_servers": [
      { "label": "StarLatino", "server": "http://starlatino.tv:8880", "user": "TU_USUARIO" },
      { "label": "SuperXLatino", "server": "http://superxlatino.com:8880", "user": "TU_USUARIO" }
    ]
  }'::jsonb
)
on conflict (id) do update
set data = excluded.data,
    updated_at = now();
