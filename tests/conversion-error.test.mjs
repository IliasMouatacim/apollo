import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversionError } from '../src/lib/conversion-error.ts';

test('distinguishes server verification from unavailable audio and size limits', () => {
  assert.equal(conversionError("Sign in to confirm you’re not a bot").reason, 'verification');
  assert.equal(conversionError('HTTP Error 403: Forbidden').reason, 'denied');
  assert.equal(conversionError('Requested format is not available').reason, 'format');
  assert.equal(conversionError('File is larger than max-filesize').reason, 'size');
  assert.equal(conversionError('HTTP Error 403: Forbidden https://private.invalid').message.includes('private.invalid'), false);
});
