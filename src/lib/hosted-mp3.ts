const limit = 30 * 1024 * 1024;
const failure = (error: string, status = 502) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

// Only called with a canonical URL after Apollo authentication. Never send
// the Supabase bearer token to Yout or forward provider cookies/redirects.
export async function youtMp3(url: string, key: string, title: string, artist: string, signal: AbortSignal) {
  if (!/^[\x21-\x7e]{1,512}$/.test(key)) return failure('Check your Yout API key.', 400);
  const unavailable = () => failure('Yout did not return an MP3. Check your API key and credits before retrying.');
  try {
    const response = await fetch('https://dvr.yout.com/mp3', {
      method: 'POST', redirect: 'manual', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(145000)]),
      headers: { Authorization: key },
      body: new URLSearchParams({
        video_url: Buffer.from(url).toString('base64'), format: 'mp3', audio_quality: '128k',
        start_time: 'false', end_time: 'false', title, artist,
      }),
    });
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      if (response.status === 429) return failure('Yout is busy. Please wait before trying again.', 429);
      return unavailable();
    }
    return await mp3Response(response.body, title, unavailable);
  } catch {
    return unavailable();
  }
}

async function mp3Response(body: ReadableStream<Uint8Array>, title: string, unavailable: () => Response) {
  const reader = body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return failure('This recording exceeds the 30 MB download limit.', 413);
    }
    chunks.push(new Uint8Array(value));
  }
  const audio = new Blob(chunks, { type: 'audio/mpeg' });
  const head = new Uint8Array(await audio.slice(0, 10).arrayBuffer());
  const offset = head[0] === 73 && head[1] === 68 && head[2] === 51
    ? 10 + head.slice(6).reduce((n, b) => n * 128 + b, 0) : 0;
  const frame = new Uint8Array(await audio.slice(offset, offset + 4).arrayBuffer());
  if (size < offset + 100 || frame[0] !== 255 || (frame[1] & 0xe6) !== 0xe2) return unavailable();
  return new Response(audio.stream(), { headers: {
    'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store',
    'X-Apollo-Filename': encodeURIComponent(title.replace(/[\\/\x00-\x1f]/g, '_') + '.mp3'),
  } });
}

// This Actor requires a maximum charge of at least $0.50 per run.
const apifyRun = 'https://api.apify.com/v2/acts/streamers~youtube-video-downloader/run-sync-get-dataset-items?timeout=120&maxTotalChargeUsd=0.50';

export async function apifyMp3(url: string, token: string, title: string, signal: AbortSignal) {
  if (!/^apify_api_[A-Za-z0-9_-]{10,150}$/.test(token)) return failure('Enter a valid Apify API token.', 400);
  const unavailable = () => failure('Apify did not return an MP3. Check your usage in Apify before retrying.');
  const options = {
    redirect: 'error' as const,
    cache: 'no-store' as const,
    signal: AbortSignal.any([signal, AbortSignal.timeout(145000)]),
    headers: { Authorization: 'Bearer ' + token },
  };
  try {
    const run = await fetch(apifyRun, {
      ...options,
      method: 'POST',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ videos: [{ url }], preferredFormat: 'mp3', storeInKVStore: true }),
    });
    if (!run.ok) {
      await run.body?.cancel();
      if (run.status === 401 || run.status === 403) return failure('Apify rejected the token. Check it and reconnect.', 403);
      if (run.status === 400) return failure('Apify rejected the conversion settings. No MP3 was produced.');
      if (run.status === 408 || run.status === 504) return failure('Apify timed out. Check the latest run in Apify before retrying.', 504);
      if (run.status === 402) return failure('Your Apify allowance is exhausted. Check your usage in Apify.', 402);
      if (run.status === 429) return failure('Apify is busy. Wait before retrying.', 429);
      return unavailable();
    }
    const items: unknown = await run.json();
    if (!Array.isArray(items) || items.length !== 1 || typeof items[0]?.downloadedFileUrl !== 'string' || !items[0].downloadedFileUrl) {
      return failure('Apify finished without a downloadable file. Open your latest Apify run to see why.');
    }
    const file = new URL(items[0].downloadedFileUrl);
    // Only read the file from Apify's API. Never forward the token to a provider-supplied host.
    if (file.origin !== 'https://api.apify.com' || file.username || file.password ||
      !/^\/v2\/key-value-stores\/[A-Za-z0-9_-]+\/records\/[^/]+$/i.test(file.pathname)) return unavailable();
    file.hash = '';
    // Apify can own the storage and return a signed URL. Keep that signature
    // intact, and use the user's token only for an unsigned Apify file URL.
    const audio = await fetch(file, file.search ? { ...options, headers: {} } : options);
    if (!audio.ok || !audio.body) {
      await audio.body?.cancel();
      return failure('Apify created a file, but Apollo couldn’t retrieve it.');
    }
    return await mp3Response(audio.body, title, () => failure('Apify returned a file that isn’t a valid MP3.'));
  } catch {
    return unavailable();
  }
}
