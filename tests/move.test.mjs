import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { md5 } from '../src/lib/md5.ts';
import { plainName, songByName } from '../src/lib/match-files.ts';
import { readListing } from '../src/lib/server/storage.ts';

test('md5 agrees with the system for every padding length', () => {
  for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 100_003]) {
    const data = randomBytes(length);
    assert.equal(md5(new Uint8Array(data)), createHash('md5').update(data).digest('hex'), String(length));
  }
  const inside = randomBytes(300);
  assert.equal(md5(inside.subarray(7, 207)), createHash('md5').update(inside.subarray(7, 207)).digest('hex'));
});

test('names match whatever the punctuation, numbers and accents', () => {
  const song = (id, title, artist, path) => ({ id, title, artist, path, size: 1, md5: '', needsFile: true, cover: null });
  const songs = [song('a', "Can't Die", 'Juice WRLD', 'music/1791153724632-103-Can_t_Die.mp3'), song('b', 'GO (feat. Juice WRLD)', 'The Kid LAROI', 'music/1-1-GO.mp3'),
    song('c', 'Forever', 'JuiceTheKidd', 'music/1-1-x.mp3'), song('d', 'Forever', 'Drake', 'music/1-1-y.mp3')];
  assert.equal(plainName('07 - Café del Mar.mp3'), 'cafedelmar');
  assert.equal(songByName(songs, 'Can’t Die.mp3').id, 'a');
  assert.equal(songByName(songs, 'Juice WRLD - Cant Die.mp3').id, 'a');
  assert.equal(songByName(songs, 'track.mp3', { title: 'Go (feat. Juice Wrld)', artist: 'The Kid LAROI' }).id, 'b');
  assert.equal(songByName(songs, 'Forever.mp3'), null);
  assert.equal(songByName(songs, 'Forever.mp3', { title: 'Forever', artist: 'Drake' }).id, 'd');
  assert.equal(songByName(songs, 'Something Else.mp3'), null);
});

test('reads the storage listing', () => {
  assert.deepEqual(readListing('<R><Contents><Key>a/b &amp; c&#39;s &lt;3.mp3</Key></Contents><Contents><Key>d</Key></Contents><NextContinuationToken>t+1=</NextContinuationToken></R>'),
    { paths: ["a/b & c's <3.mp3", 'd'], next: 't+1=' });
});
