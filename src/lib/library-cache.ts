import type { Song } from '../components/track-art';

// The library as this browser last saw it, so Apollo opens with music on the
// screen instead of a loading state. The account always holds the real copy.

export type SongRow = Song;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Signed = { path: string | null; signedUrl: string | null };

/** How long a private media link works, in seconds. */
export const LINK_SECONDS = 7 * 24 * 60 * 60;
/** Links with less time left than this are replaced on the next load. */
const RENEW_MS = 2 * 24 * 60 * 60 * 1000;

const songsKey = (userId: string) => 'apollo_library_' + userId;
const linksKey = (userId: string) => 'apollo_media_' + userId;
/** Links from before the music moved. They no longer work. */
const oldLinksKey = (userId: string) => 'apollo_links_' + userId;

function browserStore(): Store | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

function read(store: Store | null, key: string): unknown {
  try { return JSON.parse(store?.getItem(key) || 'null'); } catch { return null; }
}

function write(store: Store | null, key: string, value: unknown) {
  try { store?.setItem(key, JSON.stringify(value)); } catch { /* Full or blocked storage only costs speed. */ }
}

export function readLibrary(userId: string, store = browserStore()): SongRow[] {
  const rows = read(store, songsKey(userId));
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is SongRow => typeof row?.id === 'string' && typeof row.title === 'string' &&
    typeof row.artist === 'string' && typeof row.url === 'string' && row.user_id === userId);
}

export function saveLibrary(userId: string, rows: SongRow[], store = browserStore()) {
  write(store, songsKey(userId), rows);
}

/** Leaves nothing of this account's library behind after signing out. */
export function forgetLibrary(userId: string, store = browserStore()) {
  for (const key of [songsKey(userId), linksKey(userId)]) {
    try { store?.removeItem(key); } catch { /* Nothing was stored. */ }
  }
}

/**
 * Private links, kept until shortly before they expire. Reusing a link lets
 * the browser reuse the cover it already downloaded.
 */
export class MediaLinks {
  private links = new Map<string, [url: string, expires: number]>();
  private userId: string;
  private store: Store | null;
  private now: () => number;

  constructor(userId: string, store = browserStore(), now = Date.now) {
    this.userId = userId;
    this.store = store;
    this.now = now;
    try { store?.removeItem(oldLinksKey(userId)); } catch { /* Nothing was stored. */ }
    const saved = read(store, linksKey(userId));
    if (!saved || typeof saved !== 'object') return;
    for (const [path, link] of Object.entries(saved)) {
      if (Array.isArray(link) && typeof link[0] === 'string' && link[1] > now()) this.links.set(path, [link[0], link[1]]);
    }
  }

  /** Signs only the paths without a lasting link, then drops links nothing uses any more. */
  async sign(paths: string[], request: (paths: string[]) => Promise<Signed[]>): Promise<Signed[]> {
    const stale = paths.filter(path => (this.links.get(path)?.[1] ?? 0) - this.now() < RENEW_MS);
    if (stale.length) {
      for (const { path, signedUrl } of await request(stale)) if (path && signedUrl) this.set(path, signedUrl);
    }
    return this.known(paths);
  }

  known(paths: string[]): Signed[] {
    return paths.map(path => ({ path, signedUrl: this.links.get(path)?.[0] ?? null }));
  }

  set(path: string, url: string) {
    this.links.set(path, [url, this.now() + LINK_SECONDS * 1000]);
  }

  save(used: Iterable<string>) {
    const keep = new Set(used);
    for (const path of this.links.keys()) if (!keep.has(path)) this.links.delete(path);
    write(this.store, linksKey(this.userId), Object.fromEntries(this.links));
  }
}

/** Reads every row. The database returns at most 1,000 at a time. */
export async function readAllRows<T>(page: (from: number, to: number) => Promise<T[]>, size = 1000): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const next = await page(rows.length, rows.length + size - 1);
    rows.push(...next);
    if (next.length < size) return rows;
  }
}
