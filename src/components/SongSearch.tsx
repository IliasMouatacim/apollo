'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { Recording } from '@/lib/song-search';
import { convert } from './YouTubeImport';
import styles from './SongSearch.module.css';
import { saveMessage, type useBackgroundSaves } from './BackgroundSaves';
import { recordingCover } from '@/lib/background-save';
import type { Song } from './track-art';

type Props = {
  query: string; songs: Song[]; youtKey: string;
  apifyConnected: boolean; apifyChecking: boolean; apifyError?: string;
  onApifyChange: (token?: string) => Promise<void>;
  setYoutKey: (key: string) => void; saves: ReturnType<typeof useBackgroundSaves>;
};

export default function SongSearch({ query, songs, apifyConnected, apifyChecking, apifyError, onApifyChange, youtKey, setYoutKey, saves }: Props) {
  const [changingApify, setChangingApify] = useState(false);
  const [apifyMessage, setApifyMessage] = useState('');
  const [results, setResults] = useState<Recording[]>([]);
  const [status, setStatus] = useState('Searching YouTube…');
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState('');
  const [pending, setPending] = useState('');
  const [progress, setProgress] = useState('Preparing…');
  const [ready, setReady] = useState<{ id: string; file: File; href: string; runId?: string }>();
  const conversion = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) throw new Error('Sign in again to search YouTube.');
        const response = await fetch('/api/youtube', {
          method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
          body: JSON.stringify({ query }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body?.results)) throw new Error(body?.error || 'YouTube search failed. Try again.');
        if (signal.aborted) return;
        setResults(body.results);
        setStatus(body.results.length ? '' : 'No recordings up to 10 minutes found. Try another title or artist.');
      } catch (e) {
        if (!signal.aborted) setStatus((e as Error).name === 'TimeoutError' ? 'Search timed out. Try again.' : (e as Error).message);
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); conversion.current?.abort(); };
  }, [query, retry]);

  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.href); }, [ready]);

  async function download(track: Recording) {
    if (conversion.current) return;
    const controller = new AbortController();
    conversion.current = controller;
    setFailed('');
    setPending(track.id);
    setProgress('Preparing…');
    setStatus('');
    try {
      let audio = ready;
      if (audio?.id !== track.id) {
        const provider = apifyConnected ? { useApify: true as const, title: track.title } : youtKey ? { youtKey, title: track.title, artist: track.artist } : undefined;
        let runId: string | undefined;
        const file = await convert('https://www.youtube.com/watch?v=' + track.id, controller.signal, provider, setProgress, id => { runId = id; });
        if (controller.signal.aborted) return;
        audio = { id: track.id, file, runId, href: URL.createObjectURL(file) };
        setReady(audio);
      }
      const link = document.createElement('a');
      link.href = audio.href;
      link.download = audio.file.name;
      document.body.append(link);
      link.click();
      link.remove();
    } catch (e) {
      if (!controller.signal.aborted) { setFailed(track.id); setStatus((e as Error).message); }
    } finally {
      conversion.current = null;
      setPending('');
    }
  }

  async function changeApify(token?: string) {
    setChangingApify(true);
    setApifyMessage('');
    try {
      await onApifyChange(token);
      setFailed('');
      setStatus(token ? 'Apify is saved to your account.' : 'Apify disconnected.');
    } catch (error) {
      setApifyMessage(error instanceof Error ? error.message : 'Apollo couldn’t update your Apify connection.');
    } finally {
      setChangingApify(false);
    }
  }

  return <section className={styles.results} aria-label="YouTube results">
    {saves.banner(results)}
    <p>Only save audio you own or have permission to download.</p>
    {apifyChecking ? <p role="status">Checking your Apify connection…</p> :
      apifyConnected ? <details><summary className={styles.connected}>Apify connected</summary><button disabled={!!pending || changingApify} onClick={() => void changeApify()}>Disconnect Apify</button></details> :
      <details>
        <summary>Connect Apify</summary>
        <p>Use your Apify API token to download within the free monthly allowance. Apollo saves it to your account so you can use it after refreshing or signing in on another device.</p>
        <p><a href="https://console.apify.com/settings/integrations" target="_blank" rel="noreferrer">Get an Apify API token</a></p>
        <form onSubmit={event => {
          event.preventDefault();
          const token = String(new FormData(event.currentTarget).get('apifyToken')).trim();
          if (token) void changeApify(token);
        }}>
          <input type="password" autoComplete="off" name="apifyToken" aria-label="Apify API token"
            placeholder="Apify API token" required maxLength={160} />
          <button disabled={!!pending || changingApify}>{changingApify ? 'Connecting…' : 'Connect'}</button>
        </form>
      </details>}
    {(apifyMessage || apifyError) && <p role="alert">{apifyMessage || apifyError}</p>}
    {!apifyChecking && !apifyConnected && (youtKey ? <p>Yout enabled · 1 credit per new conversion. <button disabled={!!pending} onClick={() => setYoutKey('')}>Disconnect</button></p> :
      <details>
        <summary>Use a Yout API key</summary>
        <p>Optional if YouTube blocks Apollo. Yout charges one credit per conversion. Apollo keeps your key in memory until you refresh or sign out. Only Yout receives the key from Apollo.</p>
        <form onSubmit={event => {
          event.preventDefault();
          const key = String(new FormData(event.currentTarget).get('key')).trim();
          if (key) { setYoutKey(key); setFailed(''); setStatus('Tap a recording’s download or save button to use Yout.'); }
        }}>
          <input type="password" autoComplete="off" name="key" aria-label="Yout API key" placeholder="Yout API key" required maxLength={512} />
          <button disabled={!!pending}>Use key</button>
        </form>
      </details>)}
    <div role="status">{!failed && status}</div>
    {!results.length && status === 'Searching YouTube…' && <div aria-hidden="true">
      {[0,1,2].map(row => <div key={row} className={'shimmer ' + styles.pending}/>)}
    </div>}
    {!results.length && status !== 'Searching YouTube…' &&
      <button onClick={() => { setStatus('Searching YouTube…'); setRetry(n => n + 1); }}>Retry search</button>}
    {results.map(track => {
      const job = saves.jobs.find(item => item.id === track.id);
      const saved = songs.some(song => song.cover_url === recordingCover(track.id));
      const prepared = ready?.id === track.id ? ready : undefined;
      return <article key={track.id}>
        <div className={styles.track}>
          <img loading="lazy" decoding="async" alt="" src={recordingCover(track.id)}
            onError={event => { event.currentTarget.style.visibility = 'hidden'; }}/>
          <span><strong>{track.title}</strong><small>{track.artist} · {Math.floor(track.seconds / 60)}:{String(track.seconds % 60).padStart(2, '0')}</small></span>
        </div>
        <div className={styles.actions}>
          {job && !job.error ? <span role="status">{saveMessage(job)}</span> : pending === track.id ?
            <><span role="status">{progress}</span><button onClick={() => conversion.current?.abort()}>Cancel</button></> : <>
            <button disabled={!!pending || apifyChecking || changingApify || saved} onClick={() => {
              setFailed('');
              setStatus('');
              void saves.save(track, apifyConnected ? { useApify: true, apifyRunId: prepared?.runId } :
                youtKey ? { youtKey } : undefined);
            }}>
              {saved ? 'Saved' : <><Plus size={17}/>Save to Apollo</>}
            </button>
            {ready?.id === track.id ?
              <a download={ready.file.name} href={ready.href}>Download again</a> :
              <button disabled={!!pending || apifyChecking || changingApify} onClick={() => download(track)}><Download size={16}/>Download MP3</button>}
          </>}
        </div>
        {prepared && youtKey && !job && !apifyConnected && !saved && <p>Saving a new server copy uses one Yout credit.</p>}
        {(job?.error || failed === track.id) && <p role="alert">{job?.error || status}</p>}
      </article>;
    })}
  </section>;
}
