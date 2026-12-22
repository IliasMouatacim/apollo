import test from 'node:test';
import assert from 'node:assert/strict';
import { shortTitle } from '../src/lib/song-title.ts';

test('video-style names lose the artist and the upload label', () => {
  assert.equal(shortTitle('Juice WRLD - K Like A Russian (Official Audio)', 'Juice WRLD'), 'K Like A Russian');
  assert.equal(shortTitle('Copper Sun [Official Music Video]', 'Ines Valera'), 'Copper Sun');
  assert.equal(shortTitle('Copper Sun (Lyric Video)', 'Ines Valera'), 'Copper Sun');
});

test('anything that is part of the song stays', () => {
  for (const title of ['Slow Weather (Extended Version)', 'Low Tide (feat. Oda Lune)', 'Halcyon - Live', 'Video Games', '(Official Audio)']) {
    assert.equal(shortTitle(title, 'Someone'), title);
  }
  assert.equal(shortTitle('Oda Lune - Low Tide', 'Kite District'), 'Oda Lune - Low Tide');
});
