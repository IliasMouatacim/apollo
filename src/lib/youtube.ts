/** Restrict extraction to a single public YouTube video; never pass user URLs to a process. */
export function youtubeVideoUrl(input: unknown): string {
  if (typeof input !== 'string' || input.length > 2048) throw new Error('Paste a valid YouTube video link.');
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error('Paste a valid YouTube video link.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('Use an HTTPS YouTube video link.');
  const host = url.hostname.toLowerCase();
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = /^\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error('Paste a link to one YouTube video, not a playlist.');
  return `https://www.youtube.com/watch?v=${id}`;
}
