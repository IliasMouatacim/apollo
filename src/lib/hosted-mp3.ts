const limit = 30 * 1024 * 1024;
const failure = (error: string, status = 502, retryable = false) =>
  Response.json({ error }, {
    status,
    headers: retryable
      ? { 'Cache-Control': 'no-store', 'X-Apollo-Retryable': '1' }
      : { 'Cache-Control': 'no-store' },
  });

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

const apifyOrigin = 'https://api.apify.com';
const actorRun = apifyOrigin + '/v2/acts/streamers~youtube-video-downloader/runs?timeout=240&maxTotalChargeUsd=0.50';
const apifyId = /^[A-Za-z0-9]{10,40}$/;
const apifyJson = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function apifyMp3(
  url: string, token: string, title: string, signal: AbortSignal,
  runId?: string, cancel = false, onProgress?: (progress: number, stage: string) => void,
) {
  if (!/^apify_api_[A-Za-z0-9_-]{10,150}$/.test(token)) return failure('Enter a valid Apify API token.', 400);
  if ((runId !== undefined && !apifyId.test(runId)) || (cancel && !runId)) return failure('Invalid Apify run.', 400);
  const headers = { Authorization: 'Bearer ' + token };
  const request = (endpoint: string | URL, init: RequestInit = {}, timeout = 12000) => fetch(endpoint, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    headers, ...init,
  });
  const runUrl = apifyOrigin + '/v2/actor-runs/' + runId;
  try {
    const run = runId
      ? await request(cancel ? runUrl + '/abort' : runUrl, { method: cancel ? 'POST' : 'GET' })
      : await request(actorRun, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videos: [{ url }], preferredFormat: 'mp3', preferredQuality: '144p', storeInKVStore: true,
          transcriptionAndSubtitle: 'NONE',
        }),
      });

    if (!run.ok) {
      await run.body?.cancel();
      if (run.status === 401 || run.status === 403) return failure('Apify rejected the token. Check it and reconnect.', 403);
      if (run.status === 402) return failure('Your Apify allowance is exhausted. Check your usage in Apify.', 402);
      if (run.status === 429) return failure('Apify is busy. Check your runs before retrying.', 429);
      return failure('Apify rejected the request. Check your latest run in Apify.', 502, Boolean(runId && !cancel && run.status >= 500));
    }
    const { data } = await run.json();
    if (cancel) return apifyJson({ status: 'CANCEL_REQUESTED' });
    if (!runId) {
      if (typeof data?.id !== 'string' || !apifyId.test(data.id)) return failure('Apify did not return a run ID. Check Apify before retrying.');
      return apifyJson({ runId: data.id, status: data.status }, 202);
    }
    if (['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'].includes(data?.status)) {
      return apifyJson({ status: data.status }, 202);
    }
    if (data?.status === 'TIMED-OUT') return failure('Apify ran out of time converting this recording.', 504);
    if (data?.status === 'ABORTED') return failure('Apify cancelled this conversion.', 409);
    if (data?.status !== 'SUCCEEDED' || typeof data.defaultDatasetId !== 'string' || !apifyId.test(data.defaultDatasetId)) {
      return failure('Apify could not finish this conversion. Check run ' + runId + ' in Apify.');
    }

    onProgress?.(78, 'Downloading MP3…');
    const dataset = await request(apifyOrigin + '/v2/datasets/' + data.defaultDatasetId + '/items?limit=1');
    if (!dataset.ok) {
      await dataset.body?.cancel();
      return failure('Apify finished but Apollo could not read the result.');
    }
    const items: unknown = await dataset.json();
    const href: unknown = Array.isArray(items) ? items[0]?.downloadedFileUrl : undefined;
    if (typeof href !== 'string' || !href) return failure('Apify finished without a downloadable file.');
    const file = new URL(href);
    if (file.origin !== apifyOrigin || file.username || file.password ||
      !/^\/v2\/key-value-stores\/[A-Za-z0-9_-]+\/records\/[^/]+$/i.test(file.pathname)) {
      return failure('Apify returned an unsupported file link.');
    }
    file.hash = '';
    // Keep signed storage URLs intact without adding the user's token.
    const audio = await request(file, file.search ? { headers: {} } : {}, 45000);
    if (!audio.ok || !audio.body) {
      await audio.body?.cancel();
      return failure('Apify created a file, but Apollo couldn’t retrieve it.');
    }
    onProgress?.(82, 'Verifying MP3…');
    return await mp3Response(audio.body, title, () => failure('Apify returned a file that isn’t a valid MP3.'));
  } catch (error) {
    const retryablePoll = Boolean(runId && !cancel && !signal.aborted);
    if (error instanceof Error && error.name === 'TimeoutError') {
      return failure('Apify did not respond in time. Check your latest Apify run before retrying.', 504, retryablePoll);
    }
    return failure('Apollo lost contact with Apify. Check your latest run before retrying.', 502, retryablePoll);
  }
}

// Server-side saves keep the same run through every poll. Never automatically
// restart a paid conversion if Apify loses contact or exceeds its deadline.
export async function finishApify(url: string, token: string, title: string, signal: AbortSignal,
  existingRun?: string, interval = 2500, onProgress?: (progress: number, stage: string) => void,
  trackSeconds?: number) {
  let runId = existingRun;
  let transientFailures = 0;
  const runStartedAt = Date.now();
  const expectedConvertMs = Math.max(25_000, Math.min(180_000, 18_000 + (trackSeconds || 210) * 220));
  const { setTimeout: wait } = await import('node:timers/promises');
  onProgress?.(8, 'Starting converter…');
  while (!signal.aborted) {
    const response = await apifyMp3(url, token, title, signal, runId, false, onProgress);
    if (response.status !== 202) {
      if (runId && response.headers.get('X-Apollo-Retryable') === '1' && transientFailures < 3) {
        transientFailures += 1;
        await wait(interval, undefined, { signal });
        continue;
      }
      return response;
    }
    transientFailures = 0;
    const job = await response.json();
    runId ??= job.runId;
    if (!runId) return failure('Apify did not return a run ID. Check Apify before retrying.');
    if (job.status === 'READY') {
      onProgress?.(14, 'Waiting for converter…');
    } else if (job.status === 'RUNNING') {
      const ratio = (Date.now() - runStartedAt) / expectedConvertMs;
      const pct = Math.min(74, Math.round(20 + 54 * (1 - Math.exp(-1.4 * ratio))));
      onProgress?.(pct, 'Converting audio…');
    }
    await wait(interval, undefined, { signal });
  }
  return failure('Apify timed out. Check your runs before retrying.', 504);
}
