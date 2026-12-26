import { createHash, randomBytes } from 'node:crypto';
import { compare } from 'bcryptjs';
import type { Pool } from 'pg';
import { databaseReady, pool } from './database.ts';

export type Account = { id: string; email: string; user_metadata: Record<string, unknown> };

const COOKIE = '__Host-apollo';
const DAYS = 180;
/** Settings a signed-in browser may read and change. */
const OPEN_SETTINGS = ['username', 'apollo_design', 'apollo_covers_checked'];
/** Checked when no account has the address, so both answers take equally long. */
const NOBODY = '$2b$10$rQ738TFGEz6tKzluIKpsKOTfhrq6RdyFz/n7fsWxL9maCvbsrPdVy';
const FAILURES_ALLOWED = { address: 30, person: 10 };

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export const reply = (data: object, status = 200, headers?: HeadersInit) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } });

function cookieToken(request: Request) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE && value) return value;
  }
  return null;
}

export const sessionCookie = (token: string) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${token ? DAYS * 86400 : 0}`;

/** Another website must not be able to change anything with this browser's sign-in. */
export function sameSite(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === (request.headers.get('x-forwarded-host') ?? request.headers.get('host')); } catch { return false; }
}

async function newSession(db: Pool, account: string, kind: 'browser' | 'relay', seconds: number) {
  const token = randomBytes(32).toString('base64url');
  await db.query(`insert into sessions (token_hash, account_id, kind, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))`,
    [hash(token), account, kind, seconds]);
  return token;
}

export type SignedIn = Account & { settings: Record<string, unknown> };
const visible = (settings: Record<string, unknown>) =>
  Object.fromEntries(OPEN_SETTINGS.filter(name => name in settings).map(name => [name, settings[name]]));
export const publicAccount = ({ id, email, user_metadata }: Account): Account => ({ id, email, user_metadata });

async function findSession(db: Pool, token: string, kind: 'browser' | 'relay'): Promise<SignedIn | null> {
  const { rows: [row] } = await db.query(
    `select a.id, a.email, a.settings, s.expires_at < now() + make_interval(days => ${DAYS - 7}) as renew
     from sessions s join accounts a on a.id = s.account_id
     where s.token_hash = $1 and s.kind = $2 and s.expires_at > now()`, [hash(token), kind]);
  if (!row) return null;
  if (kind === 'browser' && row.renew) {
    await db.query(`update sessions set expires_at = now() + make_interval(days => ${DAYS}) where token_hash = $1`, [hash(token)]);
  }
  return { id: row.id, email: row.email, settings: row.settings, user_metadata: visible(row.settings) };
}

/** The account behind a request from Apollo's own page. */
export async function signedIn(request: Request): Promise<SignedIn | null> {
  const token = cookieToken(request);
  const account = token ? await findSession(pool(), token, 'browser') : null;
  // The page may still show an account that another tab has switched away from.
  const expected = request.headers.get('x-apollo-account');
  return account && (!expected || expected === account.id) ? account : null;
}

/** Keeps the cookie as long-lived as the session it belongs to. */
export function renewedCookie(request: Request) {
  const token = cookieToken(request);
  return token ? { 'Set-Cookie': sessionCookie(token) } : undefined;
}

export async function signIn(email: string, password: string, address: string):
  Promise<{ account: SignedIn; token: string } | { problem: string; status: number }> {
  const db = pool();
  const keys = ['person:' + email.toLowerCase(), 'address:' + address];
  const { rows } = await db.query(`select key, count(*)::int as failures from sign_in_failures
    where key = any($1) and at > now() - interval '15 minutes' group by key`, [keys]);
  for (const { key, failures } of rows) {
    if (failures >= (key.startsWith('person:') ? FAILURES_ALLOWED.person : FAILURES_ALLOWED.address)) {
      return { problem: 'Too many attempts. Wait 15 minutes and try again.', status: 429 };
    }
  }
  const { rows: [row] } = await db.query('select id, email, settings, password_hash from accounts where lower(email) = lower($1)', [email]);
  const correct = await compare(password, row?.password_hash ?? NOBODY).catch(() => false);
  if (!row || !correct) {
    await db.query('insert into sign_in_failures (key) select unnest($1::text[])', [keys]);
    return { problem: 'Wrong email or password.', status: 400 };
  }
  await db.query(`delete from sign_in_failures where key = $1 or at < now() - interval '1 day'`, [keys[0]]);
  await db.query('delete from sessions where expires_at < now()');
  const token = await newSession(db, row.id, 'browser', DAYS * 86400);
  return { token, account: { id: row.id, email: row.email, settings: row.settings, user_metadata: visible(row.settings) } };
}

export async function signOut(request: Request) {
  const token = cookieToken(request);
  if (token) await pool().query('delete from sessions where token_hash = $1', [hash(token)]);
}

/** Saves settings. A null removes one. */
export async function saveSettings(account: string, changes: Record<string, unknown>) {
  const { rows: [row] } = await pool().query(
    'update accounts set settings = jsonb_strip_nulls(settings || $2::jsonb) where id = $1 returning id, email, settings',
    [account, JSON.stringify(changes)]);
  return publicAccount({ ...row, user_metadata: visible(row.settings) });
}

/** The settings in a browser's request that it may change, or null when one is wrong. */
export function openSettings(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const entries = Object.entries(input);
  const fine = ([name, value]: [string, unknown]) => OPEN_SETTINGS.includes(name) &&
    (typeof value === 'boolean' || (typeof value === 'string' && value.length <= 100));
  return entries.length && entries.every(fine) ? Object.fromEntries(entries) : null;
}

/** Proves the account to the MP3 conversion server for a few minutes, and is good for nothing else. */
export const relayToken = (account: string) => newSession(pool(), account, 'relay', 300);

const bearer = (request: Request) => request.headers.get('authorization')?.match(/^Bearer ([\w-]{20,200})$/)?.[1];
export async function relayAccount(request: Request) {
  const token = bearer(request);
  return token ? findSession(pool(), token, 'relay') : null;
}

/**
 * Who may use the conversion endpoint: the page's own account, or on the
 * conversion server, which has no database, whoever the website vouches for.
 */
export async function converterAccount(request: Request): Promise<SignedIn | null> {
  if (databaseReady()) return sameSite(request) ? signedIn(request) : null;
  const token = bearer(request);
  if (!token) return null;
  const site = process.env.APOLLO_URL || 'https://apollo-sepia.vercel.app';
  const response = await fetch(new URL('/api/auth', site), {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  const body = response.ok ? await response.json() : null;
  return typeof body?.user?.id === 'string' ? { ...body.user, settings: {} } : null;
}
