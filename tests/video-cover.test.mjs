import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { sharpCover } from '../src/lib/video-cover.ts';
import { videoCover } from '../src/lib/video-cover-image.ts';
import { recordingCover } from '../src/lib/background-save.ts';

const id = 'abcdefghi_-';
const picture = async (width, height, bars = 0) => {
  const inside = await sharp({ create: { width, height: height - bars * 2, channels: 3, background: '#e04060' } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: '#000' } })
    .composite([{ input: inside, top: bars, left: 0 }]).jpeg().toBuffer();
};
/** Answers like YouTube: a small grey picture with status 404 for a size it doesn't have. */
const youtube = (sizes, asked = []) => async url => {
  const size = /\/vi\/abcdefghi_-\/(\w+)\.jpg$/.exec(url)[1];
  asked.push(size);
  const found = sizes[size];
  if (typeof found === 'number') return new Response('busy', { status: found });
  return found ? new Response(found) : new Response(await picture(120, 90), { status: 404 });
};

test('songs saved from YouTube use the sharp cover and others keep theirs', () => {
  assert.equal(sharpCover(recordingCover(id)), '/api/cover/' + id);
  for (const url of ['https://example.com/a.jpg', 'https://i.ytimg.com/vi/short/mqdefault.jpg', 'blob:x']) {
    assert.equal(sharpCover(url), url);
  }
});

test('the HD picture is used first and cut to a square', async () => {
  const asked = [];
  const cover = await videoCover(id, youtube({ maxresdefault: await picture(1280, 720) }, asked));
  const { width, height } = await sharp(cover.image).metadata();
  assert.deepEqual([width, height, cover.size, cover.best, asked], [720, 720, 'maxresdefault', true, ['maxresdefault']]);
});

test('without an HD picture the next one is used, without its black bars', async () => {
  const cover = await videoCover(id, youtube({ sddefault: await picture(640, 480, 60) }));
  assert.deepEqual([cover.size, cover.side, cover.best], ['sddefault', 360, true]);
  const top = await sharp(cover.image).extract({ left: 100, top: 4, width: 20, height: 4 }).stats();
  assert.ok(top.channels[0].mean > 180, 'no black bar at the top');
});

test('a failed request is not remembered as the best picture', async t => {
  t.mock.method(console, 'error', () => {});
  const cover = await videoCover(id, youtube({ maxresdefault: 503, mqdefault: await picture(320, 180) }));
  assert.deepEqual([cover.size, cover.best], ['mqdefault', false]);
  assert.equal(await videoCover(id, async () => { throw new Error('offline'); }), null);
});
