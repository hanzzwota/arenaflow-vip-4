-- ArenaFlow multi-account foundation.
-- Keeps the existing overlay_configs row and all current settings intact.
create table if not exists public.mlbb_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  game_id text not null,
  zone_id text not null,
  account_data jsonb not null default '{}'::jsonb,
  session_stats jsonb not null default
    '{"started_at":null,"base_win":0,"base_lose":0,"win":0,"lose":0,"streak_type":null,"streak_count":0,"streak_known":true,"last_results":[]}'::jsonb,
  synced_at timestamptz,
  last_error text,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mlbb_accounts_game_id_check check (game_id ~ '^[0-9]{1,16}$' and game_id !~ '^0+$'),
  constraint mlbb_accounts_zone_id_check check (zone_id ~ '^[0-9]{1,8}$' and zone_id !~ '^0+$'),
  constraint mlbb_accounts_user_game_zone_unique unique (user_id, game_id, zone_id)
);

create index if not exists mlbb_accounts_user_idx
  on public.mlbb_accounts (user_id, created_at desc);

-- At most one active MLBB account per ArenaFlow user.
create unique index if not exists mlbb_accounts_one_active_per_user
  on public.mlbb_accounts (user_id) where is_active = true;

create or replace function public.touch_mlbb_accounts()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists mlbb_accounts_touch on public.mlbb_accounts;
create trigger mlbb_accounts_touch
before update on public.mlbb_accounts
for each row execute function public.touch_mlbb_accounts();

-- Backfill existing AF V1 account as the user's first account.
-- Does not alter or delete the existing overlay_configs row.
insert into public.mlbb_accounts
  (user_id, game_id, zone_id, account_data, synced_at, is_active)
select
  oc.user_id,
  oc.kazumi_game_id,
  oc.kazumi_server_id,
  coalesce(oc.kazumi_data, '{}'::jsonb),
  oc.kazumi_synced_at,
  true
from public.overlay_configs oc
where oc.user_id is not null
  and oc.kazumi_game_id ~ '^[0-9]{1,16}$'
  and oc.kazumi_server_id ~ '^[0-9]{1,8}$'
  and not exists (
    select 1 from public.mlbb_accounts ma
    where ma.user_id = oc.user_id
      and ma.game_id = oc.kazumi_game_id
      and ma.zone_id = oc.kazumi_server_id
  )
  and not exists (
    select 1 from public.mlbb_accounts active
    where active.user_id = oc.user_id and active.is_active = true
  );

alter table public.mlbb_accounts enable row level security;
revoke all on public.mlbb_accounts from anon, authenticated;
grant select, insert, update, delete on public.mlbb_accounts to service_role;
