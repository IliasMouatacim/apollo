import { supabase } from './supabase';

export async function apifyConnection(userId: string, method: 'GET' | 'PUT' | 'DELETE', token?: string, signal?: AbortSignal) {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user.id !== userId) throw new Error('Sign in again to manage Apify.');
  const response = await fetch('/api/apify', {
    method, signal, cache: 'no-store', redirect: 'error',
    headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: method === 'PUT' ? JSON.stringify({ token }) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.connected !== 'boolean') {
    throw new Error(result?.error || 'Apollo could not check or update your Apify connection.');
  }
  return result.connected as boolean;
}
