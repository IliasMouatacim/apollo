import { supabase } from './supabase';

export type DeviceKind = 'phone' | 'tablet' | 'desktop';

export type ConnectedDevice = {
  id: string;
  name: string;
  kind: DeviceKind;
  onlineAt: number;
};

export type RepeatMode = 'off' | 'all' | 'track';

export type RemotePlaybackState = {
  activeDeviceId: string;
  activeDeviceName: string;
  activeDeviceKind: DeviceKind;
  songId: string | null;
  positionSec: number;
  durationSec: number;
  isPlaying: boolean;
  volume: number;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  queueIds: string[];
  updatedAt: number;
};

export type ConnectCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'toggle' }
  | { type: 'seek'; positionSec: number }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'play_song'; songId: string; autoPlay?: boolean }
  | { type: 'set_volume'; volume: number }
  | { type: 'set_shuffle'; isShuffle: boolean }
  | { type: 'set_repeat'; repeatMode: RepeatMode }
  | { type: 'add_queue'; songId: string }
  | { type: 'clear_queue' }
  | { type: 'remove_queue'; index: number }
  | { type: 'move_queue'; index: number; direction: 'up' | 'down' }
  | { type: 'play_queued'; index: number }
  | {
      type: 'transfer_here';
      songId: string | null;
      positionSec: number;
      isPlaying: boolean;
      volume: number;
      isShuffle: boolean;
      repeatMode: RepeatMode;
      queueIds: string[];
    };

const DEVICE_ID_KEY = 'apollo_connect_device_id';
const DEVICE_NAME_KEY = 'apollo_connect_device_name';
const MAX_PLAYING_AGE_MS = 2 * 60 * 60 * 1000;
const MAX_PAUSED_AGE_MS = 30 * 60 * 1000;

export function detectDeviceInfo(): { name: string; kind: DeviceKind } {
  if (typeof navigator === 'undefined') {
    return { name: 'Web Player', kind: 'desktop' };
  }
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const isIpadDesktop = platform === 'MacIntel' && navigator.maxTouchPoints > 1;

  if (/iPhone/i.test(ua)) return { name: 'iPhone', kind: 'phone' };
  if (/iPad/i.test(ua) || isIpadDesktop) return { name: 'iPad', kind: 'tablet' };
  if (/Android/i.test(ua)) {
    if (/Mobile/i.test(ua)) return { name: 'Android Phone', kind: 'phone' };
    return { name: 'Android Tablet', kind: 'tablet' };
  }
  if (/CrOS/i.test(ua)) return { name: 'Chromebook', kind: 'desktop' };
  if (/Macintosh|Mac OS X/i.test(ua)) return { name: 'Mac', kind: 'desktop' };
  if (/Windows/i.test(ua)) return { name: 'Windows PC', kind: 'desktop' };
  if (/Linux/i.test(ua)) return { name: 'Linux PC', kind: 'desktop' };
  return { name: 'Web Player', kind: 'desktop' };
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getOrCreateDevice(): ConnectedDevice {
  const detected = detectDeviceInfo();
  let id = '';
  let savedName = '';
  try {
    id = sessionStorage.getItem(DEVICE_ID_KEY) || '';
    if (!id) {
      id = generateId();
      sessionStorage.setItem(DEVICE_ID_KEY, id);
    }
  } catch {
    id = generateId();
  }
  try {
    savedName = (localStorage.getItem(DEVICE_NAME_KEY) || '').trim();
  } catch {
    savedName = '';
  }
  return {
    id,
    name: savedName || detected.name,
    kind: detected.kind,
    onlineAt: Date.now(),
  };
}

export function saveDeviceName(rawName: string): string {
  const cleaned = rawName.trim().slice(0, 36);
  const fallback = detectDeviceInfo().name;
  const finalName = cleaned || fallback;
  try {
    if (cleaned) localStorage.setItem(DEVICE_NAME_KEY, cleaned);
    else localStorage.removeItem(DEVICE_NAME_KEY);
  } catch {
    // Ignore storage errors on restricted browsers.
  }
  return finalName;
}

export function interpolatePosition(
  state: Pick<RemotePlaybackState, 'positionSec' | 'durationSec' | 'isPlaying' | 'updatedAt'>,
  now = Date.now(),
): number {
  const base = Number.isFinite(state.positionSec) && state.positionSec > 0 ? state.positionSec : 0;
  const elapsed = state.isPlaying && Number.isFinite(state.updatedAt)
    ? Math.max(0, (now - state.updatedAt) / 1000)
    : 0;
  const raw = base + elapsed;
  if (Number.isFinite(state.durationSec) && state.durationSec > 0) {
    return Math.min(state.durationSec, raw);
  }
  return raw;
}

function clampVolume(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0, Math.min(1, num));
}

