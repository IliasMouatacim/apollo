import { sharpCover } from '../lib/video-cover';

export type Song = {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  year: number | null;
  url: string;
  cover_url: string | null;
  is_liked?: boolean;
  plays?: number;
  created_at?: string;
  genre?: string;
  user_id?: string | null;
  user_email?: string | null;
};

export type Playlist = {
  id: string;
  name: string;
  color: string;
  songIds: string[];
};

/** How a screen reader names a song's button. */
export function spokenName(song: Song) {
  return song.artist && song.artist !== 'Unknown Artist' ? `${song.title} by ${song.artist}` : song.title;
}

export function cover(song: Song) {
  return song.cover_url ? sharpCover(song.cover_url) : sleeve(song);
}

function sleeve(song: Song) {
  let hash = 0;
  for (const char of song.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return '/sleeve-' + hash % 6 + '.webp';
}

export function trackArt(song: Song) {
  return {
    src: cover(song),
    onError: (event: React.SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      const shown = image.getAttribute('src');
      // A YouTube song still has its small picture when the sharp one can't be made.
      const fallback = song.cover_url && shown === sharpCover(song.cover_url) && shown !== song.cover_url ? song.cover_url : sleeve(song);
      if (shown !== fallback) image.src = fallback;
    },
  };
}
