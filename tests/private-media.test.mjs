import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveMedia } from '../src/lib/private-media.ts';

test('signs 100 tracks with private covers in one request, preserving order', async () => {
  const songs = Array.from({length: 100}, (_, id) => ({id, url: id + '.mp3', cover_url: id + '.jpg'}));
  const requests = [];
  const visible = await resolveMedia(songs, async paths => {
    requests.push(paths.length);
    return paths.reverse().map(path => ({path, signedUrl: 'signed/' + path}));
  });
  assert.deepEqual(requests, [200]);
  assert.deepEqual(visible[12], {id: 12, url: 'signed/12.mp3', cover_url: 'signed/12.jpg'});
  assert.equal(songs[12].url, '12.mp3');
});

test('deduplicates cover paths, skips public media, and handles unavailable files', async () => {
  const songs = Array.from({length: 252}, (_, id) => ({url: id + '.mp3', cover_url: 'cover.jpg'}));
  songs.push({url: 'https://example.com/song', cover_url: null});
  const requests = [];
  const visible = await resolveMedia(songs, async paths => {
    requests.push(paths.length);
    return paths.map(path => ({path, signedUrl: path === '0.mp3' ? null : 'signed/' + path}));
  });
  assert.deepEqual(requests, [250, 3]);
  assert.equal(visible[0].url, '');
  assert.equal(visible[251].cover_url, 'signed/cover.jpg');
  assert.equal(visible[252].url, 'https://example.com/song');
});

test('propagates signing errors so the library offers a retry', async () => {
  await assert.rejects(resolveMedia([{url: 'a', cover_url: null}], async () => {
    throw new Error('unavailable');
  }), /unavailable/);
});
