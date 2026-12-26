import type { Db } from './query';
import type { Recording } from './song-search';

export const saveLifetime = 360_000;
export const recordingCover = (id: string) => 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg';
/** Where the finished audio goes. Both throw when they fail. */
export type SaveFiles = { store: (path: string, file: Blob) => Promise<void>; remove: (path: string) => Promise<void> };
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

export async function inLibrary(db: Db, owner: string, id: string) {
  const { data, error } = await db.from('songs').select('id').eq('user_id', owner)
    .eq('cover_url', recordingCover(id)).limit(1);
  if (error) throw new Error('Couldn’t check your library.');
  return !!data?.length;
}

export async function saveProgress(db: Db, id: string): Promise<Progress | null> {
  const { data, error } = await db.from('imports').select('started, progress, stage, error').eq('video_id', id).maybeSingle();
  if (error) throw new Error('Couldn’t check this save.');
  if (!data || !Number.isFinite(data.started)) return null;
  return { started: data.started, progress: data.progress ?? undefined, stage: data.stage ?? undefined, error: data.error ?? undefined };
}

// One row per account and video: creating it twice fails, which serializes
// simultaneous taps across tabs and server instances. Never put credentials
// or provider URLs in it.
export async function startSave(
  db: Db,
  files: SaveFiles,
  user: Owner,
  track: Recording,
  convert: (signal: AbortSignal, report: (progress: number, stage: string) => void) => Promise<Response>,
  schedule: (work: () => Promise<void>) => void,
) {
  const started = Date.now();
  const claim = () => db.from('imports').insert({ video_id: track.id, started, progress: 5, stage: 'Starting save…' });
  const release = () => db.from('imports').delete().eq('video_id', track.id).eq('started', started);
  const note = (change: { progress?: number; stage?: string; error?: string }) =>
    db.from('imports').update(change).eq('video_id', track.id).eq('started', started).then(() => {}, () => {});
  if (await inLibrary(db, user.id, track.id)) return 'saved';
  const first = await claim();
  if (first.error) {
    const current = await saveProgress(db, track.id);
    if (!current) throw new Error('Unable to start save');
    if (!current.error && started - current.started < saveLifetime) return 'saving';
    // Only an explicit tap can retry an expired or failed job.
    const old = await db.from('imports').delete().eq('video_id', track.id).eq('started', current.started);
    if (old.error || (await claim()).error) throw new Error('Unable to retry save');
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
      void note({ progress: bestProgress, stage });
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
        await files.store(path, new Blob([file], { type: 'audio/mpeg' }));
        reportProgress(96, 'Adding to library…');
        const inserted = await db.from('songs').insert({
          url: path, title: track.title, artist: track.artist, user_id: user.id,
          user_email: user.email, cover_url: recordingCover(track.id),
        });
        if (inserted.error) {
          // A lost response can mask a committed insert. Only remove the
          // unique file after an unambiguous rejection.
          if (inserted.status >= 400 && inserted.status < 500) await files.remove(path);
          throw new Error('Insert failed');
        }
      }
      await release();
    } catch {
      await note({ error: failure });
    }
  });
  return 'saving';
}
