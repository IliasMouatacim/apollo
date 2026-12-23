// Apollo Connect logic with no Supabase or React dependency, so it can be unit tested.

export type DeviceKind = 'phone' | 'tablet' | 'desktop';

export type ConnectedDevice = {
  /** One open Apollo tab: `<browser id>:<tab id>`. Commands are addressed to it. */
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
  /** When this was true, in shared time (see sharedNow), so every device agrees on it. */
  updatedAt: number;
  /** Meant to be playing but still loading, so the position is not moving yet. */
  isBuffering?: boolean;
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
  | { type: 'add_queue'; songId: string; next?: boolean }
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

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const BROWSER_ID_KEY = 'apollo_connect_browser_id';
export const TAB_ID_KEY = 'apollo_connect_device_id';
export const DEVICE_NAME_KEY = 'apollo_connect_device_name';

export function detectDeviceInfo(
  nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> | undefined =
    typeof navigator === 'undefined' ? undefined : navigator,
): { name: string; kind: DeviceKind } {
  if (!nav) return { name: 'Web Player', kind: 'desktop' };
  const ua = nav.userAgent || '';
  const platform = nav.platform || '';
  const isIpadDesktop = platform === 'MacIntel' && nav.maxTouchPoints > 1;

  if (/iPhone/i.test(ua)) return { name: 'iPhone', kind: 'phone' };
  if (/iPad/i.test(ua) || isIpadDesktop) return { name: 'iPad', kind: 'tablet' };
  if (/Android/i.test(ua)) {
    if (/Mobile/i.test(ua)) return { name: 'Android Phone', kind: 'phone' };
    return { name: 'Android Tablet', kind: 'tablet' };
  }
  if (/CrOS/i.test(ua)) return { name: 'Chromebook', kind: 'desktop' };

  // Desktops are named "<browser> on <system>", so two browsers on one computer can be told apart.
  const system = /Macintosh|Mac OS X/i.test(ua) ? 'Mac'
    : /Windows/i.test(ua) ? 'Windows'
    : /Linux/i.test(ua) ? 'Linux'
    : '';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|Chromium\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : '';
  if (system && browser) return { name: `${browser} on ${system}`, kind: 'desktop' };
  if (system) return { name: system === 'Mac' ? 'Mac' : `${system} PC`, kind: 'desktop' };
  return { name: 'Web Player', kind: 'desktop' };
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The browser a tab belongs to. IDs from before tabs were grouped have no `:` and stand alone. */
export function browserIdOf(deviceId: string): string {
  const split = deviceId.indexOf(':');
  return split === -1 ? deviceId : deviceId.slice(0, split);
}

export function isSameBrowser(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && browserIdOf(a) === browserIdOf(b));
}

function read(store: KeyValueStore | undefined, key: string): string {
  try {
    return (store?.getItem(key) || '').trim();
  } catch {
    return '';
  }
}

function write(store: KeyValueStore | undefined, key: string, value: string) {
  try {
    store?.setItem(key, value);
  } catch {
    // Private modes and full storage: the ID then lasts for this page only.
  }
}

/**
 * One ID per tab, grouped by a browser ID shared through localStorage, so the
 * device list shows each browser once while commands still reach a single tab.
 * The tab ID lives in sessionStorage so a reload keeps the same identity.
 */
export function createTabDevice(
  local: KeyValueStore | undefined,
  session: KeyValueStore | undefined,
  detected = detectDeviceInfo(),
  makeId = generateId,
): ConnectedDevice {
  let browserId = read(local, BROWSER_ID_KEY);
  if (!browserId || browserId.includes(':')) {
    browserId = makeId();
    write(local, BROWSER_ID_KEY, browserId);
  }

  let id = read(session, TAB_ID_KEY);
  if (!id || browserIdOf(id) !== browserId || id === browserId) {
    id = `${browserId}:${makeId()}`;
    write(session, TAB_ID_KEY, id);
  }

  return {
    id,
    name: read(local, DEVICE_NAME_KEY) || detected.name,
    kind: detected.kind,
    onlineAt: Date.now(),
  };
}

/** A new tab ID in the same browser, for a duplicated tab that copied another tab's sessionStorage. */
export function renewTabId(device: ConnectedDevice, session: KeyValueStore | undefined, makeId = generateId): ConnectedDevice {
  const id = `${browserIdOf(device.id)}:${makeId()}`;
  write(session, TAB_ID_KEY, id);
  return { ...device, id };
}

/**
 * The other devices to list: one entry per browser, never this browser.
 * Each entry is the tab that is playing, or else the tab opened most recently.
 */
export function groupOtherDevices(
  online: ConnectedDevice[],
  selfId: string | undefined,
  activeDeviceId: string | null | undefined,
): ConnectedDevice[] {
  const byBrowser = new Map<string, ConnectedDevice>();
  for (const device of online) {
    if (!device.id || isSameBrowser(device.id, selfId)) continue;
    const browser = browserIdOf(device.id);
    const current = byBrowser.get(browser);
    const better = !current || (current.id !== activeDeviceId &&
      (device.id === activeDeviceId || device.onlineAt > current.onlineAt));
    if (better) byBrowser.set(browser, device);
  }
  return [...byBrowser.values()].sort((a, b) => a.onlineAt - b.onlineAt);
}

let clockOffsetMs = 0;

/** The time every device agrees on: this device's clock, corrected by what setClockOffset measured. */
export function sharedNow(): number {
  return Date.now() + clockOffsetMs;
}

export function setClockOffset(ms: number) {
  if (Number.isFinite(ms)) clockOffsetMs = ms;
}

/**
 * How far this clock is behind the server's. The reply is taken to be from
 * halfway through the request, so the fastest request gives the best answer.
 */
export function bestClockOffset(samples: { sentAt: number; receivedAt: number; serverNow: number }[]): number | null {
  const usable = samples.filter(item => Number.isFinite(item.serverNow) && item.receivedAt >= item.sentAt);
  if (!usable.length) return null;
  const best = usable.reduce((a, b) => (b.receivedAt - b.sentAt < a.receivedAt - a.sentAt ? b : a));
  return best.serverNow - (best.sentAt + best.receivedAt) / 2;
}

/** A change made here to what another device plays. The song moves on meanwhile, so its position is brought up to date. */
export function changeRemote(
  state: RemotePlaybackState,
  changes: Partial<RemotePlaybackState>,
  now = sharedNow(),
): RemotePlaybackState {
  return { ...state, positionSec: interpolatePosition(state, now), ...changes, updatedAt: now };
}

/**
 * The state to show after `incoming` arrives, or null to ignore it. An update
 * sent just before a change made here would undo it on screen for a moment,
 * and a saved copy can be older than what already arrived live.
 */
/** Two devices' messages can pass each other on the way for about this long. */
const CROSSING_MS = 2000;

/**
 * Whether a message from another device still stands after this one took over
 * playback at `claimedAt`. Without this, a message sent just before the other
 * device heard about it makes each device follow the other, and both stop.
 */
export function outranksClaim(
  incoming: { updatedAt: number }, claimedAt: number, kind: 'claim' | 'sync', following: boolean,
): boolean {
  const later = (incoming.updatedAt || 0) - claimedAt;
  // Of two takeovers at the same moment the later one counts, on both devices.
  // Anything further behind is a wrong clock, not a crossing, so it still counts.
  if (kind === 'claim') return later >= 0 || later < -CROSSING_MS;
  return later >= (following ? 0 : CROSSING_MS);
}

export function acceptRemote(
  current: RemotePlaybackState | null,
  incoming: RemotePlaybackState,
  saved = false,
): RemotePlaybackState | null {
  if (!current || current.activeDeviceId !== incoming.activeDeviceId) return incoming;
  const behind = current.updatedAt - incoming.updatedAt;
  if (behind > 0 && (saved || behind < 2000)) return null;
  // While a device reloads a track its length is briefly unknown. Keep the one we had.
  return !incoming.durationSec && incoming.songId === current.songId
    ? { ...incoming, durationSec: current.durationSec }
    : incoming;
}

export function interpolatePosition(
  state: Pick<RemotePlaybackState, 'positionSec' | 'durationSec' | 'isPlaying' | 'updatedAt' | 'isBuffering'>,
  now = sharedNow(),
): number {
  const base = Number.isFinite(state.positionSec) && state.positionSec > 0 ? state.positionSec : 0;
  const elapsed = state.isPlaying && !state.isBuffering && Number.isFinite(state.updatedAt)
    ? Math.max(0, (now - state.updatedAt) / 1000)
    : 0;
  const raw = base + elapsed;
  if (Number.isFinite(state.durationSec) && state.durationSec > 0) {
    return Math.min(state.durationSec, raw);
  }
  return raw;
}

export function clampVolume(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0, Math.min(1, num));
}

