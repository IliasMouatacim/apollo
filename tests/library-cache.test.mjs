import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MediaLinks, forgetLibrary, readAllRows, readLibrary, saveLibrary } from '../src/lib/library-cache.ts';

function store() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
const DAY = 86_400_000;

test('reuses links until they are close to expiring, across visits', async () => {
  const shelf = store();
  let now = 1_000;
  const asked = [];
  const sign = async paths => { asked.push(paths); return paths.map(path => ({ path, signedUrl: path + '?' + now })); };
  const first = new MediaLinks('u', shelf, () => now);
  assert.equal((await first.sign(['a', 'b'], sign))[0].signedUrl, 'a?1000');
  first.save(['a', 'b']);
  now += DAY;
  const second = new MediaLinks('u', shelf, () => now);
  assert.equal((await second.sign(['a', 'b', 'c'], sign))[1].signedUrl, 'b?1000');
  assert.deepEqual(asked, [['a', 'b'], ['c']]);
  now += 5 * DAY;
  await second.sign(['a'], sign);
  assert.deepEqual(asked[2], ['a']);
  second.save(['a']);
  assert.deepEqual(Object.keys(JSON.parse(shelf.data.get('apollo_links_u'))), ['a']);
});

test('a link that could not be made is reported as missing', async () => {
  const links = new MediaLinks('u', store());
  assert.deepEqual(await links.sign(['gone'], async () => [{ path: null, signedUrl: null }]), [{ path: 'gone', signedUrl: null }]);
});

test('keeps each account’s library apart, ignores damage and forgets on sign out', () => {
  const shelf = store();
  const song = { id: '1', title: 'T', artist: 'A', url: 'u/1.mp3', user_id: 'u' };
  saveLibrary('u', [song], shelf);
  assert.deepEqual(readLibrary('u', shelf), [song]);
  assert.deepEqual(readLibrary('other', shelf), []);
  shelf.setItem('apollo_library_other', JSON.stringify([song, null, {}]));
  assert.deepEqual(readLibrary('other', shelf), []);
  shelf.setItem('apollo_library_u', '{broken');
  assert.deepEqual(readLibrary('u', shelf), []);
  forgetLibrary('u', shelf);
  assert.equal(shelf.data.has('apollo_library_u'), false);
});

test('blocked storage is not an error', () => {
  const blocked = { getItem() { throw new Error(); }, setItem() { throw new Error(); }, removeItem() { throw new Error(); } };
  assert.deepEqual(readLibrary('u', blocked), []);
  saveLibrary('u', [], blocked);
  forgetLibrary('u', blocked);
  new MediaLinks('u', blocked).save([]);
});

test('reads libraries larger than one page', async () => {
  const all = Array.from({ length: 2500 }, (_, i) => i);
  const pages = [];
  assert.deepEqual(await readAllRows(async (from, to) => { pages.push(from); return all.slice(from, to + 1); }), all);
  assert.deepEqual(pages, [0, 1000, 2000]);
});
