-- Apollo Connect uses one private Realtime channel per account:
-- apollo_connect_<user id>. These policies let a signed-in user receive and
-- send Broadcast and Presence messages on their own channel only.
-- Also turn off "Allow public access" in Realtime settings so clients cannot
-- fall back to a public channel with the same name.

drop policy if exists "Users can receive their own Connect messages" on realtime.messages;
create policy "Users can receive their own Connect messages"
on realtime.messages for select
to authenticated
using (
  realtime.messages.extension in ('broadcast', 'presence')
  and (select realtime.topic()) = 'apollo_connect_' || (select auth.uid())::text
);

drop policy if exists "Users can send their own Connect messages" on realtime.messages;
create policy "Users can send their own Connect messages"
on realtime.messages for insert
to authenticated
with check (
  realtime.messages.extension in ('broadcast', 'presence')
  and (select realtime.topic()) = 'apollo_connect_' || (select auth.uid())::text
);
