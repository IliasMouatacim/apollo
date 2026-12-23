import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSER_ID_KEY,
  TAB_ID_KEY,
  DEVICE_NAME_KEY,
  PlaybackPublisher,
  acceptRemote,
  outranksClaim,
  bestClockOffset,
  browserIdOf,
  changeRemote,
  clampVolume,
  createTabDevice,
  detectDeviceInfo,
  groupOtherDevices,
  interpolatePosition,
  isNewerClaimElsewhere,
  isSameBrowser,
  normalizeRepeatMode,
  renewTabId,
} from '../src/lib/connect-model.ts';

function store(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

const ids = (...values) => () => values.shift();
const mac = { name: 'Mac', kind: 'desktop' };

test('tabs of one browser share a browser ID but keep their own tab ID', () => {
  const local = store();
  const first = createTabDevice(local, store(), mac, ids('browser', 'tab-a'));
  const second = createTabDevice(local, store(), mac, ids('tab-b'));
  assert.equal(first.id, 'browser:tab-a');
  assert.equal(second.id, 'browser:tab-b');
  assert.ok(isSameBrowser(first.id, second.id));
  assert.equal(local.getItem(BROWSER_ID_KEY), 'browser');
});

test('a reload keeps the tab ID, and an ID from before grouping is replaced', () => {
  const local = store({ [BROWSER_ID_KEY]: 'browser' });
  assert.equal(createTabDevice(local, store({ [TAB_ID_KEY]: 'browser:tab-a' }), mac, ids()).id, 'browser:tab-a');
  const session = store({ [TAB_ID_KEY]: 'old-uuid' });
  assert.equal(createTabDevice(local, session, mac, ids('tab-c')).id, 'browser:tab-c');
  assert.equal(session.getItem(TAB_ID_KEY), 'browser:tab-c');
});

test('a saved device name wins over the detected one', () => {
  const local = store({ [BROWSER_ID_KEY]: 'b', [DEVICE_NAME_KEY]: 'Studio' });
  assert.equal(createTabDevice(local, store(), mac, ids('t')).name, 'Studio');
});

test('storage that throws still yields a usable device', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
  const device = createTabDevice(broken, broken, mac, ids('b', 't'));
  assert.equal(device.id, 'b:t');
});

test('a duplicated tab gets a new tab ID in the same browser', () => {
  const session = store();
  const renewed = renewTabId({ id: 'browser:tab-a', name: 'Mac', kind: 'desktop', onlineAt: 1 }, session, ids('tab-z'));
  assert.equal(renewed.id, 'browser:tab-z');
  assert.equal(session.getItem(TAB_ID_KEY), 'browser:tab-z');
});

test('IDs from before grouping stand alone', () => {
  assert.equal(browserIdOf('legacy'), 'legacy');
  assert.ok(!isSameBrowser('legacy', 'other'));
  assert.ok(!isSameBrowser(undefined, 'x:y'));
});

test('the device list shows each other browser once and never this browser', () => {
  const online = [
    { id: 'me:1', name: 'Mac', kind: 'desktop', onlineAt: 1 },
    { id: 'me:2', name: 'Mac', kind: 'desktop', onlineAt: 2 },
    { id: 'phone:1', name: 'iPhone', kind: 'phone', onlineAt: 3 },
    { id: 'pc:1', name: 'PC', kind: 'desktop', onlineAt: 4 },
    { id: 'pc:2', name: 'PC', kind: 'desktop', onlineAt: 5 },
  ];
  assert.deepEqual(groupOtherDevices(online, 'me:1', null).map(d => d.id), ['phone:1', 'pc:2']);
  // The tab that is playing represents its browser, even if it is older.
  assert.deepEqual(groupOtherDevices(online, 'me:1', 'pc:1').map(d => d.id), ['phone:1', 'pc:1']);
});

test('position moves on while playing and stops at the end', () => {
  const state = { positionSec: 10, durationSec: 30, isPlaying: true, updatedAt: 1_000 };
  assert.equal(interpolatePosition(state, 6_000), 15);
  assert.equal(interpolatePosition(state, 60_000), 30);
  assert.equal(interpolatePosition({ ...state, isPlaying: false }, 60_000), 10);
  assert.equal(interpolatePosition({ ...state, positionSec: Number.NaN }, 1_000), 0);
});

