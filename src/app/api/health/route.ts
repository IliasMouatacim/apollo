import { databaseReady, pool } from '@/lib/server/database';
import { storageConfig } from '@/lib/server/storage';

export const dynamic = 'force-dynamic';

/** Answers 'ok' while Apollo runs. With ?all it also reports the database and the music storage. */
export async function GET(request: Request) {
  const report: Record<string, string> = { status: 'ok' };
  if (new URL(request.url).searchParams.has('all')) {
    report.storage = storageConfig() ? 'connected' : 'not connected';
    report.database = !databaseReady() ? 'not connected'
      : await pool().query('select 1 from accounts limit 1').then(() => 'connected', () => 'unreachable');
  }
  return Response.json(report, { headers: { 'Cache-Control': 'no-store' } });
}
