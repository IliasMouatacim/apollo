import type { Playlist } from '../components/track-art';

export type PlaylistRow = { id: string; name: string; color: string; song_ids: string[] | null };

export const DEFAULT_PLAYLIST_COLOR = '#4377ce';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Playlists saved in this browser. Anything unreadable is skipped rather than thrown. */
export function parsePlaylists(saved: string | null, makeId: () => string = () => crypto.randomUUID()): Playlist[] {
  let list: unknown;
  try {
    list = JSON.parse(saved || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((item): Playlist[] => {
    const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 200) : '';
    if (!name) return [];
    const ids: unknown[] = Array.isArray(item.songIds) ? item.songIds : [];
    return [{
      id: UUID.test(item.id) ? item.id : makeId(),
      name,
      color: typeof item.color === 'string' && item.color.length <= 50 ? item.color : DEFAULT_PLAYLIST_COLOR,
      songIds: [...new Set(ids.filter((id): id is string => typeof id === 'string' && UUID.test(id)))],
    }];
  });
}

export function fromRow(row: PlaylistRow): Playlist {
  return { id: row.id, name: row.name, color: row.color, songIds: row.song_ids ?? [] };
}

export function toRow(playlist: Playlist): PlaylistRow {
  return { id: playlist.id, name: playlist.name, color: playlist.color, song_ids: playlist.songIds };
}
