import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileKeyStore } from './keyStore';

// 本物の Windows の DPAPI で包んで戻せること（CI の store-agent-windows で走る。他の OS では飛ばす）
test('Windows の本物の DPAPI: 包んで置き、同じ利用者なら戻せる', { skip: process.platform !== 'win32' }, async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'store-dpapi-')), 'terminal.key');
  const ks = fileKeyStore(file);
  await ks.save('term1.dpapi-roundtrip');
  const stored = fs.readFileSync(file, 'utf8');
  assert.ok(stored.startsWith('dpapi:') && !stored.includes('term1.dpapi-roundtrip'));
  assert.equal(await ks.load(), 'term1.dpapi-roundtrip');
});
