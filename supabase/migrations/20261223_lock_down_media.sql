-- Closes the gaps left after Apollo's library became private.

-- 1. Leftover dashboard policies let anyone, signed in or not, upload files.
--    20261020 looked for policies mentioning "media"; these mention nothing.
drop policy if exists "Allow public uploads 1ps738_1" on storage.objects;
drop policy if exists "Allow public uploads 1ps738_2" on storage.objects;
drop policy if exists "Allow public uploads 1ps738_3" on storage.objects;

-- 2. A song's paths decide which stored files its owner may read, so they may
--    only point into the owner's folder. Songs from before folders existed keep
--    the paths they have: only a new or changed path is checked.
create or replace function public.check_song_media()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- The dashboard and server maintenance have no signed-in user.
  if auth.uid() is null then return new; end if;

  if (tg_op = 'INSERT' or new.url is distinct from old.url)
    and new.url !~* '^https?://' and not starts_with(new.url, new.user_id || '/') then
    raise exception 'Audio must be in your own folder' using errcode = '42501';
  end if;
  if (tg_op = 'INSERT' or new.cover_url is distinct from old.cover_url)
    and new.cover_url !~* '^https?://' and not starts_with(new.cover_url, new.user_id || '/') then
    raise exception 'Covers must be in your own folder' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.check_song_media() from public, anon, authenticated;

drop trigger if exists check_song_media on public.songs;
create trigger check_song_media
before insert or update of url, cover_url, user_id on public.songs
for each row execute function public.check_song_media();

-- 3. Only the database itself needs to call this one.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

-- 4. The library is always read by owner, newest first. Looking the account up
--    once per query instead of once per row keeps large libraries quick.
create index if not exists songs_owner_newest on public.songs (user_id, created_at desc, id);
alter policy "Users can read their own songs" on public.songs using (user_id = (select auth.uid())::text);
alter policy "Users can add their own songs" on public.songs with check (user_id = (select auth.uid())::text);
alter policy "Users can update their own songs" on public.songs
  using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text);
alter policy "Users can delete their own songs" on public.songs using (user_id = (select auth.uid())::text);
