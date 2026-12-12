'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { youtubeVideoUrl } from '@/lib/youtube';

export type ConversionCredentials = { apifyToken: string; title: string } | { youtKey: string; title: string; artist: string };

export async function convert(canonical: string, signal: AbortSignal, provider?: ConversionCredentials) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('Sign in to import audio.');
  const response = await fetch('/api/youtube', {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify({ url: canonical, ...provider }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || 'Import failed. Please try again.');
  }
  const blob = await response.blob();
  if (!blob.size || !blob.type.startsWith('audio/mpeg')) throw new Error('Apollo did not receive an MP3.');
  const name = decodeURIComponent(response.headers.get('X-Apollo-Filename') || 'YouTube audio.mp3');
  return new File([blob], name, { type: 'audio/mpeg' });
}

export default function YouTubeImport({ onImport, disabled, apifyToken }: { onImport: (file: File) => void; disabled: boolean; apifyToken?: string }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => () => { if (download) URL.revokeObjectURL(download.url); }, [download]);

  async function importAudio() {
    setMessage('');
    let canonical: string;
    try { canonical = youtubeVideoUrl(url); } catch (e) { setMessage((e as Error).message); return; }
    setBusy(true);
    controller.current = new AbortController();
    try {
      const file = await convert(canonical, controller.current.signal, apifyToken ? { apifyToken, title: 'YouTube audio' } : undefined);
      const name = file.name;
      setDownload({ url: URL.createObjectURL(file), name });
      onImport(file);
      setMessage('MP3 ready. Download it below, or review the track details and tap Add to Apollo Library.');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMessage((e as Error).message);
    } finally { setBusy(false); }
  }

  return <section aria-label="Import from YouTube" style={{ display: 'grid', gap: 12, marginBottom: 24 }}>
    <label htmlFor="youtube-link">Import from YouTube</label>
    <input id="youtube-link" type="url" inputMode="url" placeholder="Paste a YouTube video link" value={url}
      disabled={busy || disabled} onChange={e => setUrl(e.target.value)} style={{ width: '100%', minHeight: 44, fontSize: 16 }} />
    <small>Single videos up to 10 minutes. Only import audio you own or have permission to download.</small>
    <button type="button" className="btn-cyber-outline" disabled={busy || disabled || !url.trim()} onClick={importAudio}>
      {busy ? 'Converting to MP3… Keep this screen open' : 'Get MP3'}
    </button>
    {busy && <button type="button" className="btn-cyber-outline" onClick={() => controller.current?.abort()}>Cancel import</button>}
    <p role="status" aria-live="polite" style={{ margin: 0 }}>{message}</p>
    {download && <a className="btn-neon" href={download.url} download={download.name}>Download MP3</a>}
  </section>;
}
