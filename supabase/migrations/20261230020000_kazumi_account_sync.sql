-- Keep Kazumi account linkage separate from the legacy Rone role/server fields.
alter table public.overlay_configs
  add column if not exists kazumi_game_id text,
  add column if not exists kazumi_server_id text,
  add column if not exists kazumi_data jsonb,
  add column if not exists kazumi_synced_at timestamptz,
  add column if not exists kazumi_last_attempt_at timestamptz,
  add column if not exists kazumi_last_error text;

create index if not exists overlay_configs_kazumi_user_idx
  on public.overlay_configs (user_id)
  where kazumi_data is not null;
