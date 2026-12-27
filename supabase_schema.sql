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

-- ============================================================================
-- Event Invites & Gmail-Verified RSVPs
-- ============================================================================

create table if not exists public.rmt_event_invites (
  invite_code text primary key,
  event_id text not null unique references public.rmt_events(id) on delete cascade,
  workspace_id text not null,
  host_user_id uuid not null,
  host_email text not null,
  host_name text not null,
  event_title text not null,
  event_category text not null default 'personal',
  event_date text not null,
  start_time text not null,
  end_time text not null,
  location text not null default '',
  meeting_link text not null default '',
  notes text not null default '',
  invite_message text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_rmt_event_invites_ws
  on public.rmt_event_invites (workspace_id);

create table if not exists public.rmt_event_rsvps (
  id text primary key,
  invite_code text not null references public.rmt_event_invites(invite_code) on delete cascade,
  guest_user_id uuid not null,
  guest_email text not null,
  guest_name text not null,
  guest_avatar text not null default '',
  status text not null check (status in ('going', 'maybe', 'declined')),
  note text not null default '',
  updated_at timestamptz not null default now(),
  unique (invite_code, guest_email)
);

create index if not exists idx_rmt_event_rsvps_invite
  on public.rmt_event_rsvps (invite_code, updated_at desc);

grant select, insert, update, delete on public.rmt_event_invites to anon, authenticated;
grant select, insert, update, delete on public.rmt_event_rsvps to anon, authenticated;

alter table public.rmt_event_invites enable row level security;
alter table public.rmt_event_rsvps enable row level security;

create policy "rmt_invites_select_all" on public.rmt_event_invites
  for select to anon, authenticated using (true);
create policy "rmt_invites_insert_host" on public.rmt_event_invites
  for insert to authenticated
  with check ((select auth.uid()) = host_user_id and lower(host_email) = lower(coalesce((select auth.jwt()) ->> 'email', '')));
create policy "rmt_invites_update_host" on public.rmt_event_invites
  for update to authenticated
  using ((select auth.uid()) = host_user_id)
  with check ((select auth.uid()) = host_user_id and lower(host_email) = lower(coalesce((select auth.jwt()) ->> 'email', '')));
create policy "rmt_invites_delete_host" on public.rmt_event_invites
  for delete to authenticated using ((select auth.uid()) = host_user_id);

create policy "rmt_rsvps_select_all" on public.rmt_event_rsvps
  for select to anon, authenticated using (true);
create policy "rmt_rsvps_insert_guest" on public.rmt_event_rsvps
  for insert to authenticated
  with check ((select auth.uid()) = guest_user_id and lower(guest_email) = lower(coalesce((select auth.jwt()) ->> 'email', '')));
create policy "rmt_rsvps_update_guest" on public.rmt_event_rsvps
  for update to authenticated
  using ((select auth.uid()) = guest_user_id)
  with check ((select auth.uid()) = guest_user_id and lower(guest_email) = lower(coalesce((select auth.jwt()) ->> 'email', '')));
create policy "rmt_rsvps_delete_guest" on public.rmt_event_rsvps
  for delete to authenticated using ((select auth.uid()) = guest_user_id);
