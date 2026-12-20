'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { youtubeVideoUrl } from '@/lib/youtube';

export type ConversionCredentials = { useApify: true; title: string } | { youtKey: string; title: string; artist: string };

export async function convert(
  canonical: string, signal: AbortSignal, provider?: ConversionCredentials,
  onProgress?: (message: string) => void, onRun?: (id: string) => void,
) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error('Sign in to import audio.');
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token };
  const apify = provider && 'useApify' in provider;
  const request = (extra: object, timeout: number, cancellation = false) => fetch('/api/youtube', {
    method: 'POST', redirect: 'error', headers,
    signal: cancellation ? AbortSignal.timeout(timeout) : AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    keepalive: cancellation,
    body: JSON.stringify({ url: canonical, ...provider, ...extra }),
  });
  let response: Response;
  let runId: string | undefined;
  try {
    onProgress?.(apify ? 'Starting Apify…' : 'Converting to MP3…');
    response = await request({}, apify ? 19000 : 175000);
    if (apify && response.status === 202) {
      const job = await response.json();
      if (typeof job.runId !== 'string') throw new Error('Apollo did not receive an Apify run ID.');
      runId = job.runId;
      let status = job.status;
      const deadline = Date.now() + 265_000;
      do {
        onProgress?.(status === 'READY' ? 'Waiting for an Apify worker…' :
          status === 'ABORTING' || status === 'TIMING-OUT' ? 'Apify is stopping the run…' : 'Apify is preparing the MP3…');
        await new Promise(resolve => setTimeout(resolve, 1500));
        if (Date.now() > deadline) throw new Error('Apify took too long to prepare this MP3.');
        response = await request({ apifyRunId: runId }, 65000);
        if (response.status !== 202) break;
        status = (await response.json()).status;
      } while (true);
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error || 'Import failed. Please try again.');
    }
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith('audio/mpeg')) throw new Error('Apollo did not receive an MP3.');
    const name = decodeURIComponent(response.headers.get('X-Apollo-Filename') || 'YouTube audio.mp3');
    if (runId) onRun?.(runId);
    return new File([blob], name, { type: 'audio/mpeg' });
  } catch (error) {
    if (runId) void request({ apifyRunId: runId, cancelApify: true }, 15000, true).catch(() => {});
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('The audio request timed out. Check Apify’s Runs page before retrying.');
    }
    throw error;
  }
}

export default function YouTubeImport({ onImport, disabled, apifyConnected }: { onImport: (file: File) => void; disabled: boolean; apifyConnected?: boolean }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('Preparing…');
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
      const file = await convert(canonical, controller.current.signal, apifyConnected ? { useApify: true, title: 'YouTube audio' } : undefined, setProgress);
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
    <input className="input-cyber" id="youtube-link" type="url" inputMode="url" placeholder="Paste a YouTube video link" value={url}
      disabled={busy || disabled} onChange={e => setUrl(e.target.value)} style={{ width: '100%', minHeight: 44, fontSize: 16 }} />
    <small>Single videos up to 10 minutes. Only import audio you own or have permission to download.</small>
    <button type="button" className="btn-cyber-outline" disabled={busy || disabled || !url.trim()} onClick={importAudio}>
      {busy ? progress : 'Get MP3'}
    </button>
    {busy && <button type="button" className="btn-cyber-outline" onClick={() => controller.current?.abort()}>Cancel import</button>}
    <p role="status" aria-live="polite" style={{ margin: 0 }}>{message}</p>
    {download && <a className="btn-neon" href={download.url} download={download.name}>Download MP3</a>}
  </section>;
}
