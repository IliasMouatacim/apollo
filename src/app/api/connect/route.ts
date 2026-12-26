import { reply, sameSite, signedIn } from '@/lib/server/auth';
import { pool } from '@/lib/server/database';

export const runtime = 'nodejs';

const EVENTS = ['request_state', 'state_sync', 'claim_playback', 'playlists_changed', 'library_changed', 'command'];
/** A device that has not asked for this long is shown as gone. */
const GONE_SECONDS = 35;

/**
 * Apollo Connect: each open device asks every few seconds, handing over its
 * own messages and picking up the ones the account's other devices left.
 */
export async function POST(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  const text = await request.text();
  if (text.length > 200_000) return reply({ error: 'That is too much at once.' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  const id = body?.device?.id;
  const send: { event: string; payload: object }[] = Array.isArray(body?.send) ? body.send : [];
  const after = Number.isSafeInteger(body?.after) && body.after >= 0 ? body.after : null;
  if (typeof id !== 'string' || !id || id.length > 100 || JSON.stringify(body.device).length > 1000 || send.length > 20 ||
      !send.every(item => EVENTS.includes(item?.event) && item.payload && typeof item.payload === 'object')) {
    return reply({ error: 'Invalid request.' }, 400);
  }
  try {
    const account = await signedIn(request);
    if (!account) return reply({ error: 'Sign in again.' }, 401);
    const db = pool();
    if (body.leaving === true) {
      await db.query('delete from connect_devices where user_id = $1 and device_id = $2', [account.id, id]);
      return reply({ cursor: after, messages: [], devices: [] });
    }
    // A new device starts from now: older messages were not meant for it.
    const [latest] = after === null
      ? (await db.query('select coalesce(max(id), 0)::float8 as id from connect_messages where user_id = $1', [account.id])).rows : [];
    await db.query(`insert into connect_devices (user_id, device_id, device) values ($1, $2, $3)
      on conflict (user_id, device_id) do update set device = excluded.device, seen_at = now()`, [account.id, id, body.device]);
    if (send.length) {
      const client = await db.connect();
      try {
        await client.query('begin');
        // One sender at a time per account, so messages appear in the order of
        // their ids and a device that has read up to one can't miss an earlier one.
        await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [account.id]);
        await client.query(`with old as (delete from connect_messages where user_id = $1 and created_at < now() - interval '2 minutes'),
            gone as (delete from connect_devices where user_id = $1 and seen_at < now() - interval '1 day')
          insert into connect_messages (user_id, sender, event, payload)
          select $1, $2, item->>'event', item->'payload' from jsonb_array_elements($3::jsonb) with ordinality list(item, place) order by place`,
        [account.id, id, JSON.stringify(send)]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
    const from = after ?? latest.id;
    const [{ rows: messages }, { rows: devices }] = await Promise.all([
      db.query(`select id::float8 as id, sender, event, payload from connect_messages where user_id = $1 and id > $2 order by id limit 100`, [account.id, from]),
      db.query(`select device from connect_devices where user_id = $1 and seen_at > now() - make_interval(secs => ${GONE_SECONDS})`, [account.id]),
    ]);
    return reply({
      cursor: messages.length ? messages[messages.length - 1].id : from,
      messages: messages.filter(message => message.sender !== id).map(({ event, payload }) => ({ event, payload })),
      devices: devices.map(row => row.device),
    });
  } catch (error) {
    console.error('Device sync failed', (error as { code?: string }).code ?? (error as Error).message);
    return reply({ error: 'Device sync is unavailable.' }, 503);
  }
}
