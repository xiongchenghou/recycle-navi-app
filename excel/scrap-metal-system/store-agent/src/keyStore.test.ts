import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileKeyStore } from './keyStore';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'store-key-')), 'sub', 'terminal.key');

test('開発機: 本人だけ読める 0600 で置き、戻せる・消せる', async () => {
  const file = tmp();
  const ks = fileKeyStore(file, 'linux');
  assert.equal(await ks.load(), null);
  await ks.save('term1.abc');
  assert.equal(await ks.load(), 'term1.abc');
  // Unix の権限の印は Windows には無い（Windows の正式は DPAPI・下の試験と keyStore.windows.test.ts）
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await ks.clear();
  assert.equal(await ks.load(), null);
});

test('Windows: DPAPI で包んだ物だけ置く・平文は引数に載せず環境変数で渡す・戻せなければ未登録', async () => {
  const file = tmp();
  const calls: { script: string; env: Record<string, string> }[] = [];
  const fakePs = async (script: string, env: Record<string, string> = {}) => {
    calls.push({ script, env });
    if (env.STORE_APP_PLAIN) return Buffer.from(`wrapped:${env.STORE_APP_PLAIN}`).toString('base64');
    const plain = Buffer.from(env.STORE_APP_CIPHER ?? '', 'base64').toString();
    if (!plain.startsWith('wrapped:')) throw new Error('bad');
    return plain.slice('wrapped:'.length);
  };
  const ks = fileKeyStore(file, 'win32', fakePs);
  await ks.save('term1.secret');
  const stored = fs.readFileSync(file, 'utf8');
  assert.ok(stored.startsWith('dpapi:') && !stored.includes('term1.secret'));
  assert.ok(!calls[0]!.script.includes('term1.secret'));
  assert.equal(await ks.load(), 'term1.secret');
  fs.writeFileSync(file, 'plain:term1.copied');
  assert.equal(await ks.load(), null, 'Windows で平文の写しは使わない');
  fs.writeFileSync(file, 'dpapi:Ym9ndXM=');
  assert.equal(await ks.load(), null, '別の利用者・別の PC の写し');
});
