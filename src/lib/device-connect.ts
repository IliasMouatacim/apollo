import { supabase } from './supabase';
import {
  DEVICE_NAME_KEY,
  bestClockOffset,
  clampVolume,
  createTabDevice,
  detectDeviceInfo,
  normalizeDeviceKind,
  normalizeRepeatMode,
  renewTabId,
  setClockOffset,
  sharedNow,
  type ConnectedDevice,
  type RemotePlaybackState,
} from './connect-model';

export * from './connect-model';

const MAX_PLAYING_AGE_MS = 2 * 60 * 60 * 1000;
const MAX_PAUSED_AGE_MS = 30 * 60 * 1000;
const TAB_CHANNEL = 'apollo_connect_tabs';

function storage(kind: 'localStorage' | 'sessionStorage'): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window[kind];
  } catch {
    return undefined;
  }
}

let devicePromise: Promise<ConnectedDevice> | null = null;

/**
 * This tab's Connect identity. "Duplicate tab" copies sessionStorage, so
 * ask the other tabs of this browser whether the ID is taken and pick a
 * new one if it is. The answer comes within a few milliseconds; the wait
 * only matters when no other tab is open.
 */
export function claimTabDevice(waitMs = 150): Promise<ConnectedDevice> {
  if (devicePromise) return devicePromise;
  devicePromise = (async () => {
    let device = createTabDevice(storage('localStorage'), storage('sessionStorage'));
    if (typeof BroadcastChannel === 'undefined') return device;

    const tabs = new BroadcastChannel(TAB_CHANNEL);
    const taken = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), waitMs);
      tabs.onmessage = event => {
        if (event.data?.type === 'taken' && event.data.id === device.id) {
          clearTimeout(timer);
          resolve(true);
        }
      };
      tabs.postMessage({ type: 'probe', id: device.id });
    });
    if (taken) device = renewTabId(device, storage('sessionStorage'));

    // Stays open for the life of the page to answer later duplicates.
    const ownId = device.id;
    tabs.onmessage = event => {
      if (event.data?.type === 'probe' && event.data.id === ownId) {
        tabs.postMessage({ type: 'taken', id: ownId });
      }
    };
    return device;
  })();
  return devicePromise;
}

/**
 * Measures this device's clock against the server's, so a song position sent
 * by one device means the same moment on another. Without an answer the last
 * measurement stays in use.
 */
export async function syncClock(): Promise<void> {
  const samples: { sentAt: number; receivedAt: number; serverNow: number }[] = [];
  for (let i = 0; i < 3; i++) {
    try {
      const sentAt = Date.now();
      const response = await fetch('/api/time', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      const receivedAt = Date.now();
      if (response.ok) samples.push({ sentAt, receivedAt, serverNow: Number((await response.json()).now) });
    } catch {
      break;
    }
  }
  const offset = bestClockOffset(samples);
  if (offset !== null) setClockOffset(offset);
}

export function saveDeviceName(rawName: string): string {
  const cleaned = rawName.trim().slice(0, 36);
  const finalName = cleaned || detectDeviceInfo().name;
  try {
    if (cleaned) localStorage.setItem(DEVICE_NAME_KEY, cleaned);
    else localStorage.removeItem(DEVICE_NAME_KEY);
  } catch {
    // Ignore storage errors on restricted browsers.
  }
  return finalName;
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

    const age = sharedNow() - updatedAt;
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
        updated_at: new Date(state.updatedAt || sharedNow()).toISOString(),
      }, { onConflict: 'user_id' });
  } catch {
    // Ignore transient network errors when persisting playback state.
  }
}
