// Keeping playback going on a locked phone, where the page only runs while
// audio plays: the next track is chosen and downloaded ahead of time, and a
// track that fails to load gets a fresh link and one retry before Apollo
// moves on, instead of stopping.

type TrackRef = { id: string };

/**
 * The storage path inside a Supabase signed URL, so an expired link can be
 * signed again. Returns null for anything that is not a signed media URL.
 */
export function storagePathFromSignedUrl(url: string, bucket = 'media'): string | null {
  try {
    const parsed = new URL(url);
    const marker = `/storage/v1/object/sign/${bucket}/`;
    const at = parsed.pathname.indexOf(marker);
    if (at === -1) return null;
    const path = decodeURIComponent(parsed.pathname.slice(at + marker.length));
    return path && !path.includes('..') ? path : null;
  } catch {
    return null;
  }
}

/**
 * The track that plays when the current one ends on its own, matching the
 * player's rules: the queue first, then the next in the list, a random
 * other track when shuffling, and nothing after the last track when repeat
 * is off.
 */
export function chooseAutoNext<T extends TrackRef>(
  queue: T[],
  list: T[],
  currentId: string | undefined,
  options: { shuffle: boolean; repeat: 'off' | 'all' | 'track'; played?: Set<string> },
  random = Math.random,
): T | null {
  if (options.repeat === 'track') return null;
  if (queue.length) return queue[0];
  if (!currentId || !list.length) return null;
  const index = list.findIndex(track => track.id === currentId);
  if (index === -1) return null;
  if (options.shuffle) return chooseShuffled(list, currentId, options.played, random);
  if (options.repeat === 'off' && index === list.length - 1) return null;
  const next = list[(index + 1) % list.length];
  return next.id === currentId ? null : next;
}

/**
 * A random track that hasn't had its turn yet, so shuffle goes through the
 * whole list before anything repeats. Starts over once everything has played.
 */
export function chooseShuffled<T extends TrackRef>(
  list: T[], currentId: string | undefined, played: Set<string> = new Set(), random = Math.random,
): T | null {
  const others = list.filter(track => track.id !== currentId);
  let waiting = others.filter(track => !played.has(track.id));
  if (!waiting.length) {
    played.clear();
    if (currentId) played.add(currentId);
    waiting = others;
  }
  return waiting[Math.floor(random() * waiting.length)] ?? null;
}

/** When to start downloading the next track: this close to the end of the current one. */
export const PRELOAD_LEAD_SECONDS = 45;
/** Larger files are left to stream normally rather than held in memory. */
export const PRELOAD_MAX_BYTES = 60 * 1024 * 1024;

/** How a failed track is handled: a fresh link and one retry, then the next track. */
export function recoveryStep(attemptsForTrack: number): 'retry' | 'skip' {
  return attemptsForTrack < 1 ? 'retry' : 'skip';
}

/** A track that has made no progress for this long while meant to be playing is restarted. */
export const STALL_RESTART_MS = 12_000;

const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  webm: 'audio/webm',
};

/**
 * The type to give a downloaded track. Storage can answer with a generic
 * type, and iPhones are pickier about playing such copies, so the file's
 * extension decides when the server's type is not an audio one.
 */
export function audioMimeType(url: string, served: string): string {
  if (/^audio\//i.test(served)) return served;
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    // Not an absolute link: read the extension from the text as given.
  }
  const ext = path.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_TYPES[ext] ?? 'audio/mpeg';
}
