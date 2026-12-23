import test from 'node:test';
import assert from 'node:assert/strict';
import { readTags } from '../src/lib/id3.ts';
import { remoteFile } from '../src/lib/remote-file.ts';

const cover = Buffer.alloc(700_000, 7);
cover.set([255, 216, 255, 224]);
const be = n => [n >>> 24, n >>> 16, n >>> 8, n].map(b => b & 255);
const data = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg'), Buffer.from([0, 3, 0]), cover]);
const body = Buffer.concat([Buffer.from('APIC'), Buffer.from(be(data.length)), Buffer.from([0, 0]), data, Buffer.alloc(20)]);
const size = [21, 14, 7, 0].map(shift => (body.length >>> shift) & 127);
const song = Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0, ...size]), body, Buffer.alloc(5_000_000, 1)]);

const server = (ranges, sent) => async (_url, { headers }) => {
  const [from, to] = /bytes=(\d+)-(\d+)/.exec(headers.Range).slice(1).map(Number);
  if (from >= song.length) return new Response(null, { status: 416 });
  const part = ranges ? song.subarray(from, to + 1) : song;
  sent.bytes += part.length;
  return new Response(part, { status: ranges ? 206 : 200 });
};

test('a cover is read from a stored song without downloading the music', async () => {
  const sent = { bytes: 0 };
  const tags = await readTags(remoteFile('https://media.test/a.mp3', undefined, server(true, sent)));
  assert.equal(tags.cover.size, cover.length);
  assert.ok(sent.bytes < 710_000, sent.bytes + ' bytes');
});

test('a server without partial downloads still works', async () => {
  const tags = await readTags(remoteFile('https://media.test/a.mp3', undefined, server(false, { bytes: 0 })));
  assert.equal(tags.cover.size, cover.length);
});

test('a refused file is an error, not a song without a cover', async () => {
  await assert.rejects(readTags(remoteFile('https://media.test/a.mp3', undefined, async () => new Response('', { status: 403 }))));
});
