import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentConfig, HeartbeatResult } from './api';
import { decidePrintScan, heartbeatStale } from './decide';

const cfg = (enabled: boolean): AgentConfig => ({ terminalId: 't', name: 'PC', configRevision: 1,
  modules: { PRINT_SCAN: { enabled, settings: {}, secrets: {} } } });
const hb = (state: 'ACTIVE' | 'STANDBY' | 'OFF', heldBy?: string): HeartbeatResult => ({ configRevision: 1, heartbeatSeconds: 15,
  modules: [{ module: 'PRINT_SCAN', state, ...(heldBy ? { heldBy } : {}) }] });
const ok = { ok: true as const, content: 'x' };

test('サーバーが ACTIVE と言い・旧来の代理が居らず・設定が揃った時だけ動かす', () => {
  assert.deepEqual(decidePrintScan({ config: cfg(true), heartbeat: hb('ACTIVE'), legacy: 'none', env: ok }), { run: true });
});

test('切ってある・心跳がまだ・OFF は動かさない', () => {
  assert.equal(decidePrintScan({ config: cfg(false), heartbeat: hb('ACTIVE'), legacy: 'none', env: ok }).run, false);
  assert.equal(decidePrintScan({ config: cfg(true), heartbeat: null, legacy: 'none', env: ok }).run, false);
  assert.equal(decidePrintScan({ config: null, heartbeat: hb('ACTIVE'), legacy: 'none', env: ok }).run, false);
});

test('🔴 待機中（別の PC が持っている）は動かさず、誰が持っているかを言う', () => {
  const d = decidePrintScan({ config: cfg(true), heartbeat: hb('STANDBY', '事務所 PC'), legacy: 'none', env: ok });
  assert.deepEqual(d, { run: false, state: 'STANDBY', message: '事務所 PC で動作中' });
});

test('🔴 旧来の代理が動いている・確かめられない間は始めない（紙が 2 回出る）', () => {
  for (const legacy of ['running', 'unknown'] as const) {
    const d = decidePrintScan({ config: cfg(true), heartbeat: hb('ACTIVE'), legacy, env: ok });
    assert.equal(d.run, false);
    assert.equal(!d.run && d.state, 'BLOCKED_LEGACY');
  }
});

test('設定が足りなければ何が足りないかを言う', () => {
  const d = decidePrintScan({ config: cfg(true), heartbeat: hb('ACTIVE'), legacy: 'none', env: { ok: false, missing: ['scanBackend'] } });
  assert.deepEqual(d, { run: false, state: 'CONFIG_MISSING', message: '設定が足りません: scanBackend' });
});

test('心跳が 45 秒途絶えたら古い', () => {
  assert.equal(heartbeatStale(null, 0), true);
  assert.equal(heartbeatStale(1_000, 40_000), false);
  assert.equal(heartbeatStale(1_000, 47_000), true);
});
