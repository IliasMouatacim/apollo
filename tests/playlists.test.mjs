import test from 'node:test';
import assert from 'node:assert/strict';
import { fromRow, parsePlaylists, toRow } from '../src/lib/playlists.ts';

const a = '00000000-0000-4000-8000-00000000000a';
const b = '00000000-0000-4000-8000-00000000000b';

test('playlists saved on a device survive the move to the account', () => {
  const list = [{ id: a, name: 'Late drive', color: '#fff', songIds: [b, a] }];
  assert.deepEqual(parsePlaylists(JSON.stringify(list)), list);
  assert.deepEqual(fromRow(toRow(list[0])), list[0]);
});

test('older or damaged entries are repaired or skipped, never thrown', () => {
  assert.deepEqual(parsePlaylists(null), []);
  assert.deepEqual(parsePlaylists('{broken'), []);
  assert.deepEqual(parsePlaylists('{"id":1}'), []);
  assert.deepEqual(parsePlaylists(JSON.stringify([null, { name: '  ' }, { id: 'p1', name: ' Rain ', songIds: [a, a, 'x', 3] }]), () => b),
    [{ id: b, name: 'Rain', color: '#4377ce', songIds: [a] }]);
});
