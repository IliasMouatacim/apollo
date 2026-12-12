import { apifyCredentialField, apifyTokenPattern, readApifyToken, sealApifyToken } from '@/lib/apify-credential';
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase';

export const runtime = 'nodejs';

function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function connection(request: Request) {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return json({ error: 'Sign in to manage Apify.' }, 401);
  const url = supabaseUrl + '/auth/v1/user';
  const headers = { Authorization: auth, apikey: supabaseAnonKey, 'Content-Type': 'application/json' };
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
  const account = await fetch(url, { headers, signal, cache: 'no-store', redirect: 'error' });
  if (!account.ok) {
    await account.body?.cancel();
    return account.status === 401 || account.status === 403 ?
      json({ error: 'Your session expired. Sign in again.' }, 401) :
      json({ error: 'Apollo could not reach your account.' }, 502);
  }
  const user = await account.json();
  if (typeof user.id !== 'string') return json({ error: 'Sign in to manage Apify.' }, 401);
  if (request.method === 'GET') {
    return json({ connected: !!readApifyToken(user.user_metadata?.[apifyCredentialField], user.id) });
  }

  let encrypted: string | null = null;
  if (request.method === 'PUT') {
    const body = await request.text();
    if (body.length > 1000) return json({ error: 'Invalid Apify token.' }, 400);
    const input = JSON.parse(body);
    if (typeof input?.token !== 'string' || !apifyTokenPattern.test(input.token)) {
      return json({ error: 'Enter a valid Apify API token.' }, 400);
    }
    encrypted = sealApifyToken(input.token, user.id);
  }
  const updated = await fetch(url, {
    method: 'PUT', headers, signal, redirect: 'error', cache: 'no-store',
    body: JSON.stringify({ data: { [apifyCredentialField]: encrypted } }),
  });
  await updated.body?.cancel();
  if (!updated.ok) return json({ error: 'Apollo couldn’t update your Apify connection. Please retry.' }, 502);
  return json({ connected: encrypted !== null });
}

async function handle(request: Request) {
  try {
    return await connection(request);
  } catch {
    return json({ error: 'Apollo couldn’t update or check your Apify connection. Please retry.' }, 503);
  }
}

export { handle as GET, handle as PUT, handle as DELETE };
