import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type AgentConfig, type HeartbeatResult, type ModuleStatus, type StoreApi } from './api';
import { StoreDaemon } from './daemon';
import type { KeyStore } from './keyStore';
import type { PrintScanRunner } from './printScan';
import { storePaths } from './paths';

const KEY = 'term1.very-secret-key';
const settingsOk = { scanBackend: 'wia', printBackend: 'windows', windowsPrinterName: 'EPSON' };

function setup(opts: { leaseState?: 'ACTIVE' | 'STANDBY' | 'OFF'; legacy?: 'none' | 'running'; enabled?: boolean } = {}) {
  let stored: string | null = null;
  const keys: KeyStore = {
    load: async () => stored, save: async k => { stored = k; }, clear: async () => { stored = null; },
  };
  const calls = { heartbeat: 0, config: 0, reports: [] as Record<string, ModuleStatus>[] };
  let revision = 1;
  let failWith: ApiError | null = null;
  const config = (): AgentConfig => ({ terminalId: '3f2a9c1e-5b7d', name: '事務所 PC', configRevision: revision,
    modules: { PRINT_SCAN: { enabled: opts.enabled ?? true, settings: settingsOk, secrets: {} },
      SCALE: { enabled: true, settings: {}, secrets: {} } } });
  const api = {
    enroll: async (code: string) => {
      if (code !== '123456') throw new ApiError(404, 'コードが違うか、期限が切れています');
      return { terminalId: '3f2a9c1e-5b7d', name: '事務所 PC', terminalKey: KEY, rekeyed: false };
    },
    heartbeat: async (_k: string, _v: string, modules: Record<string, ModuleStatus>): Promise<HeartbeatResult> => {
      calls.heartbeat++;
      calls.reports.push(modules);
      if (failWith) throw failWith;
      return { configRevision: revision, heartbeatSeconds: 15, modules: [{ module: 'PRINT_SCAN', state: opts.leaseState ?? 'ACTIVE' }] };
    },
    config: async () => { calls.config++; return config(); },
  } as unknown as StoreApi;
  const runner = { state: 'STOPPED', lastError: null, started: [] as string[], stops: 0,
    start(env: string, key: string) { this.started.push(key); this.state = 'RUNNING'; void env; },
    stop() { this.stops++; this.state = 'STOPPED'; } };
  const logs: string[] = [];
  let now = 1_000_000;
  const d = new StoreDaemon({
    api, keys, runner: runner as unknown as PrintScanRunner, paths: storePaths({ STORE_APP_DATA_DIR: '/tmp/sa' }, 'linux'),
    settings: { apiBase: 'https://api.recycle-navi.co.jp/api', production: true, uiPort: 47820 }, version: '0.2.0',
    legacy: async () => opts.legacy ?? 'none', log: { info: m => logs.push(m), warn: m => logs.push(m) },
    now: () => now, hostname: () => 'JINWASHOJI',
  });
  return { d, calls, runner, logs, keys, setRevision: (r: number) => { revision = r; },
    fail: (e: ApiError | null) => { failWith = e; }, advance: (ms: number) => { now += ms; } };
}

test('未登録: 心跳を打たず、登録の顔', async () => {
  const s = setup();
  await s.d.boot();
  assert.equal(s.calls.heartbeat, 0);
  assert.equal(s.d.view().enrolled, false);
  s.d.stop();
});

test('6 桁で登録 → 鍵を保存 → 心跳 → ACTIVE なら打印・扫描を起こす', async () => {
  const s = setup();
  await s.d.boot();
  await s.d.enroll(' 123 456 ');
  assert.equal(await s.keys.load(), KEY);
  assert.equal(s.calls.heartbeat, 1);
  assert.equal(s.calls.config, 1);
  assert.deepEqual(s.runner.started, [KEY]);
  assert.equal(s.d.view().modules.PRINT_SCAN?.state, 'RUNNING');
  assert.equal(s.d.view().modules.SCALE?.state, 'NOT_INSTALLED');
  s.d.stop();
});

test('違うコード・6 桁でない入力は断る（鍵は保存しない）', async () => {
  const s = setup();
  await assert.rejects(s.d.enroll('12345'), /6 桁/);
  await assert.rejects(s.d.enroll('999999'), /コードが違う/);
  assert.equal(await s.keys.load(), null);
  s.d.stop();
});

test('🔴 待機中・旧来の代理が動いている間は起こさない', async () => {
  for (const [o, state] of [[{ leaseState: 'STANDBY' as const }, 'STANDBY'], [{ legacy: 'running' as const }, 'BLOCKED_LEGACY']] as const) {
    const s = setup(o);
    await s.d.enroll('123456');
    assert.deepEqual(s.runner.started, []);
    assert.equal(s.d.view().modules.PRINT_SCAN?.state, state);
    s.d.stop();
  }
});

test('設定は版が変わった時だけ取り直す', async () => {
  const s = setup();
  await s.d.enroll('123456');
  await s.d.tick();
  assert.equal(s.calls.config, 1);
  s.setRevision(2);
  await s.d.tick();
  assert.equal(s.calls.config, 2);
  s.d.stop();
});

test('🔴 鍵が効かない（401）→ 鍵を捨て、止め、登録の顔へ', async () => {
  const s = setup();
  await s.d.enroll('123456');
  s.fail(new ApiError(401, 'この PC は登録されていないか、登録が取り消されています'));
  await s.d.tick();
  assert.equal(await s.keys.load(), null);
  assert.equal(s.d.view().enrolled, false);
  assert.ok(s.runner.stops > 0 && s.runner.state === 'STOPPED');
  s.d.stop();
});

test('サーバーに届かない: 45 秒まではそのまま、過ぎたら止めて OFFLINE', async () => {
  const s = setup();
  await s.d.enroll('123456');
  s.fail(new ApiError(0, 'サーバーにつながりません'));
  s.advance(30_000);
  await s.d.tick();
  assert.equal(s.runner.state, 'RUNNING');
  s.advance(20_000);
  await s.d.tick();
  assert.equal(s.runner.state, 'STOPPED');
  assert.equal(s.d.view().modules.PRINT_SCAN?.state, 'OFFLINE');
  s.d.stop();
});

test('🔴 鍵は心跳の報告にも記録にも出ない', async () => {
  const s = setup();
  await s.d.enroll('123456');
  await s.d.tick();
  assert.ok(!JSON.stringify(s.calls.reports).includes(KEY));
  assert.ok(!s.logs.join('\n').includes(KEY));
  assert.ok(!JSON.stringify(s.d.view()).includes(KEY));
  s.d.stop();
});
