-- Persist session baselines and aggregated Kazumi deltas so refreshes never replay wins.
alter table public.overlay_configs
  add column if not exists kazumi_baseline jsonb not null default '{}',
  add column if not exists kazumi_session jsonb not null default '{}',
  add column if not exists kazumi_history jsonb not null default '[]';

create index if not exists overlay_configs_kazumi_sync_idx
  on public.overlay_configs (kazumi_synced_at)
  where kazumi_data is not null;
