import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { designs, savedDesign } from '../src/lib/appearance.ts';

test('account metadata only selects a known Apollo design', () => {
  for (const invalid of [null, undefined, {}, false, ['soundprint'], '__proto__', 'constructor', 'unknown']) {
    assert.equal(savedDesign(invalid), undefined);
  }
  for (const key of ['signal-cut', 'soundprint', 'solar-lyre', 'roomtone', 'tape-tail', 'sound-creature', 'miami-vibe']) {
    assert.equal(savedDesign(key), key);
  }
});

test('each design includes a header, symbol, wordmark and 512px install icon', () => {
  for (const key of Object.keys(designs)) {
    for (const part of ['mark', 'type', 'header']) {
      const file = new URL('../public/brands/' + key + '-' + part + '.svg', import.meta.url);
      assert.match(readFileSync(file, 'utf8'), /<path /);
    }
    const png = readFileSync(new URL('../public/brands/' + key + '.png', import.meta.url));
    assert.equal(png.readUInt32BE(16), 512);
    assert.equal(png.readUInt32BE(20), 512);
  }
});
