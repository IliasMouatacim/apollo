import { openSettings, publicAccount, relayAccount, renewedCookie, reply, sameSite, saveSettings, sessionCookie, signIn, signOut, signedIn } from '@/lib/server/auth';

export const runtime = 'nodejs';

const trouble = (error: unknown) => {
  console.error('Sign-in request failed', (error as { code?: string }).code ?? (error as Error).message);
  return reply({ error: 'Apollo couldn’t reach your account. Try again.' }, 503);
};

/** Who is signed in. The conversion server asks this with a relay token. */
export async function GET(request: Request) {
  try {
    const relay = request.headers.has('authorization');
    const account = relay ? await relayAccount(request) : await signedIn(request);
    return account ? reply({ user: publicAccount(account) }, 200, relay ? undefined : renewedCookie(request)) : reply({ user: null }, 401);
  } catch (error) { return trouble(error); }
}

/** Signs in. */
export async function POST(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  const body = await request.json().catch(() => null);
  const { email, password } = body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password ||
      email.length > 320 || password.length > 1000) return reply({ error: 'Enter your email and password.' }, 400);
  try {
    const address = request.headers.get('x-real-ip') ?? 'unknown';
    const result = await signIn(email.trim(), password, address);
    if ('problem' in result) return reply({ error: result.problem }, result.status);
    return reply({ user: publicAccount(result.account) }, 200, { 'Set-Cookie': sessionCookie(result.token) });
  } catch (error) { return trouble(error); }
}

/** Saves settings. */
export async function PATCH(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  const changes = openSettings(await request.json().catch(() => null));
  if (!changes) return reply({ error: 'Those settings can’t be saved.' }, 400);
  try {
    const account = await signedIn(request);
    return account ? reply({ user: await saveSettings(account.id, changes) }) : reply({ error: 'Sign in again.' }, 401);
  } catch (error) { return trouble(error); }
}

/** Signs out this browser only. */
export async function DELETE(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  try {
    await signOut(request);
    return reply({ user: null }, 200, { 'Set-Cookie': sessionCookie('') });
  } catch (error) { return trouble(error); }
}
