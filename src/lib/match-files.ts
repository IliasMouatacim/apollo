/** A song whose file or cover is not in the storage. */
export type MissingSong = {
  id: string; title: string; artist: string; path: string;
  /** Of the file as it was first uploaded. */
  size: number | null; md5: string | null;
  needsFile: boolean;
  /** Where its missing cover belongs. */
  cover: string | null;
};

/** Names compared without accents, punctuation, case or track numbers. */
export const plainName = (text: string) => text.normalize('NFKD').toLowerCase()
  .replace(/\.[a-z0-9]{2,4}$/, '').replace(/^\d{10,}-\d+-/, '').replace(/^\d{1,3}\s*[-._)]+\s*/, '')
  .replace(/[^\p{L}\p{N}]+/gu, '');

/** The one song a differing file seems to be, or null when none or several fit. */
export function songByName(songs: MissingSong[], name: string, tags: { title?: string; artist?: string } = {}) {
  const wanted = new Set([plainName(name), ...(tags.title ? [plainName(tags.title), plainName(`${tags.artist ?? ''} ${tags.title}`)] : [])]);
  wanted.delete('');
  const fits = songs.filter(song => [song.path.split('/').pop()!, song.title, `${song.artist} ${song.title}`, `${song.title} ${song.artist}`]
    .some(text => wanted.has(plainName(text))));
  if (fits.length < 2 || !tags.artist) return fits.length === 1 ? fits[0] : null;
  const same = fits.filter(song => plainName(song.artist) === plainName(tags.artist!));
  return same.length === 1 ? same[0] : null;
}
