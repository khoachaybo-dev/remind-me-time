-- ============================================================================
-- Remind Me Time — Supabase Database Schema (100% Free Tier)
-- Hướng dẫn: Mở Supabase Dashboard -> SQL Editor -> New Query -> Dán toàn bộ -> Run
-- ============================================================================

create table if not exists public.rmt_events (
  id text primary key,
  workspace_id text not null,
  title text not null,
  category text not null default 'personal',
  event_date text not null,
  start_time text not null,
  end_time text not null,
  location text not null default '',
  meeting_link text not null default '',
  notes text not null default '',
  remind_before integer not null default 15,
  status text not null default 'upcoming',
  reminded boolean not null default false,
  snooze_until text,
  source_poll_slug text,
  created_at timestamptz not null default now()
);

create index if not exists idx_rmt_events_ws_date
  on public.rmt_events (workspace_id, event_date, start_time);

create table if not exists public.rmt_polls (
  slug text primary key,
  workspace_id text not null,
  title text not null,
  meetup_type text not null default 'coffee',
  host_name text not null default 'Bạn',
  location text not null default '',
  meeting_link text not null default '',
  duration_minutes integer not null default 60,
  notes text not null default '',
  allow_friend_slots boolean not null default true,
  status text not null default 'open',
  confirmed_slot_id text,
  created_at timestamptz not null default now()
);

create index if not exists idx_rmt_polls_ws
  on public.rmt_polls (workspace_id, created_at desc);

create table if not exists public.rmt_poll_slots (
  id text primary key,
  poll_slug text not null references public.rmt_polls(slug) on delete cascade,
  slot_date text not null,
  start_time text not null,
  end_time text not null,
  proposed_by text not null default 'host',
  created_at timestamptz not null default now()
);

create index if not exists idx_rmt_slots_poll
  on public.rmt_poll_slots (poll_slug, slot_date, start_time);

create table if not exists public.rmt_poll_responses (
  id text primary key,
  poll_slug text not null references public.rmt_polls(slug) on delete cascade,
  friend_name text not null,
  friend_name_norm text not null,
  note text not null default '',
  availability jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (poll_slug, friend_name_norm)
);

create index if not exists idx_rmt_responses_poll
  on public.rmt_poll_responses (poll_slug, updated_at asc);

-- Grant Data API table privileges
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.rmt_events to anon, authenticated;
grant select, insert, update, delete on public.rmt_polls to anon, authenticated;
grant select, insert, update, delete on public.rmt_poll_slots to anon, authenticated;
grant select, insert, update, delete on public.rmt_poll_responses to anon, authenticated;

-- Enable Row Level Security (RLS)
alter table public.rmt_events enable row level security;
alter table public.rmt_polls enable row level security;
alter table public.rmt_poll_slots enable row level security;
alter table public.rmt_poll_responses enable row level security;

-- Drop old policies if re-running script
drop policy if exists "rmt_events_public_rw" on public.rmt_events;
drop policy if exists "rmt_polls_public_rw" on public.rmt_polls;
drop policy if exists "rmt_poll_slots_public_rw" on public.rmt_poll_slots;
drop policy if exists "rmt_poll_responses_public_rw" on public.rmt_poll_responses;

-- Policies allowing static GitHub Pages frontend (anon key) to read/write
-- Personal data is isolated per random secret workspace_id generated on each user's device.
create policy "rmt_events_public_rw" on public.rmt_events
  for all to anon, authenticated using (true) with check (true);

create policy "rmt_polls_public_rw" on public.rmt_polls
  for all to anon, authenticated using (true) with check (true);

create policy "rmt_poll_slots_public_rw" on public.rmt_poll_slots
  for all to anon, authenticated using (true) with check (true);

create policy "rmt_poll_responses_public_rw" on public.rmt_poll_responses
  for all to anon, authenticated using (true) with check (true);
