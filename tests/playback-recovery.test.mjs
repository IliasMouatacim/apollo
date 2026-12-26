import test from 'node:test';
import assert from 'node:assert/strict';
import { audioMimeType, chooseAutoNext, chooseShuffled, recoveryStep, storagePathFromSignedUrl } from '../src/lib/playback-recovery.ts';

test('reads the storage path back out of a signed URL', () => {
  const url = 'https://abc.r2.cloudflarestorage.com/apollo-music/user-1/songs/My%20Song.mp3?X-Amz-Signature=xyz';
  assert.equal(storagePathFromSignedUrl(url), 'user-1/songs/My Song.mp3');
  assert.equal(storagePathFromSignedUrl('https://example.com/song.mp3'), null);
  assert.equal(storagePathFromSignedUrl('blob:https://apollo/123'), null);
  assert.equal(storagePathFromSignedUrl('not a url'), null);
  assert.equal(storagePathFromSignedUrl('https://abc.r2.cloudflarestorage.com/apollo-music/a/..%2F..%2Fb?X-Amz-Signature=xyz'), null);
});

const list = ['a', 'b', 'c'].map(id => ({ id }));
const off = { shuffle: false, repeat: 'off' };

test('the queue plays before the list', () => {
  assert.equal(chooseAutoNext([{ id: 'q' }], list, 'a', off)?.id, 'q');
});

test('the list moves on in order and stops after the last track', () => {
  assert.equal(chooseAutoNext([], list, 'a', off)?.id, 'b');
  assert.equal(chooseAutoNext([], list, 'c', off), null);
  assert.equal(chooseAutoNext([], list, 'c', { shuffle: false, repeat: 'all' })?.id, 'a');
});

test('shuffle never picks the same track, and repeat-one picks nothing', () => {
  for (const r of [0, 0.5, 0.99]) {
    assert.notEqual(chooseAutoNext([], list, 'b', { shuffle: true, repeat: 'off' }, () => r)?.id, 'b');
  }
  assert.equal(chooseAutoNext([], list, 'a', { shuffle: false, repeat: 'track' }), null);
  assert.equal(chooseAutoNext([], [{ id: 'a' }], 'a', { shuffle: true, repeat: 'all' }), null);
});

test('a failing track gets one retry, then is skipped', () => {
  assert.equal(recoveryStep(0), 'retry');
  assert.equal(recoveryStep(1), 'skip');
});

test('downloaded tracks are labelled as audio', () => {
  assert.equal(audioMimeType('https://x.r2.cloudflarestorage.com/apollo-music/u/a.m4a?X-Amz-Signature=1', 'application/octet-stream'), 'audio/mp4');
  assert.equal(audioMimeType('https://x/a.MP3?token=1', ''), 'audio/mpeg');
  assert.equal(audioMimeType('https://x/a.flac', 'audio/x-flac'), 'audio/x-flac');
  assert.equal(audioMimeType('https://x/noext?token=1', 'binary/octet-stream'), 'audio/mpeg');
});

test('shuffle plays everything once before anything repeats', () => {
  const songs = Array.from({ length: 30 }, (_, i) => ({ id: String(i) }));
  const played = new Set(['0']);
  let current = '0';
  const order = [current];
  for (let i = 1; i < 30; i++) {
    current = chooseShuffled(songs, current, played).id;
    played.add(current);
    order.push(current);
  }
  assert.equal(new Set(order).size, 30);
  const again = chooseShuffled(songs, current, played);
  assert.ok(again && again.id !== current);
  assert.deepEqual([...played], [current]);
  assert.equal(chooseShuffled([{ id: 'a' }], 'a'), null);
});
