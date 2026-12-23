'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Playlist } from '@/components/track-art';
import { supabase } from './supabase';
import { fromRow, parsePlaylists, toRow } from './playlists';

/** Where playlists lived before they were saved to the account. */
const legacyKey = (userId: string) => `apollo_custom_playlists_${userId}`;
/** The last known list, shown until the account's own copy arrives. */
const cacheKey = (userId: string) => `apollo_playlists_${userId}`;

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, list: Playlist[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // The account holds the real copy, so a full or blocked cache is harmless.
  }
}

/** Removes this device's copy after signing out. Playlists still waiting to sync are kept. */
export function forgetPlaylists(userId: string) {
  try { localStorage.removeItem(cacheKey(userId)); } catch { /* Nothing was stored. */ }
}

/** Moves playlists made on this device before syncing into the account, once. */
async function importLegacy(userId: string) {
  const key = legacyKey(userId);
  const saved = read(key);
  if (!saved) return;
  const list = parsePlaylists(saved);
  if (list.length) {
    // Keep any new IDs, so a retry after a dropped connection adds no duplicates.
    write(key, list);
    const now = Date.now();
    const { error } = await supabase.from('playlists').upsert(
      list.map((playlist, i) => ({ ...toRow(playlist), user_id: userId, created_at: new Date(now + i).toISOString() })),
      { onConflict: 'id', ignoreDuplicates: true },
    );
    if (error) throw error;
  }
  localStorage.removeItem(key);
}

/** Its message is shown to the user. */
export class PlaylistGoneError extends Error {
  constructor() { super('This playlist was deleted on another device.'); }
}

/** The account's playlists. `save` and `remove` throw if the change did not reach the account. */
export function usePlaylists(userId: string | null) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const listRef = useRef<Playlist[]>([]);
  const accountRef = useRef<string | null>(null);
  /** Only the latest read may replace the list; a local change makes earlier reads stale. */
  const version = useRef(0);

  const show = useCallback((list: Playlist[]) => {
    listRef.current = list;
    setPlaylists(list);
    if (accountRef.current) write(cacheKey(accountRef.current), list);
  }, []);

  const reload = useCallback(async () => {
    if (!userId || accountRef.current !== userId) return;
    const turn = ++version.current;
    try {
      await importLegacy(userId);
      const { data, error } = await supabase.from('playlists')
        .select('id, name, color, song_ids').eq('user_id', userId).order('created_at').order('id');
      if (error) throw error;
      if (turn === version.current && accountRef.current === userId) show(data.map(fromRow));
    } catch (error) {
      console.warn('Playlists could not be refreshed', error);
    }
  }, [userId, show]);

  useEffect(() => {
    accountRef.current = userId;
    version.current++;
    const cached = userId ? parsePlaylists(read(cacheKey(userId))) : [];
    const waiting = userId ? parsePlaylists(read(legacyKey(userId))) : [];
    listRef.current = [...cached, ...waiting.filter(item => !cached.some(known => known.id === item.id))];
    setPlaylists(listRef.current);
    if (!userId) return;

    void reload();
    const onVisible = () => { if (document.visibilityState === 'visible') void reload(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [userId, reload]);

  /** Applies a change that reached the account, then picks up anything other devices did meanwhile. */
  function applied(list: Playlist[]) {
    if (accountRef.current !== userId) return;
    show(list);
    void reload();
  }

  return {
    playlists,
    reload,
    async save(playlist: Playlist, isNew: boolean) {
      if (!userId) return;
      await importLegacy(userId);
      if (isNew) {
        const { error } = await supabase.from('playlists').upsert({ ...toRow(playlist), user_id: userId });
        if (error) throw error;
      } else {
        const { id, ...changes } = toRow(playlist);
        const { data, error } = await supabase.from('playlists')
          .update(changes).eq('id', id).eq('user_id', userId).select('id').maybeSingle();
        if (error) throw error;
        if (!data) {
          applied(listRef.current.filter(item => item.id !== id));
          throw new PlaylistGoneError();
        }
      }
      const known = listRef.current.some(item => item.id === playlist.id);
      applied(known ? listRef.current.map(item => (item.id === playlist.id ? playlist : item)) : [...listRef.current, playlist]);
    },
    async remove(id: string) {
      if (!userId) return;
      await importLegacy(userId);
      const { error } = await supabase.from('playlists').delete().eq('id', id).eq('user_id', userId);
      if (error) throw error;
      applied(listRef.current.filter(item => item.id !== id));
    },
    /** The database already took a deleted song out of every playlist; this updates the screen. */
    forgetSong(songId: string) {
      applied(listRef.current.map(item => ({ ...item, songIds: item.songIds.filter(id => id !== songId) })));
    },
  };
}
