import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { supabase } from '@/lib/supabase';
import { youtubeVideoUrl } from '@/lib/youtube';
import { apifyCredentialField, readApifyToken } from '@/lib/apify-credential';
import { apifyMp3, youtMp3 } from '@/lib/hosted-mp3';
import { forwardImport } from '@/lib/import-service';

import { conversionError } from '@/lib/conversion-error';
import { recordings } from '@/lib/song-search';

import { setTimeout as delay } from 'node:timers/promises';

let searching = false;
async function search(query: string, signal: AbortSignal) {
  // Let an earlier keystroke's search finish without spawning parallel processes.
  for (let attempt = 0; searching && attempt < 20; attempt++) {
    await delay(250, undefined, { signal });
  }
  if (searching) return error('Search is busy. Try again in a moment.', 429);
  searching = true;
  try {
    const { stdout } = await run('yt-dlp', [
      '--ignore-config', '--flat-playlist', '--dump-json', '--no-cache-dir',
      '--socket-timeout', '8', '--extractor-retries', '1', '--',
      'ytsearch12:' + query,
    ], { timeout: 24000, signal, maxBuffer: 1024 * 1024 });
    return Response.json({ results: recordings(stdout) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return error('YouTube search couldn’t be reached. Please try again.', 502);
  } finally { searching = false; }
}

export const runtime = 'nodejs';
export const maxDuration = 180;
const run = promisify(execFile);
// Bounded per-process admission: deploy one instance for a personal library.
let busy = false;
const error = (message: string, status: number) => Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  const service = process.env.YOUTUBE_IMPORT_SERVICE_URL;
  if (!service && process.env.YOUTUBE_IMPORT_ENABLED !== 'true') return error('YouTube import is not enabled on this server yet.', 503);
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return error('Sign in to import audio.', 401);
  const { data, error: authError } = await supabase.auth.getUser(token);
  if (authError || !data.user) return error('Your session expired. Sign in again.', 401);
  let input: string | { query: string };
  try {
    const body = await request.text();
    if (body.length > 4096) return error('Request too large.', 413);
    const payload = JSON.parse(body);
    if (typeof payload?.query === 'string') {
      const query = payload.query.trim();
      if (!query || query.length > 150 || /[\x00-\x1f]/.test(query)) return error('Enter a song or artist name.', 400);
      input = { query };
    } else {
      input = youtubeVideoUrl(payload?.url);
      if (payload.useApify === true || typeof payload.apifyToken === 'string') {
        const apifyToken = payload.useApify === true
          ? readApifyToken(data.user.user_metadata?.[apifyCredentialField], data.user.id)
          : payload.apifyToken;
        if (!apifyToken) return error('Connect Apify again to download.', 409);
        const runId = typeof payload.apifyRunId === 'string' ? payload.apifyRunId : undefined;
        return apifyMp3(input, apifyToken, String(payload.title || 'YouTube audio').slice(0, 150),
          request.signal, runId, payload.cancelApify === true);
      }
      if (typeof payload.youtKey === 'string' && payload.youtKey) {
        const title = String(payload.title || 'YouTube audio').slice(0, 150);
        const artist = String(payload.artist || 'YouTube').slice(0, 100);
        return youtMp3(input, payload.youtKey, title, artist, request.signal);
      }
    }
  } catch (e) { return error(e instanceof Error ? e.message : 'Invalid link.', 400); }
  if (service) {
    try { return await forwardImport(service, request, token, input); }
    catch { return error('The conversion server is unavailable. Please try again shortly.', 502); }
  }
  if (typeof input !== 'string') return search(input.query, request.signal);
  const url = input;
  if (busy) return error('Another import is running. Please try again shortly.', 429);
  busy = true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'apollo-youtube-'));
    const result = await run('yt-dlp', [
      '--ignore-config', '--js-runtimes', 'node', '--no-playlist', '--no-progress', '--no-cache-dir',
      '--socket-timeout', '15', '--retries', '1', '--fragment-retries', '1',
      '--match-filter', 'duration <= 600 & !is_live', '--max-filesize', '30M',
      '-f', 'bestaudio[ext=m4a]/bestaudio/best[acodec!=none][height<=480]/best[acodec!=none]', '-x', '--audio-format', 'mp3',
      '--audio-quality', '192K', '--embed-metadata', '--write-info-json',
      '-o', join(directory, 'audio.%(ext)s'), '--', url,
    ], { timeout: 150_000, maxBuffer: 1024 * 1024, signal: request.signal });
    const path = join(directory, 'audio.mp3');
    const output = await stat(path).catch(() => null);
    if (!output?.size) throw new Error(result.stderr + '\n' + result.stdout);
    if (output.size > 30 * 1024 * 1024) return error('Audio exceeds the 30 MB limit.', 413);
    const info = JSON.parse(await readFile(join(directory, 'audio.info.json'), 'utf8'));
    const title = String(info.title || 'YouTube audio').replace(/[\x00-\x1f\x7f/\\]/g, '_').slice(0, 120);
    const audio = await readFile(path);
    return new Response(new Uint8Array(audio), { headers: {
      'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store',
      'Content-Disposition': `attachment; filename="apollo.mp3"; filename*=UTF-8''${encodeURIComponent(title + '.mp3')}`,
      'X-Apollo-Filename': encodeURIComponent(title + '.mp3'),
    } });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' && !directory) return error('Temporary storage is unavailable.', 503);
    if ((e as NodeJS.ErrnoException).code === 'ENOENT' && (e as { syscall?: string }).syscall?.includes('spawn')) return error('The server needs yt-dlp and FFmpeg installed.', 503);
    const failure = e as { stderr?: string; stdout?: string; message?: string; killed?: boolean };
    const details = [failure.stderr, failure.stdout, failure.message].join('\n');
    const { reason, message } = conversionError(failure.killed ? 'timeout' : details);
    // Never log tokens, URLs, video metadata or raw subprocess output.
    console.warn('MP3 conversion failed', reason);
    return error(message, reason === 'timeout' ? 504 : 422);
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    busy = false;
  }
}
