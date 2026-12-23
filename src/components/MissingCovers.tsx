'use client';

import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { coverExtension, shrinkCover } from '@/lib/cover-image';
import { removeUnusedSongMedia } from '@/lib/delete-song';
import { readTags } from '@/lib/id3';
import { remoteFile } from '@/lib/remote-file';
import type { Song } from './track-art';
import styles from './SongSearch.module.css';

/** Until then, uploading a song dropped a cover larger than half a megabyte. */
const READS_LARGE_COVERS = '2026-12-23';
const AT_ONCE = 3;
/** The covers found so far appear after this many. */
const SHOW_EVERY = 15;

type Run = { done: number; total: number };

/**
 * Finds the covers that older uploads left behind in their song files.
 * `finished` is remembered in the account, so every device stops offering it.
 */
export function useMissingCovers({ owner, songs, finished, onFound, onNotice }: {
  owner: string | null; songs: Song[]; finished: boolean;
  onFound: () => void; onNotice: (text: string) => void;
}) {
  const [run, setRun] = useState<Run | null>(null);
  const [hidden, setHidden] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const latest = useRef({ onFound, onNotice });
  useEffect(() => { latest.current = { onFound, onNotice }; });
  useEffect(() => {
    setHidden(false);
    return () => { stop.current?.abort(); stop.current = null; setRun(null); };
  }, [owner]);

  const missing = finished || !owner ? [] : songs.filter(song => !song.cover_url && song.url &&
    song.user_id === owner && (song.created_at ?? '') < READS_LARGE_COVERS);

  async function find() {
    if (!owner || stop.current) return;
    const control = new AbortController();
    const { signal } = control;
    stop.current = control;
    const media = supabase.storage.from('media');
    const waiting = [...missing];
    const total = waiting.length;
    // Songs from one album carry the same picture, so it is stored once.
    const stored = new Map<string, Promise<string>>();
    const used = new Set<string>();
    let done = 0, found = 0, failed = 0;

    async function store(cover: Blob) {
      const image = await shrinkCover(cover);
      const path = `${owner}/covers/${crypto.randomUUID()}.${coverExtension(image.type)}`;
      const { error } = await media.upload(path, image, { contentType: image.type || 'image/jpeg', cacheControl: '31536000' });
      if (error) throw error;
      return path;
    }

    async function repair(song: Song) {
      const { cover } = await readTags(remoteFile(song.url, signal));
      if (!cover || signal.aborted) return;
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await cover.arrayBuffer())).join();
      let saving = stored.get(digest);
      if (!saving) {
        saving = store(cover);
        stored.set(digest, saving);
        saving.catch(() => stored.delete(digest));
      }
      const path = await saving;
      if (signal.aborted) return;
      // Only fills an empty cover: one chosen meanwhile on any device stays.
      const { data, error } = await supabase.from('songs').update({ cover_url: path })
        .eq('id', song.id).eq('user_id', owner).is('cover_url', null).select('id');
      if (error) throw error;
      if (!data.length) return;
      used.add(path);
      if (++found % SHOW_EVERY === 0) latest.current.onFound();
    }

    setRun({ done, total });
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let song = waiting.shift(); song && !signal.aborted; song = waiting.shift()) {
        try {
          await repair(song).catch(async error => {
            if (signal.aborted) throw error;
            await new Promise(resolve => setTimeout(resolve, 1500));
            return repair(song!);
          });
        } catch (error) {
          if (signal.aborted) break;
          failed++;
          console.error('Cover could not be added', song.id, error);
        }
        if (signal.aborted) break;
        setRun({ done: ++done, total });
      }
    }));

    const paths = await Promise.allSettled(stored.values());
    for (const path of paths) {
      if (path.status === 'fulfilled' && !used.has(path.value)) {
        await removeUnusedSongMedia({ url: '', cover_url: path.value }, owner).catch(() => {});
      }
    }
    // Signed out or switched account: nothing here belongs to the screen any more.
    if (stop.current !== control) return;
    stop.current = null;
    if (found) latest.current.onFound();
    const covers = `${found} ${found === 1 ? 'cover' : 'covers'}`;
    if (signal.aborted) latest.current.onNotice(`Stopped. Added ${covers}.`);
    else if (failed) latest.current.onNotice(`Added ${covers}. ${failed} ${failed === 1 ? 'song' : 'songs'} couldn’t be checked. Try again.`);
    else {
      latest.current.onNotice(found ? `Added ${covers}` : 'No covers were found in these song files');
      setHidden(true);
      await supabase.auth.updateUser({ data: { apollo_covers_checked: true } }).catch(() => {});
    }
    setRun(null);
  }

  if (!run && (hidden || !missing.length)) return null;
  const percent = run ? Math.round(run.done / run.total * 100) : 0;
  const count = run?.total ?? missing.length;
  return <div className={styles.save}>
    <ImageIcon size={20} aria-hidden="true"/>
    <div>
      <div className={styles.saveHead}>
        <strong>{run ? 'Finding covers' : `${count} ${count === 1 ? 'song has' : 'songs have'} no cover`}</strong>
        {run && <span className={styles.savePercent}>{percent}%</span>}
      </div>
      {run ? <>
        <span>{run.done} of {run.total} songs checked. Keep Apollo open.</span>
        <div className={styles.saveBar} role="progressbar" aria-label="Finding covers" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div className={styles.saveFill} style={{ width: `${percent}%` }}/>
        </div>
      </> : 'Apollo can look for them inside your song files.'}
    </div>
    {run ? <button className={styles.saveAction} onClick={() => stop.current?.abort()}>Stop</button> : <>
      <button className={styles.saveAction} onClick={find}>Find covers</button>
      <button aria-label="Not now" title="Not now" onClick={() => setHidden(true)}><X size={18}/></button>
    </>}
  </div>;
}
