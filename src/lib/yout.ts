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
    const reader = response.body.getReader();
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
  } catch {
    return unavailable();
  }
}
