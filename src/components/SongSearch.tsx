'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Plus, MonitorPlay } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import type { Recording } from '@/lib/song-search';
import { convert } from './YouTubeImport';
import styles from './SongSearch.module.css';

async function saveRecording(userId: string, track: Recording, file: File) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session || session.user.id !== userId) throw new Error('Sign in again to save this recording.');
  const path = userId + '/music/' + crypto.randomUUID() + '.mp3';
  const media = supabase.storage.from('media');
  const { error: uploadError } = await media.upload(path, file);
  if (uploadError) throw new Error('Upload failed. Tap Save to Apollo to retry.');
  const { error, status } = await supabase.from('songs').insert({
    url: path, title: track.title, artist: track.artist, user_id: userId, user_email: session.user.email,
    cover_url: 'https://i.ytimg.com/vi/' + track.id + '/mqdefault.jpg',
  });
  if (error) {
    if (status >= 400 && status < 500) await media.remove([path]);
    throw new Error('Could not confirm the save. Check your library before retrying.');
  }
}

type Props = {
  query: string; userId: string; youtKey: string;
  apifyConnected: boolean; apifyChecking: boolean; apifyError?: string;
  onApifyChange: (token?: string) => Promise<void>;
  setYoutKey: (key: string) => void; onSaved: () => void;
};

export default function SongSearch({ query, userId, apifyConnected, apifyChecking, apifyError, onApifyChange, youtKey, setYoutKey, onSaved }: Props) {
  const [changingApify, setChangingApify] = useState(false);
  const [apifyMessage, setApifyMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');
  const [results, setResults] = useState<Recording[]>([]);
  const [status, setStatus] = useState('Searching YouTube…');
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState('');
  const [pending, setPending] = useState('');
  const [progress, setProgress] = useState('Preparing…');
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

  async function prepare(track: Recording, save: boolean) {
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
        const file = await convert('https://www.youtube.com/watch?v=' + track.id, controller.signal, provider, setProgress);
        if (controller.signal.aborted) return;
        audio = { id: track.id, file, href: URL.createObjectURL(file) };
        setReady(audio);
      }
      if (save) {
        setSaving(true);
        await saveRecording(userId, track, audio.file);
        setSaved(track.id);
        onSaved();
      } else {
        const link = document.createElement('a');
        link.href = audio.href;
        link.download = audio.file.name;
        document.body.append(link);
        link.click();
        link.remove();
      }
    } catch (e) {
      if (!controller.signal.aborted) { setFailed(track.id); setStatus((e as Error).message); }
    } finally {
      conversion.current = null;
      setPending('');
      setSaving(false);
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
    <h2><MonitorPlay size={24} /> On YouTube</h2>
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
    {!results.length && status !== 'Searching YouTube…' &&
      <button onClick={() => { setStatus('Searching YouTube…'); setRetry(n => n + 1); }}>Retry search</button>}
    {results.map(track => <article key={track.id}>
      <div className={styles.track}>
        <img loading="lazy" decoding="async" alt="" src={'https://i.ytimg.com/vi/' + track.id + '/mqdefault.jpg'} />
        <span><strong>{track.title}</strong><small>{track.artist} · {Math.floor(track.seconds / 60)}:{String(track.seconds % 60).padStart(2, '0')}</small></span>
      </div>
      <div className={styles.actions}>
        {pending === track.id ? saving ? <span role="status">Saving to Apollo…</span> :
          <><span role="status">{progress}</span><button onClick={() => conversion.current?.abort()}>Cancel</button></> : <>
          {ready?.id === track.id ?
            <a download={ready.file.name} href={ready.href}>Download again</a> :
            <button disabled={!!pending || apifyChecking || changingApify} onClick={() => prepare(track, false)}><Download size={16}/>Download MP3</button>}
          <button disabled={!!pending || apifyChecking || changingApify || saved === track.id} onClick={() => prepare(track, true)}>
            {saved === track.id ? 'Saved' : <><Plus size={17}/>Save to Apollo</>}
          </button>
        </>}
      </div>
      {failed === track.id && <p role="alert">{status}</p>}
    </article>)}
  </section>;
}
