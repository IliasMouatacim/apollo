import { LINK_SECONDS } from '@/lib/library-cache';
import { reply, sameSite, signedIn } from '@/lib/server/auth';
import { pool } from '@/lib/server/database';
import { ownsPath } from '@/lib/server/media-path';
import { playLink, removeFiles, signedLink, storageConfig } from '@/lib/server/storage';

export const runtime = 'nodejs';

const isPath = (path: unknown): path is string => typeof path === 'string' && !!path && path.length <= 500 && !path.split('/').includes('..');

/** Links to the account's private files. The files themselves never pass through here. */
export async function POST(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  const body = await request.json().catch(() => null);
  const paths: unknown[] = Array.isArray(body?.paths) ? body.paths : [];
  if (!paths.length || paths.length > 500 || !paths.every(isPath)) return reply({ error: 'Invalid request.' }, 400);
  try {
    const account = await signedIn(request);
    if (!account) return reply({ error: 'Sign in again.' }, 401);
    const storage = storageConfig();
    if (!storage) return reply({ error: 'Apollo’s music storage isn’t connected yet.', code: 'storage_off' }, 503);

    // 'restore' puts a missing file back where the account's own song expects it.
    if (body.action === 'play' || body.action === 'restore') {
      const others = paths.filter(path => !ownsPath(account.id, path));
      // Some of the oldest songs sit in a shared folder. Having the song is what gives access.
      const { rows } = others.length ? await pool().query(
        `select url as path from songs where user_id = $1 and url = any($2)
         union select cover_url from songs where user_id = $1 and cover_url = any($2)`, [account.id, others]) : { rows: [] };
      const allowed = new Set(rows.map(row => row.path));
      return reply({ links: paths.map(path => ({
        path, signedUrl: ownsPath(account.id, path) || allowed.has(path) 
          ? (body.action === 'play' ? playLink(storage, path, LINK_SECONDS) : signedLink(storage, 'PUT', path, 3600)) : null,
      })) });
    }

    const own = paths.filter(path => ownsPath(account.id, path));
    if (own.length !== paths.length) return reply({ error: 'Not allowed.' }, 403);
    if (body.action === 'upload') {
      return reply({ links: own.map(path => ({ path, signedUrl: signedLink(storage, 'PUT', path, 3600) })) });
    }
    if (body.action === 'remove') {
      await removeFiles(storage, own);
      return reply({ removed: own.length });
    }
    return reply({ error: 'Invalid request.' }, 400);
  } catch (error) {
    console.error('Media request failed', (error as { code?: string }).code ?? (error as Error).message);
    return reply({ error: 'Apollo couldn’t reach your music. Try again.' }, 503);
  }
}
