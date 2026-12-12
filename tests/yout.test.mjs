import { test } from 'node:test';
import assert from 'node:assert/strict';
import { youtMp3 } from '../src/lib/hosted-mp3.ts';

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

test('Apify converts one video with a spending cap and reads only its own storage', async t => {
  const { apifyMp3 } = await import('../src/lib/hosted-mp3.ts');
  const token = 'apify_api_testToken12345';
  const audio = new Uint8Array(512);
  audio.set([255, 251, 144, 0]);
  const file = 'https://api.apify.com/v2/key-value-stores/abc/records/song.mp3';
  const mock = t.mock.method(globalThis, 'fetch', async (endpoint, init) => {
    assert.equal(init.redirect, 'error');
    if (init.method === 'POST') {
      assert.equal(init.headers.Authorization, 'Bearer ' + token);
      assert.equal(new URL(endpoint).searchParams.get('maxTotalChargeUsd'), '0.50');
      assert.deepEqual(JSON.parse(init.body), { videos: [{ url }], preferredFormat: 'mp3', storeInKVStore: true });
      return Response.json([{ downloadedFileUrl: file + '?signature=example' }]);
    }
    assert.equal(String(endpoint), file + '?signature=example');
    assert.deepEqual(init.headers, {});
    return new Response(audio);
  });
  const result = await apifyMp3(url, token, 'Track', new AbortController().signal);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.bytes(), audio);
  assert.equal(mock.mock.callCount(), 2);

  mock.mock.mockImplementation(async () => Response.json([{ downloadedFileUrl: 'https://example.com/song.mp3' }]));
  const blocked = await apifyMp3(url, token, 'Track', new AbortController().signal);
  assert.equal(blocked.status, 502);
  assert.equal(mock.mock.callCount(), 3);
});