export function normalizeDeviceKind(value: unknown): DeviceKind {
  return value === 'phone' || value === 'tablet' || value === 'desktop' ? value : 'desktop';
}

export function normalizeRepeatMode(value: unknown): RepeatMode {
  return value === 'all' || value === 'track' ? value : 'off';
}

type Timers = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

type PublisherSink = {
  broadcast: (state: RemotePlaybackState) => void;
  /** isClaim: this tab is taking over, so the write must not be skipped. */
  persist: (state: RemotePlaybackState, isClaim: boolean) => void;
  /** False while another device is playing. */
  canPublish: () => boolean;
};

type PublisherLimits = { broadcastMs: number; persistMs: number; idlePersistMs: number };

const realTimers: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Rate-limits playback updates. A volume slider or a dragged timeline can fire
 * dozens of changes a second: other devices get at most one broadcast per
 * `broadcastMs` and the database at most one write per `persistMs`, always
 * with the latest state. Routine updates (persist = false) reach the
 * database every `idlePersistMs` at most. Anything queued is dropped once
 * another device takes over, so a late write can never undo its claim.
 */
export class PlaybackPublisher {
  private lastPersistAt = Number.NEGATIVE_INFINITY;
  private broadcastTimer: unknown = null;
  private pendingBroadcast: RemotePlaybackState | null = null;
  private persistTimer: unknown = null;
  private pendingPersist: RemotePlaybackState | null = null;
  private readonly timers: Timers;
  private readonly sink: PublisherSink;
  private readonly limits: PublisherLimits;

