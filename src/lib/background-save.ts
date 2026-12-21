import type { SupabaseClient } from '@supabase/supabase-js';
import type { Recording } from './song-search';

export const saveLifetime = 360_000;
export const recordingCover = (id: string) => 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
const marker = (owner: string, id: string) => owner + '/imports/' + id + '.json';
type Owner = { id: string; email?: string };
export type Progress = { started: number; progress?: number; stage?: string; error?: string };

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
  const progress = Number.isFinite(state?.progress)
    ? Math.max(0, Math.min(100, Math.round(Number(state.progress))))
    : undefined;
  const stage = typeof state?.stage === 'string' && state.stage.trim()
    ? state.stage.trim().slice(0, 80)
    : undefined;
  return {
    started: state.started,
    progress,
    stage,
    error: typeof state.error === 'string' ? state.error : undefined,
  };
}

const progressBlob = (state: Progress) => new Blob([JSON.stringify(state)], { type: 'application/json' });

// A create-only private object serializes simultaneous taps across tabs and
// server instances. Never put credentials or provider URLs in this file.
export async function startSave(
  db: SupabaseClient,
  user: Owner,
  track: Recording,
  convert: (signal: AbortSignal, report: (progress: number, stage: string) => void) => Promise<Response>,
  schedule: (work: () => Promise<void>) => void,
) {
  const media = db.storage.from('media');
  const lock = marker(user.id, track.id);
  const started = Date.now();
  const claim = () => media.upload(lock, progressBlob({ started, progress: 5, stage: 'Starting save…' }), { cacheControl: '0', upsert: false });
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
    let bestProgress = 5;
    let lastWritten = 5;
    let lastStage = 'Starting save…';
    const reportProgress = (rawProgress: number, stage: string) => {
      const clamped = Math.max(0, Math.min(99, Math.round(rawProgress)));
      if (clamped > bestProgress) bestProgress = clamped;
      const stageChanged = stage !== lastStage;
      if (!stageChanged && bestProgress - lastWritten < 5) return;
      lastWritten = bestProgress;
      lastStage = stage;
      void media.update(lock, progressBlob({ started, progress: bestProgress, stage }), { cacheControl: '0' }).catch(() => {});
    };

    try {
      // A previous save may have committed between our first check and claim.
      if (!await inLibrary(db, user.id, track.id)) {
        reportProgress(10, 'Converting audio…');
        const response = await convert(AbortSignal.timeout(270_000), reportProgress);
        if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('audio/mpeg')) {
          if (response.headers.get('content-type')?.includes('application/json')) {
            const result = await response.json();
            if (typeof result?.error === 'string') failure = result.error.slice(0, 250);
          }
          throw new Error('Conversion failed');
        }
        reportProgress(84, 'Receiving MP3…');
        const file = await response.blob();
        if (!file.size || file.size > 30 * 1024 * 1024) throw new Error('Invalid size');
        reportProgress(90, 'Uploading to your library…');
        const uploaded = await media.upload(path, file, { contentType: 'audio/mpeg', upsert: false });
        if (uploaded.error) throw new Error('Upload failed');
        reportProgress(96, 'Adding to library…');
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
