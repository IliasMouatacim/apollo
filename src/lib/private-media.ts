type TrackMedia = { url: string; cover_url: string | null };
type SignedPath = { path: string | null; signedUrl: string | null };

export async function resolveMedia<T extends TrackMedia>(
  tracks: T[], sign: (paths: string[]) => Promise<SignedPath[]>,
) {
  const isPublic = (path: string) => /^https?:\/\//i.test(path);
  const paths = new Set<string>();
  for (const track of tracks) {
    for (const path of [track.url, track.cover_url]) {
      if (path && !isPublic(path)) paths.add(path);
    }
  }
  const unique = [...paths];
  const batches = [];
  for (let i = 0; i < unique.length; i += 250) batches.push(sign(unique.slice(i, i + 250)));
  const signed = new Map<string, string>();
  for (const batch of await Promise.all(batches)) {
    for (const item of batch) {
      if (item.path && item.signedUrl) signed.set(item.path, item.signedUrl);
    }
  }
  function resolve(path: string | null) {
    if (!path) return '';
    return isPublic(path) ? path : signed.get(path) || '';
  }
  return tracks.map(track => ({ ...track, url: resolve(track.url), cover_url: resolve(track.cover_url) }));
}
