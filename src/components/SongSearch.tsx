'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Recording } from '@/lib/song-search';
import { convert } from './YouTubeImport';
import styles from './SongSearch.module.css';

export default function SongSearch({ query, onSave }: { query: string; onSave: (file: File) => void }) {
  const [results, setResults] = useState<Recording[]>([]);
  const [status, setStatus] = useState('Searching YouTube…');
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState('');
  const [pending, setPending] = useState('');
  const [ready, setReady] = useState<{ id: string; file: File; href: string }>();
  const conversion = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw new Error('Sign in again to search YouTube.');
        const response = await fetch('/api/youtube', {
          method: 'POST', signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
          body: JSON.stringify({ query }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body?.results)) throw new Error(body?.error || 'YouTube search failed. Try again.');
        if (signal.aborted) return;
        setResults(body.results);
        setStatus(body.results.length ? '' : 'No recordings up to 10 minutes found. Try another title or artist.');
      } catch (e) {
        if (!signal.aborted) setStatus((e as Error).message);
      }
    }, 650);
    return () => { clearTimeout(timer); controller.abort(); conversion.current?.abort(); };
  }, [query, retry]);

  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.href); }, [ready]);

  async function prepare(id: string) {
    const controller = new AbortController();
    conversion.current = controller;
    setFailed('');
    setPending(id);
    setStatus('');
    setReady(undefined);
    try {
      const file = await convert('https://www.youtube.com/watch?v=' + id, controller.signal);
      if (!controller.signal.aborted) setReady({ id, file, href: URL.createObjectURL(file) });
    } catch (e) {
      if (!controller.signal.aborted) { setFailed(id); setStatus((e as Error).message); }
    } finally { setPending(''); }
  }

  return <section className={styles.results} aria-label="YouTube results">
    <h2>On YouTube</h2>
    <p>No library matches. Only download audio you own or have permission to save.</p>
    <div role="status">{!failed && status}</div>
    {!results.length && status !== 'Searching YouTube…' &&
      <button onClick={() => { setStatus('Searching YouTube…'); setRetry(n => n + 1); }}>Retry search</button>}
    {results.map(track => <article key={track.id}>
      <a href={'https://www.youtube.com/watch?v=' + track.id} target="_blank" rel="noreferrer">
        <img alt="" src={'https://i.ytimg.com/vi/' + track.id + '/mqdefault.jpg'} />
        <span><strong>{track.title}</strong><small>{track.artist} · {Math.floor(track.seconds / 60)}:{String(track.seconds % 60).padStart(2, '0')}</small></span>
      </a>
      <div>
        {ready?.id === track.id ? <>
          <a download={ready.file.name} href={ready.href}>Download MP3</a>
          <button onClick={() => onSave(ready.file)}>Add to library</button>
        </> : pending === track.id ?
          <button onClick={() => conversion.current?.abort()}>Converting… Cancel</button> :
          <button disabled={!!pending} onClick={() => prepare(track.id)}>Get MP3</button>}
      </div>
      {failed === track.id && <p role="alert" style={{ flexBasis: '100%' }}>{status} <a style={{color:'#c1dc8a'}} href={'https://www.youtube.com/watch?v=' + track.id} target="_blank" rel="noreferrer">Open YouTube</a></p>}
    </article>)}
  </section>;
}
