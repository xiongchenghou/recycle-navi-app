import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { PC_SHARED, pcDir, copyDir } from '../scripts/sync-pc-shared.mjs';

test('the field copies of the PC plate files match the PC originals byte for byte', () => {
  for (const f of PC_SHARED) assert.equal(readFileSync(copyDir + f, 'utf8'), readFileSync(pcDir + f, 'utf8'), `${f} drifted: run node scripts/sync-pc-shared.mjs`);
});

test('no field source reaches outside field-frontend (the cloud build uploads only this folder)', () => {
  const src = new URL('./', import.meta.url);
  for (const f of readdirSync(src, { recursive: true })) {
    if (!/\.(mjs|jsx?|ts)$/.test(f) || /\.test\./.test(f) || f.startsWith('pcShared')) continue;
    assert.doesNotMatch(readFileSync(new URL(f, src), 'utf8'), /from\s+['"](\.\.\/){2,}frontend\//, f);
  }
  assert.ok(existsSync(copyDir + 'plateValidation.ts'));
});
