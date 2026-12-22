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

test('Apify queues an MP3 with a small source, reports progress, downloads, and cancels', async t => {
  const { apifyMp3 } = await import('../src/lib/hosted-mp3.ts');
  const token = 'apify_api_testToken12345';
  const runId = 'sampleRun123456';
  const datasetId = 'sampleDataset123';
  const audio = new Uint8Array(512);
  audio.set([255, 251, 144, 0]);
  const file = 'https://api.apify.com/v2/key-value-stores/abc/records/song.mp3?signature=example';
  let status = 'RUNNING';
  let output = file;
  const mock = t.mock.method(globalThis, 'fetch', async (endpoint, init) => {
    const target = new URL(endpoint);
    assert.equal(target.origin, 'https://api.apify.com');
    assert.equal(init.redirect, 'error');
    if (target.pathname.startsWith('/v2/acts/')) {
      assert.equal(init.headers.Authorization, 'Bearer ' + token);
      assert.equal(init.method, 'POST');
      assert.equal(target.searchParams.get('maxTotalChargeUsd'), '0.50');
      assert.deepEqual(JSON.parse(init.body), {
        videos: [{ url }], preferredFormat: 'mp3', preferredQuality: '144p', storeInKVStore: true,
        transcriptionAndSubtitle: 'NONE',
      });
      return Response.json({ data: { id: runId, status: 'READY' } }, { status: 201 });
    }
    if (target.pathname.endsWith('/abort')) {
      assert.equal(init.method, 'POST');
      return Response.json({ data: { id: runId, status: 'ABORTING' } });
    }
    if (target.pathname === '/v2/actor-runs/' + runId) return Response.json({ data: { status, defaultDatasetId: datasetId } });
    if (target.pathname === '/v2/datasets/' + datasetId + '/items') return Response.json([{ downloadedFileUrl: output }]);
    assert.equal(String(endpoint), file);
    assert.deepEqual(init.headers, {});
    return new Response(audio);
  });
  const call = (id, cancel) => apifyMp3(url, token, 'Track', new AbortController().signal, id, cancel);
  const started = await call();
  assert.equal(started.status, 202);
  assert.deepEqual(await started.json(), { runId, status: 'READY' });
  assert.deepEqual(await (await call(runId)).json(), { status: 'RUNNING' });

  status = 'SUCCEEDED';
  const result = await call(runId);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.bytes(), audio);
  assert.equal(mock.mock.callCount(), 5);
  output = 'https://example.com/song.mp3';
  assert.equal((await call(runId)).status, 502);
  assert.equal(mock.mock.callCount(), 7);

  assert.deepEqual(await (await call(runId, true)).json(), { status: 'CANCEL_REQUESTED' });
  status = 'TIMED-OUT';
  assert.equal((await call(runId)).status, 504);
});
