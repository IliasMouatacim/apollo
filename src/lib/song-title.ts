const NOISE = /\s*[([]\s*(?:official\s+)?(?:(?:music|lyrics?|hd|4k)\s+)*(?:audio|video|visuali[sz]er|lyrics?)(?:\s+(?:video|hd|4k))?\s*[)\]]/gi;

/**
 * A title for large type. Imported songs are often named like the video,
 * "Artist - Song (Official Audio)", which repeats the artist shown below it.
 */
export function shortTitle(title: string, artist: string): string {
  let short = title.replace(NOISE, '').trim();
  const split = short.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (split && artist && split[1].toLowerCase() === artist.trim().toLowerCase()) short = split[2].trim();
  return short || title;
}
