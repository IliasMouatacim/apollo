import test from 'node:test';
import assert from 'node:assert/strict';
import { audioMimeType, chooseAutoNext, recoveryStep, storagePathFromSignedUrl } from '../src/lib/playback-recovery.ts';

test('reads the storage path back out of a signed URL', () => {
  const url = 'https://abc.supabase.co/storage/v1/object/sign/media/user-1/songs/My%20Song.mp3?token=xyz';
  assert.equal(storagePathFromSignedUrl(url), 'user-1/songs/My Song.mp3');
  assert.equal(storagePathFromSignedUrl('https://example.com/song.mp3'), null);
  assert.equal(storagePathFromSignedUrl('blob:https://apollo/123'), null);
  assert.equal(storagePathFromSignedUrl('not a url'), null);
  assert.equal(storagePathFromSignedUrl('https://abc.supabase.co/storage/v1/object/sign/media/a/..%2F..%2Fb'), null);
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
  assert.equal(audioMimeType('https://x.supabase.co/storage/v1/object/sign/media/u/a.m4a?token=1', 'application/octet-stream'), 'audio/mp4');
  assert.equal(audioMimeType('https://x/a.MP3?token=1', ''), 'audio/mpeg');
  assert.equal(audioMimeType('https://x/a.flac', 'audio/x-flac'), 'audio/x-flac');
  assert.equal(audioMimeType('https://x/noext?token=1', 'binary/octet-stream'), 'audio/mpeg');
});
