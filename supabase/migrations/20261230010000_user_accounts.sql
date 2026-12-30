create table if not exists public.user_accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);

alter table public.user_accounts enable row level security;
revoke all on public.user_accounts from anon, authenticated;
grant select, insert on public.user_accounts to service_role;
