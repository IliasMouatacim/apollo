import { Query, type QueryResult, type QuerySpec } from './query';

// Everything the page asks of the account: signing in, the library and its
// files. The sign-in itself is a cookie that scripts can't read.

export type User = { id: string; email: string; user_metadata: Record<string, any> };
export type Session = { user: User };
type Problem = { message: string; status: number; code?: string };
type AuthEvent = 'SIGNED_IN' | 'SIGNED_OUT' | 'USER_UPDATED';
type Listener = (event: AuthEvent, session: Session | null) => void;

const USER_KEY = 'apollo_user';
/** Where the sign-in lived while Apollo used Supabase. */
const OLD_KEY = 'sb-iokcbcxmxaryoqioqfhz-auth-token';
const OFFLINE = 'Couldn’t reach Apollo. Check your connection and try again.';

const listeners = new Set<Listener>();
/** Undefined until read. The page opens with it before the server has answered. */
let known: User | null | undefined;

function current() {
  if (known === undefined && typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(OLD_KEY);
      const saved = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      known = typeof saved?.id === 'string' ? { user_metadata: {}, ...saved } : null;
    } catch { known = null; }
  }
  return known ?? null;
}

function setUser(user: User | null, event: AuthEvent) {
  known = user;
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch { /* Private browsing: this tab still knows. */ }
  for (const listener of listeners) listener(event, user && { user });
}

if (typeof window !== 'undefined') {
  // Signing in or out in another tab applies here too.
  window.addEventListener('storage', event => {
    if (event.key !== USER_KEY && event.key !== null) return;
    const before = current()?.id;
    known = undefined;
    const user = current();
    if (user?.id !== before) for (const listener of listeners) listener(user ? 'SIGNED_IN' : 'SIGNED_OUT', user && { user });
  });
}

/** Asks Apollo's server. Never throws: a dropped connection is status 0. */
async function ask(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<{ data: any; error: Problem | null; status: number }> {
  const asking = current()?.id;
  try {
    const response = await fetch(path, {
      method, cache: 'no-store', redirect: 'error', signal: signal ?? AbortSignal.timeout(30_000),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(asking ? { 'X-Apollo-Account': asking } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    // The sign-in ended, unless the account changed while this was on its way.
    if (response.status === 401 && asking && current()?.id === asking) setUser(null, 'SIGNED_OUT');
    if (response.ok && data) return { data, error: null, status: response.status };
    return { data: null, status: response.status, error: { message: data?.error || OFFLINE, code: data?.code, status: response.status } };
  } catch {
    return { data: null, status: 0, error: { message: OFFLINE, status: 0 } };
  }
}

async function runQuery(spec: QuerySpec): Promise<QueryResult> {
  const { data, error, status } = await ask('POST', '/api/db', spec);
  return { data: data?.data ?? null, error, status };
}

const auth = {
  /** The account this browser is signed in to, without waiting for the server. */
  async getSession() {
    const user = current();
    return { data: { session: user && { user } } };
  },
  /** The account as the server knows it now. */
  async getUser() {
    const { data, error, status } = await ask('GET', '/api/auth');
    if (data?.user && data.user.id === current()?.id) {
      if (JSON.stringify(data.user) !== JSON.stringify(current())) setUser(data.user, 'USER_UPDATED');
    }
    return { data: { user: (data?.user ?? null) as User | null }, error, status };
  },
  onAuthStateChange(listener: Listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  async signIn(email: string, password: string) {
    const { data, error } = await ask('POST', '/api/auth', { email, password });
    if (data?.user) setUser(data.user, 'SIGNED_IN');
    return { user: (data?.user ?? null) as User | null, error };
  },
  async saveSettings(changes: Record<string, string | boolean>) {
    const { data, error } = await ask('PATCH', '/api/auth', changes);
    if (data?.user) setUser(data.user, 'USER_UPDATED');
    return { user: (data?.user ?? null) as User | null, error };
  },
  /** Signs out on this device only. */
  async signOut() {
    const { error, status } = await ask('DELETE', '/api/auth');
    if (error && status !== 401) return { error };
    if (current()) setUser(null, 'SIGNED_OUT');
    return { error: null };
  },
};

const media = {
  /** Lasting private links. */
  async links(paths: string[]) {
    const { data, error } = await ask('POST', '/api/media', { action: 'play', paths });
    return { data: (data?.links ?? []) as { path: string; signedUrl: string | null }[], error };
  },
  /** 'restore' is for a file one of the account's songs already points to. */
  async upload(path: string, file: Blob, type: string, action: 'upload' | 'restore' = 'upload') {
    const { data, error } = await ask('POST', '/api/media', { action, paths: [path] });
    if (error) return { error };
    if (!data.links[0]?.signedUrl) return { error: { message: 'That song isn’t in your library anymore.', status: 403 } };
    try {
      // Straight to the storage, so a large file never has to fit through the server.
      const response = await fetch(data.links[0].signedUrl, { method: 'PUT', body: file, headers: { 'Content-Type': type } });
      return { error: response.ok ? null : { message: 'The file couldn’t be saved. Try again.', status: response.status } };
    } catch {
      return { error: { message: OFFLINE, status: 0 } };
    }
  },
  async remove(paths: string[]) {
    const { error } = await ask('POST', '/api/media', { action: 'remove', paths });
    return { error };
  },
};

export const apollo = { auth, media, ask, from: (table: string) => new Query(table, runQuery) };