test('detects common devices', () => {
  assert.deepEqual(detectDeviceInfo({ userAgent: 'iPhone', platform: '', maxTouchPoints: 5 }), { name: 'iPhone', kind: 'phone' });
  assert.deepEqual(detectDeviceInfo({ userAgent: 'Mac OS X', platform: 'MacIntel', maxTouchPoints: 5 }), { name: 'iPad', kind: 'tablet' });
  assert.deepEqual(detectDeviceInfo({ userAgent: 'Android Tablet', platform: '', maxTouchPoints: 5 }), { name: 'Android Tablet', kind: 'tablet' });
  assert.deepEqual(detectDeviceInfo(undefined), { name: 'Web Player', kind: 'desktop' });
});

test('names desktops by browser and system', () => {
  const desktop = userAgent => detectDeviceInfo({ userAgent, platform: '', maxTouchPoints: 0 }).name;
  assert.equal(desktop('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'), 'Chrome on Linux');
  assert.equal(desktop('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'), 'Safari on Mac');
  assert.equal(desktop('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'), 'Edge on Windows');
  assert.equal(desktop('Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0'), 'Firefox on Windows');
  assert.equal(desktop('Mozilla/5.0 (X11; Linux x86_64)'), 'Linux PC');
});

test('normalizers reject bad values', () => {
  assert.equal(clampVolume(4), 1);
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume('x'), 1);
  assert.equal(normalizeRepeatMode('loop'), 'off');
  assert.equal(normalizeRepeatMode('track'), 'track');
});

function fakeClock() {
  let now = 0;
  let timers = [];
  return {
    timers: {
      now: () => now,
      setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
      clearTimeout: t => { timers = timers.filter(x => x !== t); },
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter(t => t !== due);
        now = due.at;
        due.fn();
      }
      now = end;
    },
  };
}

function publisher({ canPublish = () => true } = {}) {
  const clock = fakeClock();
  const sent = [], saved = [];
  const pub = new PlaybackPublisher(
    { broadcast: s => sent.push(s.volume), persist: s => saved.push(s.volume), canPublish },
    { broadcastMs: 200, persistMs: 1000, idlePersistMs: 15_000 },
    clock.timers,
  );
  return { pub, clock, sent, saved };
}

const state = volume => ({ volume });

test('a burst of changes sends the first at once, then the latest, and saves once', () => {
  const { pub, clock, sent, saved } = publisher();
  for (let i = 1; i <= 20; i++) { pub.publish(state(i / 20), true); clock.advance(5); }
  assert.deepEqual(sent, [0.05]);
  clock.advance(1000);
  assert.deepEqual(sent, [0.05, 1]);
  assert.deepEqual(saved, [1]);
});

test('routine updates are saved at most every 15 seconds', () => {
  const { pub, clock, saved } = publisher();
  pub.publish(state(0.1), false);
  clock.advance(1000);
  assert.deepEqual(saved, [0.1]);
  pub.publish(state(0.2), false);
  clock.advance(5000);
  assert.deepEqual(saved, [0.1]);
  clock.advance(10_000);
  pub.publish(state(0.3), false);
  clock.advance(1000);
  assert.deepEqual(saved, [0.1, 0.3]);
});

test('a claim saves at once and drops older queued updates', () => {
  const { pub, clock, sent, saved } = publisher();
  pub.publish(state(0.1), true);
  pub.publish(state(0.2), true);
  pub.persistNow(state(0.9));
  clock.advance(5000);
  assert.deepEqual(sent, [0.1]);
  assert.deepEqual(saved, [0.9]);
});

test('nothing queued goes out after another device takes over', () => {
  let remote = false;
  const { pub, clock, sent, saved } = publisher({ canPublish: () => !remote });
  pub.publish(state(0.1), true);
  pub.publish(state(0.2), true);
  remote = true;
  clock.advance(5000);
  assert.deepEqual(sent, [0.1]);
  assert.deepEqual(saved, []);
});

