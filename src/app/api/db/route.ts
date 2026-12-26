import { reply, sameSite, signedIn } from '@/lib/server/auth';
import { pool } from '@/lib/server/database';
import { runQuery } from '@/lib/server/query';

export const runtime = 'nodejs';

const LARGEST = 1_000_000;

/** One query on the signed-in account's own rows. */
export async function POST(request: Request) {
  if (!sameSite(request)) return reply({ error: 'Not allowed.' }, 403);
  const text = await request.text();
  if (text.length > LARGEST) return reply({ error: 'That is too much at once.' }, 413);
  let spec: unknown;
  try { spec = JSON.parse(text); } catch { return reply({ error: 'Invalid request.' }, 400); }
  try {
    const account = await signedIn(request);
    if (!account) return reply({ error: 'Sign in again.' }, 401);
    const { data, error, status } = await runQuery(pool(), account.id, spec);
    return error ? reply({ error: error.message }, status) : reply({ data });
  } catch (error) {
    console.error('Library request failed', (error as { code?: string }).code ?? (error as Error).message);
    return reply({ error: 'Apollo couldn’t reach your library. Try again.' }, 503);
  }
}