function normalizeDeviceKind(value: unknown): DeviceKind {
  return value === 'phone' || value === 'tablet' || value === 'desktop' ? value : 'desktop';
}

function normalizeRepeatMode(value: unknown): RepeatMode {
  return value === 'all' || value === 'track' ? value : 'off';
}

export async function loadPlaybackSession(userId: string): Promise<RemotePlaybackState | null> {
  if (!userId) return null;
  try {
    const { data, error } = await supabase
      .from('playback_sessions')
      .select('active_device_id, active_device_name, active_device_kind, song_id, position_sec, duration_sec, is_playing, volume, is_shuffle, repeat_mode, queue_ids, updated_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return null;
    const updatedAt = Date.parse(data.updated_at);
    if (!Number.isFinite(updatedAt)) return null;

    const age = Date.now() - updatedAt;
    const maxAge = data.is_playing ? MAX_PLAYING_AGE_MS : MAX_PAUSED_AGE_MS;
    if (age > maxAge) return null;

    return {
      activeDeviceId: String(data.active_device_id),
      activeDeviceName: String(data.active_device_name || 'Other device'),
      activeDeviceKind: normalizeDeviceKind(data.active_device_kind),
      songId: data.song_id ? String(data.song_id) : null,
      positionSec: Number.isFinite(Number(data.position_sec)) ? Math.max(0, Number(data.position_sec)) : 0,
      durationSec: Number.isFinite(Number(data.duration_sec)) ? Math.max(0, Number(data.duration_sec)) : 0,
      isPlaying: Boolean(data.is_playing),
      volume: clampVolume(data.volume),
      isShuffle: Boolean(data.is_shuffle),
      repeatMode: normalizeRepeatMode(data.repeat_mode),
      queueIds: Array.isArray(data.queue_ids) ? data.queue_ids.map(String) : [],
      updatedAt,
    };
  } catch {
    return null;
  }
}

export async function savePlaybackSession(userId: string, state: RemotePlaybackState): Promise<void> {
  if (!userId || !state.activeDeviceId) return;
  try {
    await supabase
      .from('playback_sessions')
      .upsert({
        user_id: userId,
        active_device_id: state.activeDeviceId,
        active_device_name: state.activeDeviceName.slice(0, 64),
        active_device_kind: normalizeDeviceKind(state.activeDeviceKind),
        song_id: state.songId || null,
        position_sec: Number.isFinite(state.positionSec) ? Math.max(0, state.positionSec) : 0,
        duration_sec: Number.isFinite(state.durationSec) ? Math.max(0, state.durationSec) : 0,
        is_playing: Boolean(state.isPlaying),
        volume: clampVolume(state.volume),
        is_shuffle: Boolean(state.isShuffle),
        repeat_mode: normalizeRepeatMode(state.repeatMode),
        queue_ids: state.queueIds,
        updated_at: new Date(state.updatedAt || Date.now()).toISOString(),
      }, { onConflict: 'user_id' });
  } catch {
    // Ignore transient network errors when persisting playback state.
  }
}
