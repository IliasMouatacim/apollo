import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readApifyToken, sealApifyToken } from '../src/lib/apify-credential.ts';

test('saved Apify tokens are authenticated and bound to the account', () => {
  const prior = process.env.APOLLO_APIFY_ENCRYPTION_KEY;
  process.env.APOLLO_APIFY_ENCRYPTION_KEY = '9c'.repeat(32);
  try {
    const token = 'apify_api_sampleToken123';
    const sealed = sealApifyToken(token, 'account-one');
    assert.ok(!sealed.includes(token));
    assert.notEqual(sealed, sealApifyToken(token, 'account-one'));
    assert.equal(readApifyToken(sealed, 'account-one'), token);
    assert.equal(readApifyToken(sealed, 'account-two'), null);
    const tampered = Buffer.from(sealed, 'base64url');
    tampered[13] ^= 1;
    assert.equal(readApifyToken(tampered.toString('base64url'), 'account-one'), null);
    assert.equal(readApifyToken(null, 'account-one'), null);
  } finally {
    if (prior === undefined) delete process.env.APOLLO_APIFY_ENCRYPTION_KEY;
    else process.env.APOLLO_APIFY_ENCRYPTION_KEY = prior;
  }
});
