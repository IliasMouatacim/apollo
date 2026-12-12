/** Relay conversion to a persistent server while keeping the phone on the app's origin. */
export async function forwardImport(service: string, request: Request, token: string, input: string | { query: string }): Promise<Response> {
  const target = new URL(service);
  if (target.protocol !== 'https:' || target.username || target.password || target.origin === new URL(request.url).origin) {
    throw new Error('Invalid conversion service configuration');
  }
  target.pathname = '/api/youtube';
  target.search = '';
  target.hash = '';
  const upstream = await fetch(target, {
    method: 'POST', redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(typeof input === 'string' ? { url: input } : input),
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(165_000)]),
  });
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const name of ['Content-Type', 'Content-Disposition', 'X-Apollo-Filename', 'Retry-After']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Stream audio: do not buffer large MP3s in the Vercel function.
  return new Response(upstream.body, { status: upstream.status, headers });
}
