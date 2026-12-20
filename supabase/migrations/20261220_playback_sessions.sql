create table if not exists public.playback_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  active_device_id text not null,
  active_device_name text not null,
  active_device_kind text not null check (active_device_kind in ('phone', 'tablet', 'desktop')),
  song_id uuid references public.songs(id) on delete set null,
  position_sec double precision not null default 0 check (position_sec >= 0),
  duration_sec double precision not null default 0 check (duration_sec >= 0),
  is_playing boolean not null default false,
  volume double precision not null default 1 check (volume >= 0 and volume <= 1),
  is_shuffle boolean not null default false,
  repeat_mode text not null default 'off' check (repeat_mode in ('off', 'all', 'track')),
  queue_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);

create index if not exists playback_sessions_song_id_idx
  on public.playback_sessions (song_id);

alter table public.playback_sessions enable row level security;
alter table public.playback_sessions force row level security;

revoke all on table public.playback_sessions from anon, public;
grant select, insert, update, delete on table public.playback_sessions to authenticated;

drop policy if exists "Users can read their own playback session" on public.playback_sessions;
create policy "Users can read their own playback session"
on public.playback_sessions for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own playback session" on public.playback_sessions;
create policy "Users can insert their own playback session"
on public.playback_sessions for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own playback session" on public.playback_sessions;
create policy "Users can update their own playback session"
on public.playback_sessions for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own playback session" on public.playback_sessions;
create policy "Users can delete their own playback session"
on public.playback_sessions for delete
to authenticated
using ((select auth.uid()) = user_id);
