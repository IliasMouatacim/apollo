import { test } from 'node:test';
import assert from 'node:assert/strict';
import { youtMp3 } from '../src/lib/yout.ts';

const url = 'https://www.youtube.com/watch?v=abcdefghijk';
const run = () => youtMp3(url, 'sample-key', 'Track', 'Artist', new AbortController().signal);

test('Yout receives just the provider credentials and canonical track, returns private MP3', async t => {
  const audio = new Uint8Array(512);
  audio.set([73, 68, 51, 3, 0, 0, 0, 0, 0, 0, 255, 251, 144, 0]);
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response(audio));
  const result = await run();
  const [endpoint, init] = mock.mock.calls[0].arguments;
  assert.equal(endpoint, 'https://dvr.yout.com/mp3');
  assert.equal(init.redirect, 'manual');
  assert.deepEqual(init.headers, { Authorization: 'sample-key' });
  assert.equal(Buffer.from(init.body.get('video_url'), 'base64').toString(), url);
  assert.equal(init.body.get('format'), 'mp3');
  assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(result.headers.get('X-Apollo-Filename'), 'Track.mp3');
  assert.deepEqual(await result.bytes(), audio);
});

test('rejects login redirects, HTML, truncated tags and oversized responses', async t => {
  const mock = t.mock.method(globalThis, 'fetch');
  for (const response of [Response.redirect('https://yout.com/'), new Response('<html>'.repeat(200)),
    new Response('ID3'), new Response(new Uint8Array(30 * 1024 * 1024 + 1))]) {
    mock.mock.mockImplementation(async () => response);
    const result = await run();
    assert.equal(result.ok, false);
    assert.ok((await result.json()).error);
  }
});