test('a takeover saved by another device after this tab claimed wins', () => {
  assert.ok(isNewerClaimElsewhere({ activeDeviceId: 'phone:1', updatedAt: 2000 }, 'pc:1', 1000));
  assert.ok(!isNewerClaimElsewhere({ activeDeviceId: 'phone:1', updatedAt: 500 }, 'pc:1', 1000));
  assert.ok(!isNewerClaimElsewhere({ activeDeviceId: 'pc:1', updatedAt: 2000 }, 'pc:1', 1000));
  assert.ok(!isNewerClaimElsewhere(null, 'pc:1', 1000));
});

test('only claims are marked as writes that must not be skipped', () => {
  const clock = fakeClock();
  const writes = [];
  const pub = new PlaybackPublisher(
    { broadcast: () => {}, persist: (s, isClaim) => writes.push([s.volume, isClaim]), canPublish: () => true },
    { broadcastMs: 200, persistMs: 1000, idlePersistMs: 15_000 },
    clock.timers,
  );
  pub.publish(state(0.1), true);
  clock.advance(1000);
  pub.persistNow(state(0.2));
  assert.deepEqual(writes, [[0.1, false], [0.2, true]]);
});

const playing = {
  activeDeviceId: 'phone:1', songId: 's', positionSec: 10, durationSec: 200,
  isPlaying: true, volume: 1, queueIds: [], updatedAt: 1_000,
};

test('the song bar waits while the playing device is loading', () => {
  assert.equal(interpolatePosition({ ...playing, isBuffering: true }, 9_000), 10);
  assert.equal(interpolatePosition(playing, 9_000), 18);
});

test('changing the volume of another device does not move its song back', () => {
  const next = changeRemote(playing, { volume: 0.5 }, 31_000);
  assert.equal(next.positionSec, 40);
  assert.equal(interpolatePosition(next, 32_000), 41);
  assert.equal(changeRemote(playing, { positionSec: 90 }, 31_000).positionSec, 90);
});

test('an update sent before a change made here does not undo it', () => {
  const sought = changeRemote(playing, { positionSec: 90 }, 5_000);
  assert.equal(acceptRemote(sought, { ...playing, updatedAt: 4_800 }), null);
  assert.equal(acceptRemote(sought, { ...playing, updatedAt: 1_000 }, true), null);
  const reply = { ...playing, positionSec: 90, updatedAt: 5_100 };
  assert.equal(acceptRemote(sought, reply), reply);
  // Another device, or a clock that is far off, is never ignored.
  assert.ok(acceptRemote(sought, { ...playing, activeDeviceId: 'mac:1', updatedAt: 4_900 }));
  assert.ok(acceptRemote(sought, { ...playing, updatedAt: -300_000 }));
});

test('the track length is kept while a device reloads the same track', () => {
  assert.equal(acceptRemote(playing, { ...playing, durationSec: 0, updatedAt: 2_000 }).durationSec, 200);
  assert.equal(acceptRemote(playing, { ...playing, songId: 'other', durationSec: 0, updatedAt: 2_000 }).durationSec, 0);
});

test('the clock is measured from the fastest reply', () => {
  assert.equal(bestClockOffset([
    { sentAt: 0, receivedAt: 900, serverNow: 5_800 },
    { sentAt: 1_000, receivedAt: 1_100, serverNow: 6_050 },
    { sentAt: 2_000, receivedAt: 2_010, serverNow: Number.NaN },
  ]), 5_000);
  assert.equal(bestClockOffset([]), null);
});

test('messages that cross a takeover do not make both devices stop', () => {
  // The other device reported its position just before it heard this one took over.
  assert.equal(outranksClaim({ updatedAt: 10_015 }, 10_000, 'sync', false), false);
  assert.equal(outranksClaim({ updatedAt: 9_990 }, 10_000, 'sync', false), false);
  // Once this device follows another, that one's updates count at once.
  assert.equal(outranksClaim({ updatedAt: 10_015 }, 10_000, 'sync', true), true);
  // Still reporting seconds later: it really is playing.
  assert.equal(outranksClaim({ updatedAt: 12_500 }, 10_000, 'sync', false), true);
  // Both take over at once: exactly one of them gives way.
  assert.equal(outranksClaim({ updatedAt: 10_040 }, 10_000, 'claim', false), true);
  assert.equal(outranksClaim({ updatedAt: 10_000 }, 10_040, 'claim', false), false);
  // A device whose clock is well behind can still take over.
  assert.equal(outranksClaim({ updatedAt: 5_000 }, 10_000, 'claim', false), true);
});
