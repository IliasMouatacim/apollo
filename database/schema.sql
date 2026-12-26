-- Apollo's database (Postgres, hosted by Neon). Only Apollo's server connects
-- to it; every query from a browser is limited to its own account in
-- src/lib/server/query.ts.

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create unique index accounts_email on public.accounts (lower(email));

create table public.songs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  artist text not null,
  album text,
  year int,
  url text not null,
  cover_url text,
  created_at timestamptz default now(),
  user_id text not null,
  user_email text,
  is_liked boolean not null default false,
  plays int not null default 0,
  genre text
);
create index songs_owner_newest on public.songs (user_id, created_at desc, id);

create table public.playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.accounts(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  color text not null default '#4377ce' check (char_length(color) <= 50),
  song_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index playlists_user_id_idx on public.playlists (user_id, created_at);

create table public.playback_sessions (
  user_id uuid primary key references public.accounts(id) on delete cascade,
  active_device_id text not null,
  active_device_name text not null,
  active_device_kind text not null check (active_device_kind in ('phone','tablet','desktop')),
  song_id uuid references public.songs(id) on delete set null,
  position_sec float8 not null default 0 check (position_sec >= 0),
  duration_sec float8 not null default 0 check (duration_sec >= 0),
  is_playing boolean not null default false,
  volume float8 not null default 1 check (volume between 0 and 1),
  is_shuffle boolean not null default false,
  repeat_mode text not null default 'off' check (repeat_mode in ('off','all','track')),
  queue_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);
create index playback_sessions_song_id_idx on public.playback_sessions (song_id);

create function public.remove_song_from_playlists() returns trigger
language plpgsql set search_path to '' as $$
begin
  update public.playlists set song_ids = array_remove(song_ids, old.id)
  where user_id::text = old.user_id and old.id = any(song_ids);
  return old;
end $$;
create trigger remove_song_from_playlists after delete on public.songs
  for each row execute function public.remove_song_from_playlists();

-- Size and fingerprint of each file as it was stored in Supabase, to recognise
-- the same files when they are uploaded to the new storage.
create table public.media_files (
  path text primary key,
  size bigint not null,
  md5 text not null,
  type text
);

-- Signed-in browsers. Only a hash of the cookie is kept. A 'relay' token lives
-- a few minutes and only proves an account to the MP3 conversion server.
create table public.sessions (
  token_hash text primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  kind text not null default 'browser' check (kind in ('browser','relay')),
  expires_at timestamptz not null
);
create index sessions_account on public.sessions (account_id);

create table public.sign_in_failures (
  key text not null,
  at timestamptz not null default now()
);
create index sign_in_failures_key on public.sign_in_failures (key, at);

-- One background save per account and video.
create table public.imports (
  user_id uuid not null references public.accounts(id) on delete cascade,
  video_id text not null,
  started float8 not null,
  progress int,
  stage text,
  error text,
  primary key (user_id, video_id)
);

-- Apollo Connect: messages between one account's open devices, kept briefly.
create table public.connect_messages (
  id bigserial primary key,
  user_id uuid not null references public.accounts(id) on delete cascade,
  sender text not null,
  event text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
create index connect_messages_account on public.connect_messages (user_id, id);

create table public.connect_devices (
  user_id uuid not null references public.accounts(id) on delete cascade,
  device_id text not null,
  device jsonb not null,
  seen_at timestamptz not null default now(),
  primary key (user_id, device_id)
);
