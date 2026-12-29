-- ============================================================================
-- Sanctuary OS — Entertainment Hub Schema (Supabase PostgreSQL + RLS + Realtime)
-- Every table is prefixed with `entertainment_` (except shared `os_app_summaries`).
-- Every row is strictly scoped by `user_id uuid references auth.users(id)` with
-- Row Level Security enforcing `auth.uid() = user_id`.
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. User budget configuration, taper schedule, and 24-hour anti-impulse queue
create table if not exists public.entertainment_budgets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  start_date date not null default current_date,
  reset_hour int not null default 4 check (reset_hour >= 0 and reset_hour <= 23),
  base_daily_minutes int not null default 480 check (base_daily_minutes >= 15 and base_daily_minutes <= 960),
  red_subcap_minutes int not null default 30 check (red_subcap_minutes >= 0 and red_subcap_minutes <= 480),
  tier_multipliers jsonb not null default '{"red": 2.5, "amber": 1.0, "green": 0.0}'::jsonb,
  taper_schedule jsonb not null default '[
    {"label": "Phase 1 · Habit Shift", "startDay": 1, "endDay": 14, "dailyMinutes": 480},
    {"label": "Phase 2 · Step Down", "startDay": 15, "endDay": 28, "dailyMinutes": 360},
    {"label": "Phase 3 · Deep Focus", "startDay": 29, "endDay": 42, "dailyMinutes": 270},
    {"label": "Phase 4 · Maintenance", "startDay": 43, "endDay": 9999, "dailyMinutes": 180}
  ]'::jsonb,
  strict_mode boolean not null default false,
  calm_grayscale boolean not null default true,
  hide_shorts boolean not null default true,
  pending_changes jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. Daily shared entertainment ledger (one row per user + logical budget day)
create table if not exists public.entertainment_ledgers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  ledger_date date not null,
  starting_credits_sec int not null,
  red_raw_sec int not null default 0,
  amber_raw_sec int not null default 0,
  green_raw_sec int not null default 0,
  weighted_spent_sec int not null default 0,
  remaining_credits_sec int not null,
  is_locked boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, ledger_date)
);

-- 3. Curated media library (YouTube channels/videos, books, TikTok saved queue, watchlist, games, articles)
create table if not exists public.entertainment_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('yt_channel', 'yt_video', 'short_creator', 'book', 'bookmark', 'news_feed', 'tiktok_saved', 'watchlist', 'game', 'article')),
  title text not null,
  subtitle text not null default '',
  url text not null default '',
  thumbnail_url text not null default '',
  tier text not null check (tier in ('red', 'amber', 'green')),
  status text not null default 'queued' check (status in ('queued', 'in_progress', 'completed')),
  progress_current int not null default 0,
  progress_total int not null default 0,
  notes text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Individual usage sessions across Windows PC and Android
create table if not exists public.entertainment_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  device_platform text not null check (device_platform in ('windows', 'android', 'web')),
  source_type text not null,
  item_title text not null,
  tier text not null check (tier in ('red', 'amber', 'green')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  raw_seconds int not null default 0,
  weighted_seconds int not null default 0
);

-- 5. Hard OS-level enforcement rules (Windows Tauri watchdog + browser guard + Android Kotlin blocker)
create table if not exists public.entertainment_enforcement_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('windows', 'android', 'both')),
  match_type text not null check (match_type in ('domain', 'process', 'package')),
  identifier text not null,
  label text not null,
  mode text not null check (mode in ('block_always', 'track_and_lock', 'whitelist_free')),
  tier text not null check (tier in ('red', 'amber', 'green')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- 6. Connected devices (heartbeat for PC + Android sync status)
create table if not exists public.entertainment_devices (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  platform text not null check (platform in ('windows', 'android', 'web')),
  enforcer_active boolean not null default false,
  last_heartbeat_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- 7. Shared Sanctuary OS Launcher Summary table (idempotent)
create table if not exists public.os_app_summaries (
  user_id uuid not null references auth.users(id) on delete cascade,
  app_id text not null,
  headline text not null,
  metric_label text not null,
  metric_value text not null,
  badge_text text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, app_id)
);

-- Helpful indexes
create index if not exists idx_ent_ledgers_user_date on public.entertainment_ledgers (user_id, ledger_date desc);
create index if not exists idx_ent_items_user_cat on public.entertainment_items (user_id, category, status);
create index if not exists idx_ent_sessions_user_time on public.entertainment_sessions (user_id, started_at desc);

-- Enable strict Row Level Security on EVERY table
alter table public.entertainment_budgets enable row level security;
alter table public.entertainment_ledgers enable row level security;
alter table public.entertainment_items enable row level security;
alter table public.entertainment_sessions enable row level security;
alter table public.entertainment_enforcement_rules enable row level security;
alter table public.entertainment_devices enable row level security;
alter table public.os_app_summaries enable row level security;

-- Drop-and-recreate idempotent RLS policies enforcing auth.uid() = user_id
drop policy if exists "entertainment_budgets_owner" on public.entertainment_budgets;
create policy "entertainment_budgets_owner" on public.entertainment_budgets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "entertainment_ledgers_owner" on public.entertainment_ledgers;
create policy "entertainment_ledgers_owner" on public.entertainment_ledgers
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "entertainment_items_owner" on public.entertainment_items;
create policy "entertainment_items_owner" on public.entertainment_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "entertainment_sessions_owner" on public.entertainment_sessions;
create policy "entertainment_sessions_owner" on public.entertainment_sessions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "entertainment_enforcement_rules_owner" on public.entertainment_enforcement_rules;
create policy "entertainment_enforcement_rules_owner" on public.entertainment_enforcement_rules
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "entertainment_devices_owner" on public.entertainment_devices;
create policy "entertainment_devices_owner" on public.entertainment_devices
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "os_app_summaries_owner" on public.os_app_summaries;
create policy "os_app_summaries_owner" on public.os_app_summaries
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Idempotent Realtime publication registration
do $$
begin
  alter publication supabase_realtime add table public.entertainment_budgets;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.entertainment_ledgers;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.entertainment_items;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.entertainment_enforcement_rules;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.entertainment_devices;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.os_app_summaries;
exception when duplicate_object then null;
end $$;