  constructor(
    sink: PublisherSink,
    limits: PublisherLimits = { broadcastMs: 200, persistMs: 1000, idlePersistMs: 15_000 },
    timers: Partial<Timers> = {},
  ) {
    this.sink = sink;
    this.limits = limits;
    this.timers = { ...realTimers, ...timers };
  }

  publish(state: RemotePlaybackState, persist: boolean) {
    this.queueBroadcast(state);
    if (this.persistTimer !== null) {
      this.pendingPersist = state;
    } else if (persist || this.timers.now() - this.lastPersistAt >= this.limits.idlePersistMs) {
      this.pendingPersist = state;
      this.persistTimer = this.timers.setTimeout(() => this.flushPersist(), this.limits.persistMs);
    }
  }

  /** Saves a claim at once and drops anything older that was waiting. */
  persistNow(state: RemotePlaybackState) {
    this.cancel();
    this.lastPersistAt = this.timers.now();
    this.sink.persist(state, true);
  }

  cancel() {
    if (this.broadcastTimer !== null) this.timers.clearTimeout(this.broadcastTimer);
    if (this.persistTimer !== null) this.timers.clearTimeout(this.persistTimer);
    this.broadcastTimer = null;
    this.persistTimer = null;
    this.pendingBroadcast = null;
    this.pendingPersist = null;
  }

  private queueBroadcast(state: RemotePlaybackState) {
    if (this.broadcastTimer !== null) {
      this.pendingBroadcast = state;
      return;
    }
    if (this.sink.canPublish()) this.sink.broadcast(state);
    this.startBroadcastWindow();
  }

  private startBroadcastWindow() {
    this.broadcastTimer = this.timers.setTimeout(() => {
      this.broadcastTimer = null;
      const next = this.pendingBroadcast;
      this.pendingBroadcast = null;
      if (next && this.sink.canPublish()) {
        this.sink.broadcast(next);
        this.startBroadcastWindow();
      }
    }, this.limits.broadcastMs);
  }

  private flushPersist() {
    this.persistTimer = null;
    const next = this.pendingPersist;
    this.pendingPersist = null;
    if (!next || !this.sink.canPublish()) return;
    this.lastPersistAt = this.timers.now();
    this.sink.persist(next, false);
  }
}

/**
 * Whether a saved session means another device took over after this tab last
 * claimed playback, in which case this tab must stop rather than overwrite it.
 */
export function isNewerClaimElsewhere(
  saved: Pick<RemotePlaybackState, 'activeDeviceId' | 'updatedAt'> | null,
  selfId: string | undefined,
  claimedAt: number,
): boolean {
  return Boolean(saved && selfId && saved.activeDeviceId !== selfId && saved.updatedAt > claimedAt);
}
