-- Custom playlists, shared by every device signed in to the account.
create table if not exists public.playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null check (char_length(name) between 1 and 200),
  color text not null default '#4377ce' check (char_length(color) <= 50),
  song_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists playlists_user_id_idx
  on public.playlists (user_id, created_at);

alter table public.playlists enable row level security;
alter table public.playlists force row level security;

revoke all on table public.playlists from anon, public;
grant select, insert, update, delete on table public.playlists to authenticated;

drop policy if exists "Users can read their own playlists" on public.playlists;
create policy "Users can read their own playlists"
on public.playlists for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own playlists" on public.playlists;
create policy "Users can insert their own playlists"
on public.playlists for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own playlists" on public.playlists;
create policy "Users can update their own playlists"
on public.playlists for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own playlists" on public.playlists;
create policy "Users can delete their own playlists"
on public.playlists for delete
to authenticated
using ((select auth.uid()) = user_id);

-- A deleted song leaves every playlist it was in, whichever device deleted it.
create or replace function public.remove_song_from_playlists()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.playlists
  set song_ids = array_remove(song_ids, old.id)
  where user_id::text = old.user_id
    and old.id = any(song_ids);
  return old;
end;
$$;

revoke all on function public.remove_song_from_playlists() from public, anon, authenticated;

drop trigger if exists remove_song_from_playlists on public.songs;
create trigger remove_song_from_playlists
after delete on public.songs
for each row execute function public.remove_song_from_playlists();
