import { supabase } from './supabase';

export async function deleteSong(id: string, userId: string) {
  const { data: removed, error } = await supabase.from('songs')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('url, cover_url')
    .maybeSingle();
  if (error) throw error;

  if (!removed) {
    // Another device may already have removed the track. Verify before
    // treating an empty delete response as success.
    const { data: existing, error: lookupError } = await supabase.from('songs')
      .select('id').eq('id', id).eq('user_id', userId).maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) throw new Error('The song could not be removed.');
  }
  return removed;
}

export async function removeUnusedSongMedia(
  removed: { url: string; cover_url: string | null },
  userId: string,
) {
  const paths = [...new Set([removed.url, removed.cover_url])]
    .filter((path): path is string => !!path?.startsWith(userId + '/'));

  const unused = await Promise.all(paths.map(async path => {
    // Batch uploads can share a cover. Check both fields against the database
    // so tracks outside the currently loaded page are included.
    const matches = await Promise.all((['url', 'cover_url'] as const).map(field =>
      supabase.from('songs').select('id').eq('user_id', userId).eq(field, path).limit(1),
    ));
    for (const result of matches) {
      if (result.error) throw result.error;
    }
    return matches.some(result => result.data?.length) ? null : path;
  }));

  const files = unused.filter((path): path is string => path !== null);
  if (!files.length) return;
  const { error } = await supabase.storage.from('media').remove(files);
  if (error) throw error;
}
