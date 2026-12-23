import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractAudioMetadata, readTags } from '../src/lib/id3.ts';

const enc = new TextEncoder();
const cat = (...parts) => new Uint8Array(Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));
const be = n => [n >>> 24, n >>> 16, n >>> 8, n].map(b => b & 255);
const le = n => be(n).reverse();
const safe = n => [n >>> 21, n >>> 14, n >>> 7, n].map(b => b & 127);
const jpeg = size => { const b = new Uint8Array(size).fill(7); b.set([255, 216, 255, 224]); return b; };
const frame = (id, data, size = be) => cat(id, size(data.length), [0, 0], data);
const id3 = (version, ...frames) => { const body = cat(...frames, new Uint8Array(20)); return cat('ID3', [version, 0, 0], safe(body.length), body); };
const text = value => cat([3], enc.encode(value));
const blob = data => new Blob([data]);

test('reads an MP3 whose cover is larger than half a megabyte', async () => {
  const cover = jpeg(900_000);
  const file = id3(3, frame('APIC', cat([0], 'image/jpeg', [0, 3, 0], cover)), frame('TIT2', text('Café Nights')), frame('TPE1', text('Oda')), frame('TYER', text('2019')));
  const tags = await readTags(blob(cat(file, new Uint8Array(500))));
  assert.equal(tags.cover.size, 900_000);
  assert.equal(tags.cover.type, 'image/jpeg');
  assert.deepEqual([tags.title, tags.artist, tags.year], ['Café Nights', 'Oda', 2019]);
});

test('reads version 4 tags, with standard and iTunes sizes, and UTF-16 text', async () => {
  const utf16 = cat([1, 255, 254], Buffer.from('Señal', 'utf16le'), [0, 0]);
  for (const size of [safe, be]) {
    const tags = await readTags(blob(id3(4, frame('APIC', cat([0], 'image/png', [0, 3, 0], jpeg(300)), size), frame('TIT2', utf16, size), frame('TDRC', text('2021-04-02'), size))));
    assert.deepEqual([tags.title, tags.year, tags.cover.size, tags.cover.type], ['Señal', 2021, 300, 'image/jpeg']);
  }
});

test('reads version 2 tags', async () => {
  const short = (id, data) => cat(id, be(data.length).slice(1), data);
  const tags = await readTags(blob(id3(2, short('TT2', cat([0], 'Old')), short('PIC', cat([0], 'JPG', [3, 0], jpeg(50))))));
  assert.deepEqual([tags.title, tags.cover.size], ['Old', 50]);
});

test('reads FLAC comments and pictures', async () => {
  const comments = ['TITLE=Glass', 'artist=Paper Tides', 'ALBUM=One=Two', 'DATE=2020-01-01'].map(c => enc.encode(c));
  const vorbis = cat(le(3), 'abc', le(comments.length), ...comments.flatMap(c => [le(c.length), c]));
  const image = jpeg(700);
  const pic = cat(be(3), be(10), 'image/jpeg', be(0), be(1), be(1), be(24), be(0), be(image.length), image);
  const block = (kind, data) => cat([kind], be(data.length).slice(1), data);
  const tags = await readTags(blob(cat('fLaC', block(0, new Uint8Array(34)), block(4, vorbis), block(0x86, pic), new Uint8Array(90))));
  assert.deepEqual([tags.title, tags.artist, tags.album, tags.year, tags.cover.size], ['Glass', 'Paper Tides', 'One=Two', 2020, 700]);
});

test('reads M4A tags stored after the audio', async () => {
  const atom = (name, ...body) => { const data = cat(...body); return cat(be(data.length + 8), name, data); };
  const item = (name, value) => atom(name, atom('data', be(1), be(0), value));
  const moov = atom('moov', atom('mvhd', new Uint8Array(20)), atom('udta', atom('meta', be(0), atom('hdlr', new Uint8Array(25)),
    atom('ilst', item('\xa9nam', enc.encode('Low Tide')), item('\xa9ART', enc.encode('Oda')), item('\xa9day', enc.encode('2018')), item('covr', jpeg(400))))));
  const tags = await readTags(blob(cat(atom('ftyp', 'M4A ', be(0)), atom('mdat', new Uint8Array(5000)), moov)));
  assert.deepEqual([tags.title, tags.artist, tags.year, tags.cover.size], ['Low Tide', 'Oda', 2018, 400]);
});

test('falls back to the file name for untagged and damaged files', async t => {
  t.mock.method(console, 'warn', () => {});
  const name = async (file, data) => (await extractAudioMetadata(new File([data], file))).title;
  assert.equal(await name('07 - Copper Sun.mp3', new Uint8Array(100)), 'Copper Sun');
  assert.equal(await name('03 Low Tide.mp3', new Uint8Array(3)), 'Low Tide');
  assert.equal(await name('99 Red Balloons.mp3', new Uint8Array(3)), '99 Red Balloons');
  assert.equal(await name('1999.mp3', new Uint8Array(3)), '1999');
  assert.equal(await name('Song.flac', cat('fLaC', [4], [0, 0, 9], new Uint8Array(3).fill(255))), 'Song');
  assert.equal(await name('Empty.mp3', new Uint8Array(0)), 'Empty');
});
