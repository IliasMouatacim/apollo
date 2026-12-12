import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordings, matchesSong } from '../src/lib/song-search.ts';

test('matches artist and title across fields in either order', () => {
  const song = { title: 'Moon Dance', artist: 'June' };
  assert.ok(matchesSong(song, ' june   MOON '));
  assert.ok(matchesSong(song, 'dance june'));
  assert.ok(!matchesSong(song, 'June Sunshine'));
});

test('filters live, malformed, long and duplicate entries and preserves ranking', () => {
  const track = { id: '0123456789a', title: 'Track', duration: 180, channel: 'Artist' };
  const rows = [{...track, id: 'bad'}, {...track, id: '0123456789b', duration: 601},
    {...track, id: '0123456789c', live_status: 'is_live'}, track, track,
    {...track, id: '0123456789d', duration: 600}];
  const result = recordings(rows.map(row => JSON.stringify(row)).join('\n'));
  assert.deepEqual(result.map(row => row.id), [track.id, '0123456789d']);
  assert.deepEqual(recordings(''), []);
});
