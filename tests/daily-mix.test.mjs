import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyMix } from '../src/lib/daily-mix.ts';

test('daily selection is stable for the day, independent of play counts and sort order', () => {
  const songs = Array.from({length: 100}, (_, i) => ({id: String(i), url: 'audio' + i}));
  const ids = (tracks, day) => dailyMix(tracks, day).map(t => t.id);
  const first = ids(songs, 'Monday');
  assert.equal(new Set(first).size, 25);
  assert.deepEqual(first, ids(songs.map(t => ({...t, plays: 10})).reverse(), 'Monday'));
  assert.notDeepEqual(first, ids(songs, 'Tuesday'));
  assert.equal(songs[0].id, '0');
});

test('no playable songs or only one song are valid mixes', () => {
  assert.deepEqual(dailyMix([], 'Monday'), []);
  const track = {id: 'yes', url: 'private'};
  assert.deepEqual(dailyMix([track, {id: 'no', url: ''}], 'Monday'), [track]);
});
