import { apifyCredentialField, apifyTokenPattern, readApifyToken, sealApifyToken } from '@/lib/apify-credential';
import { reply, sameSite, saveSettings, signedIn } from '@/lib/server/auth';

export const runtime = 'nodejs';

async function connection(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  const user = await signedIn(request);
  if (!user) return reply({ error: 'Your session expired. Sign in again.' }, 401);
  if (request.method === 'GET') {
    return reply({ connected: !!readApifyToken(user.settings[apifyCredentialField], user.id) });
  }

  let encrypted: string | null = null;
  if (request.method === 'PUT') {
    const body = await request.text();
    if (body.length > 1000) return reply({ error: 'Invalid Apify token.' }, 400);
    const input = JSON.parse(body);
    if (typeof input?.token !== 'string' || !apifyTokenPattern.test(input.token)) {
      return reply({ error: 'Enter a valid Apify API token.' }, 400);
    }
    encrypted = sealApifyToken(input.token, user.id);
  }
  await saveSettings(user.id, { [apifyCredentialField]: encrypted });
  return reply({ connected: encrypted !== null });
}

async function handle(request: Request) {
  try {
    return await connection(request);
  } catch {
    return reply({ error: 'Apollo couldn’t update or check your Apify connection. Please retry.' }, 503);
  }
}

export { handle as GET, handle as PUT, handle as DELETE };
