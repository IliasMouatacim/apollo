import type { MissingSong } from '@/lib/match-files';
import { reply, signedIn } from '@/lib/server/auth';
import { pool } from '@/lib/server/database';
import { listFiles, storageConfig } from '@/lib/server/storage';

export const runtime = 'nodejs';

/** The account's songs whose file or cover is not in the storage. */
export async function GET(request: Request) {
  try {
    const account = await signedIn(request);
    if (!account) return reply({ error: 'Sign in again.' }, 401);
    const storage = storageConfig();
    if (!storage) return reply({ error: 'Apollo’s music storage isn’t connected yet.', code: 'storage_off' }, 503);
    const [stored, { rows }] = await Promise.all([
      listFiles(storage),
      pool().query(`select s.id, s.title, s.artist, s.url, s.cover_url, m.size::float8 as size, m.md5
        from songs s left join media_files m on m.path = s.url where s.user_id = $1 order by s.artist, s.title`, [account.id]),
    ]);
    const missing = (path: string | null) => !!path && !/^https?:/.test(path) && !stored.has(path);
    const songs: MissingSong[] = rows.map(row => ({
      id: row.id, title: row.title, artist: row.artist, path: row.url, size: row.size, md5: row.md5,
      needsFile: missing(row.url), cover: missing(row.cover_url) ? row.cover_url : null,
    }));
    return reply({ total: rows.length, songs: songs.filter(song => song.needsFile || song.cover) });
  } catch (error) {
    console.error('Checking for missing songs failed', (error as { code?: string }).code ?? (error as Error).message);
    return reply({ error: 'Apollo couldn’t check your songs. Try again.' }, 503);
  }
}
