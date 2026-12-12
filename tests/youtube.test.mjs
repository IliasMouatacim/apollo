import assert from 'node:assert/strict';
import { test } from 'node:test';
import { youtubeVideoUrl } from '../src/lib/youtube.ts';

test('canonicalizes mobile, music, short and shared video links without playlist parameters', () => {
  for (const url of ['https://youtu.be/abcdefghijk?si=x', 'https://music.youtube.com/watch?v=abcdefghijk&list=x', 'https://m.youtube.com/shorts/abcdefghijk', 'https://www.youtube.com/embed/abcdefghijk']) {
    assert.equal(youtubeVideoUrl(url), 'https://www.youtube.com/watch?v=abcdefghijk');
  }
});
test('rejects non-YouTube destinations, credentials, malformed IDs and playlists', () => {
  for (const url of ['https://youtube.com.evil.test/watch?v=abcdefghijk', 'http://youtu.be/abcdefghijk', 'https://user:pass@youtu.be/abcdefghijk', 'https://youtube.com/playlist?list=x', 'file:///etc/passwd', 'https://youtu.be/abcdefghijk/extra', 'https://youtu.be:1234/abcdefghijk', null]) {
    assert.throws(() => youtubeVideoUrl(url));
  }
});
