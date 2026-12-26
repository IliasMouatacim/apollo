import { apollo } from './apollo';
import type { ConnectedDevice } from './device-connect';

type Message = { event: string; payload: any };

/** How often to ask while another device is open, and while this is the only one. */
const TOGETHER_MS = 2000;
const ALONE_MS = 5000;
/** Several messages at once travel together. */
const GATHER_MS = 150;
/** A forgotten tab stops asking after this long, so the database can sleep. */
const IDLE_MS = 15 * 60_000;

/**
 * Apollo Connect's line between one account's open devices. It asks the server
 * for news every few seconds; messages from here go out at once.
 */
export class RelayChannel {
  private device: ConnectedDevice;
  private handlers: {
    message: (message: Message) => void;
    devices: (devices: ConnectedDevice[]) => void;
    live: (live: boolean) => void;
    busy: () => boolean;
  };
  private cursor: number | null = null;
  private outbox: Message[] = [];
  private others = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dueAt = Infinity;
  private asking = false;
  private closed = false;
  private asleep = false;
  private wasLive: boolean | null = null;
  private lastActive = Date.now();
  private lastState = '';
  /** Where the song started counting from, as the other devices know it. */
  private lastStart = 0;

  constructor(device: ConnectedDevice, handlers: RelayChannel['handlers']) {
    this.device = device;
    this.handlers = handlers;
    for (const name of ['pointerdown', 'keydown', 'focus', 'online']) window.addEventListener(name, this.wake);
    document.addEventListener('visibilitychange', this.wake);
    window.addEventListener('pagehide', this.leave);
    window.addEventListener('pageshow', this.wake);
    this.schedule(0);
  }

  /** Playback updates only matter to devices already seen. Anything else may concern one that has just opened. */
  send(event: string, payload: object) {
    // Started from the lock screen or media keys while this tab was resting.
    if (this.asleep && this.handlers.busy()) {
      this.asleep = false;
      this.lastActive = Date.now();
      this.schedule(0);
    }
    if (event === 'state_sync') {
      if (!this.others && this.cursor !== null) return;
      this.outbox = this.outbox.filter(message => message.event !== 'state_sync');
      const { positionSec, updatedAt, ...rest } = payload as Record<string, unknown>;
      const state = JSON.stringify(rest);
      const start = Date.now() - Number(positionSec) * 1000;
      const jumped = Math.abs(start - this.lastStart) > 2000;
      this.lastStart = start;
      this.outbox.push({ event, payload });
      // The others keep counting by themselves; only a jump can't wait for the next round.
      if (state === this.lastState && !(rest.isPlaying && jumped)) return;
      this.lastState = state;
    } else {
      this.outbox.push({ event, payload });
      if (this.outbox.length > 20) this.outbox.shift();
    }
    this.schedule(GATHER_MS);
  }

  track(device: ConnectedDevice) {
    this.device = device;
    this.schedule(GATHER_MS);
  }

  close() {
    this.leave();
    this.closed = true;
    clearTimeout(this.timer);
    for (const name of ['pointerdown', 'keydown', 'focus', 'online', 'pageshow']) window.removeEventListener(name, this.wake);
    document.removeEventListener('visibilitychange', this.wake);
    window.removeEventListener('pagehide', this.leave);
  }

  private wake = () => {
    if (this.closed || document.visibilityState === 'hidden') return;
    this.lastActive = Date.now();
    if (this.asleep) {
      this.asleep = false;
      this.schedule(0);
    }
  };

  private leave = () => {
    if (this.closed) return;
    this.asleep = true;
    clearTimeout(this.timer);
    this.dueAt = Infinity;
    void fetch('/api/connect', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: this.device, leaving: true }),
    }).catch(() => {});
  };

  private schedule(delay: number) {
    if (this.closed || this.asleep) return;
    const at = Date.now() + delay;
    if (this.asking || at >= this.dueAt) {
      if (this.asking) this.dueAt = Math.min(this.dueAt, at);
      return;
    }
    clearTimeout(this.timer);
    this.dueAt = at;
    this.timer = setTimeout(() => void this.round(), delay);
  }

  private async round() {
    if (this.closed || this.asleep) return;
    if (this.handlers.busy()) this.lastActive = Date.now();
    else if (Date.now() - this.lastActive > IDLE_MS) {
      this.leave();
      return;
    }
    this.asking = true;
    this.dueAt = Infinity;
    const send = this.outbox.splice(0);
    const { data, error } = await apollo.ask('POST', '/api/connect',
      { device: this.device, after: this.cursor, send }, AbortSignal.timeout(12_000));
    if (this.closed) return;
    if (data) {
      this.cursor = data.cursor;
      const devices = data.devices as ConnectedDevice[];
      this.others = devices.filter(device => device.id !== this.device.id).length;
      this.handlers.devices(devices);
      if (this.wasLive !== true) { this.wasLive = true; this.handlers.live(true); }
      for (const [index, message] of (data.messages as Message[]).entries()) {
        // Taps made together arrive together. Each needs the one before it to have taken effect.
        if (index) await new Promise(done => setTimeout(done, 50));
        if (this.closed) return;
        this.handlers.message(message);
      }
    } else {
      // They go out again with the next round, unless there is newer playback news.
      const newer = this.outbox.some(message => message.event === 'state_sync');
      this.outbox.unshift(...send.filter(message => message.event !== 'request_state' && !(newer && message.event === 'state_sync')));
      if (this.wasLive !== false) { this.wasLive = false; this.handlers.live(false); }
      if (error?.status === 401) { this.asleep = true; this.asking = false; return; }
    }
    this.asking = false;
    const next = Math.max(0, this.dueAt - Date.now());
    this.dueAt = Infinity;
    this.schedule(Math.min(next, this.others ? TOGETHER_MS : ALONE_MS));
  }
}
