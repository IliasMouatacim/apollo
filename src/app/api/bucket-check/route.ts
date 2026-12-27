import { pool } from '@/lib/server/database';
import { playLink, signedLink, storageConfig } from '@/lib/server/storage';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const plain = (text: string) => text.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([\da-f]+));/gi, (_, name, dec, hex) =>
  dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16))
    : ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[name]);

/**
 * Temporary, for moving the music: writes the names, sizes and fingerprints of
 * the stored files into an empty bucket_files table. Does nothing otherwise,
 * changes no file, and answers with counts only.
 */
export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  const storage = storageConfig();
  if (!storage) return Response.json({ problem: 'not configured' }, { status: 404, headers });
  try {
    const db = pool();
    const { rows: [{ ready }] } = await db.query('select not exists (select 1 from bucket_files) as ready');
    if (!ready) return Response.json({ problem: 'already done' }, { status: 404, headers });
    const files: { path: string; size: number; etag: string; uploaded: string }[] = [];
    let next: string | undefined;
    do {
      const response = await fetch(signedLink(storage, 'GET', '', 300, { 'list-type': '2', ...(next ? { 'continuation-token': next } : {}) }),
        { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      const xml = await response.text();
      if (!response.ok) return Response.json({ problem: 'storage refused', status: response.status, code: xml.match(/<Code>(\w+)<\/Code>/)?.[1], shape: {
        bucket: storage.bucket === 'apollo-music', bucketLength: storage.bucket.length, bucketValid: /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(storage.bucket),
        account: /^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/.test(storage.endpoint),
        keyId: /^[0-9a-f]{32}$/.test(storage.keyId), secret: /^[0-9a-f]{64}$/.test(storage.secret),
      } }, { headers });
      const field = (item: string, name: string) => plain(item.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? '');
      for (const [, item] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        files.push({ path: field(item, 'Key'), size: +field(item, 'Size'), etag: field(item, 'ETag').replaceAll('"', ''), uploaded: field(item, 'LastModified') });
      }
      next = field(xml, 'NextContinuationToken') || undefined;
    } while (next);
    await db.query(`insert into bucket_files (path, size, etag, uploaded)
      select path, size, etag, uploaded from jsonb_to_recordset($1::jsonb) as f(path text, size bigint, etag text, uploaded text)`, [JSON.stringify(files)]);

    // What a browser on the site would be allowed to do.
    const origin = 'https://apollo-sepia.vercel.app';
    const ask = async (method: 'GET' | 'PUT') => {
      const answer = await fetch(signedLink(storage, method, 'cors-check', 60), { method: 'OPTIONS', headers: {
        Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': method === 'PUT' ? 'content-type' : 'range',
      } });
      return answer.status + ' ' + (answer.headers.get('access-control-allow-origin') ?? 'none');
    };
    const song = files.find(file => /\.mp3$/i.test(file.path));
    const part = song && await fetch(playLink(storage, song.path, 60), { headers: { Range: 'bytes=0-99', Origin: origin } });
    return Response.json({
      files: files.length, download: await ask('GET'), upload: await ask('PUT'),
      sample: part && { status: part.status, type: part.headers.get('content-type'), bytes: (await part.arrayBuffer()).byteLength, cors: part.headers.get('access-control-allow-origin') },
    }, { headers });
  } catch (error) {
    return Response.json({ problem: (error as { code?: string }).code ?? (error as Error).name }, { status: 503, headers });
  }
}
