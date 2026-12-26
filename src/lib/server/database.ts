import { Pool } from 'pg';

const shared = globalThis as { apolloPool?: Pool; apolloPoolUsed?: number };

/** Vercel pauses idle servers, and a connection can break unnoticed meanwhile. */
const TRUSTED_MS = 5_000;

export const databaseReady = () => !!process.env.DATABASE_URL;

/** Connections for the request being answered. Ask again for the next one. */
export function pool() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const now = Date.now();
  if (!shared.apolloPool || now - (shared.apolloPoolUsed ?? 0) > TRUSTED_MS) {
    // The previous pool closes its own idle connections, and still serves a save under way.
    shared.apolloPool = new Pool({
      connectionString: process.env.DATABASE_URL, max: 4,
      idleTimeoutMillis: TRUSTED_MS, connectionTimeoutMillis: 10_000,
    });
    shared.apolloPool.on('error', () => {});
  }
  shared.apolloPoolUsed = now;
  return shared.apolloPool;
}
