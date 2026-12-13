import type { SupabaseClient } from '@supabase/supabase-js';
import type { Recording } from './song-search';

export const saveLifetime = 330_000;
export const recordingCover = (id: string) => 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
const marker = (owner: string, id: string) => owner + '/imports/' + id + '.json';
type Owner = { id: string; email?: string };
type Progress = { started: number; error?: string };

export function parseRecording(value: unknown): Recording | null {
  const track = value as Partial<Recording> | null;
  if (!track || typeof track.id !== 'string' || !/^[\w-]{11}$/.test(track.id) ||
      typeof track.title !== 'string' || !track.title.trim() ||
      typeof track.artist !== 'string' || !track.artist.trim() ||
      typeof track.seconds !== 'number' || !Number.isFinite(track.seconds) ||
      track.seconds <= 0 || track.seconds > 600) return null;
  return { id: track.id, title: track.title.trim().slice(0, 250),
    artist: track.artist.trim().slice(0, 150), seconds: track.seconds };
}

export async function inLibrary(db: SupabaseClient, owner: string, id: string) {
  const { data, error } = await db.from('songs').select('id').eq('user_id', owner)
    .eq('cover_url', recordingCover(id)).limit(1);
  if (error) throw new Error('Couldn’t check your library.');
  return !!data?.length;
}

export async function saveProgress(db: SupabaseClient, owner: string, id: string): Promise<Progress | null> {
  const { data, error } = await db.storage.from('media').download(marker(owner, id),
    { cacheNonce: String(Date.now()) }, { signal: AbortSignal.timeout(10000) });
  if (error || !data || data.size > 4096) return null;
  const state = JSON.parse(await data.text());
  if (!Number.isFinite(state?.started)) return null;
  return { started: state.started, error: typeof state.error === 'string' ? state.error : undefined };
}

const progressBlob = (state: Progress) => new Blob([JSON.stringify(state)], { type: 'application/json' });

// A create-only private object serializes simultaneous taps across tabs and
// server instances. Never put credentials or provider URLs in this file.
export async function startSave(db: SupabaseClient, user: Owner, track: Recording,
  convert: (signal: AbortSignal) => Promise<Response>, schedule: (work: () => Promise<void>) => void) {
  const media = db.storage.from('media');
  const lock = marker(user.id, track.id);
  const started = Date.now();
  const claim = () => media.upload(lock, progressBlob({ started }), { cacheControl: '0', upsert: false });
  if (await inLibrary(db, user.id, track.id)) return 'saved';
  const first = await claim();
  if (first.error) {
    const current = await saveProgress(db, user.id, track.id);
    if (!current) throw new Error('Unable to start save');
    if (!current.error && started - current.started < saveLifetime) return 'saving';
    // Only an explicit tap can retry an expired or failed job.
    if ((await media.remove([lock])).error || (await claim()).error) throw new Error('Unable to retry save');
  }

  schedule(async () => {
    const path = user.id + '/music/' + crypto.randomUUID() + '.mp3';
    let failure = 'Couldn’t save this track. Check your library before retrying.';
    try {
      // A previous save may have committed between our first check and claim.
      if (!await inLibrary(db, user.id, track.id)) {
        const response = await convert(AbortSignal.timeout(200_000));
        if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('audio/mpeg')) {
          if (response.headers.get('content-type')?.includes('application/json')) {
            const result = await response.json();
            if (typeof result?.error === 'string') failure = result.error.slice(0, 250);
          }
          throw new Error('Conversion failed');
        }
        const file = await response.blob();
        if (!file.size || file.size > 30 * 1024 * 1024) throw new Error('Invalid size');
        const uploaded = await media.upload(path, file, { contentType: 'audio/mpeg', upsert: false });
        if (uploaded.error) throw new Error('Upload failed');
        const inserted = await db.from('songs').insert({
          url: path, title: track.title, artist: track.artist, user_id: user.id,
          user_email: user.email, cover_url: recordingCover(track.id),
        });
        if (inserted.error) {
          // A lost response can mask a committed insert. Only remove the
          // unique file after an unambiguous rejection.
          if (inserted.status >= 400 && inserted.status < 500) await media.remove([path]);
          throw new Error('Insert failed');
        }
      }
      await media.remove([lock]);
    } catch {
      await media.update(lock, progressBlob({ started, error: failure }), { cacheControl: '0' }).catch(() => {});
    }
  });
  return 'saving';
}
