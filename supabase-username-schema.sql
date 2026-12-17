-- Run once in Supabase Dashboard > SQL Editor.
-- Stores the unique username-to-email mapping used by the server login API.
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,24}$'),
  email text not null,
  created_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;
revoke all on public.user_profiles from anon, authenticated;
grant all on public.user_profiles to service_role;
