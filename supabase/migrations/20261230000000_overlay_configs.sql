create table if not exists public.overlay_configs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,                       -- disiapkan untuk autentikasi, belum dipakai
  owner_key text not null unique,     -- SHA-256 cookie sesi; satu overlay per sesi
  overlay_id text not null unique default substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 48),
  overlay_name text not null default 'ARENAFLOW',
  game_id text,
  server_id text,
  selected_theme text,
  overlay_settings jsonb not null default '{}',
  animation_settings jsonb not null default '{}',
  state jsonb,                        -- seluruh pengaturan aplikasi, untuk dimuat ulang
  html text not null default '',
  vip_html text not null default '',
  anim jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists overlay_configs_user_id_idx on public.overlay_configs (user_id);

create or replace function public.touch_overlay_configs() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists overlay_configs_touch on public.overlay_configs;
create trigger overlay_configs_touch before update on public.overlay_configs
  for each row execute function public.touch_overlay_configs();

-- RLS tanpa policy: browser (anon/authenticated) ditolak total, hanya backend (service_role) yang boleh
alter table public.overlay_configs enable row level security;
revoke all on public.overlay_configs from anon, authenticated;
grant select, insert, update, delete on public.overlay_configs to service_role;
