import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forwardImport } from '../src/lib/import-service.ts';

test('relay streams audio with auth, preserves filename and drops unrelated headers', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (target, options) => {
    assert.equal(String(target), 'https://converter.example/api/youtube');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.redirect, 'error');
    assert.equal(JSON.parse(options.body).url, 'https://www.youtube.com/watch?v=abcdefghijk');
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg', 'X-Apollo-Filename': 'song.mp3', 'Set-Cookie': 'untrusted=1' } });
  };
  try {
    const response = await forwardImport('https://converter.example', new Request('https://apollo.example/api/youtube'), 'test-token', 'https://www.youtube.com/watch?v=abcdefghijk');
    assert.equal(await response.text(), 'audio');
    assert.equal(response.headers.get('X-Apollo-Filename'), 'song.mp3');
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  } finally { globalThis.fetch = original; }
});
test('relay rejects insecure destinations and same-origin loops before sending a token', async () => {
  for (const service of ['http://converter.example', 'https://user:pass@converter.example', 'https://apollo.example']) {
    await assert.rejects(forwardImport(service, new Request('https://apollo.example/api/youtube'), 'token', 'video'));
  }
});
