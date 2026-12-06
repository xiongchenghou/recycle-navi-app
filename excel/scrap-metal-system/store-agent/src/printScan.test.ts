import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import type { ChildProcess } from 'node:child_process';
import { buildScannerEnv, PrintScanRunner, SETTING_TO_ENV } from './printScan';

const ctx = { apiBase: 'https://api.recycle-navi.co.jp/api', production: true, hostname: 'JINWASHOJI',
  terminalId: '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90', logDir: 'C:\\logs', tempDir: 'C:\\tmp' };

test('設定名は後端 StoreAgentModule の PRINT_SCAN と同じ 10 個', () => {
  assert.deepEqual(Object.keys(SETTING_TO_ENV).sort(), ['printBackend', 'printerIppUrl', 'scanBackend', 'scannerUrl',
    'slipPrintMediaSource', 'slipPrinterIppUrl', 'slipPrinterName', 'wiaDeviceId', 'wiaDeviceName', 'windowsPrinterName']);
});

test('.env を組む: 正式・この PC の名前・ASCII の識別名・鍵は空の行だけ', () => {
  const r = buildScannerEnv({ scanBackend: 'wia', printBackend: 'windows', windowsPrinterName: 'EPSON PX-M791FT Series' }, ctx);
  assert.ok(r.ok);
  const lines = r.ok ? r.content.split('\n') : [];
  assert.ok(lines.includes('AGENT_ENVIRONMENT=production'));
  assert.ok(lines.includes('OFFICE_WINDOWS_HOSTNAME=JINWASHOJI'));
  assert.ok(lines.includes('AGENT_ID=STORE-3F2A9C1E5B7D'));
  assert.ok(lines.includes('STORE_AGENT_KEY='));
  assert.ok(lines.includes('WINDOWS_PRINTER_NAME=EPSON PX-M791FT Series'));
  assert.ok(!lines.some(l => l.startsWith('ALLOW_INSECURE_API')));
});

test('足りない設定を言う（escl なら URL・ipp なら印刷機の URL）・改行は入れさせない', () => {
  assert.deepEqual(buildScannerEnv({}, ctx), { ok: false, missing: ['scanBackend', 'printerIppUrl'] });
  assert.deepEqual(buildScannerEnv({ scanBackend: 'escl', printBackend: 'none' }, ctx), { ok: false, missing: ['scannerUrl'] });
  const r = buildScannerEnv({ scanBackend: 'wia', printBackend: 'none', wiaDeviceName: 'A\nSCANNER_AGENT_KEY=x' }, ctx);
  assert.ok(r.ok && !r.content.includes('SCANNER_AGENT_KEY=x'));
});

class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  killed = false;
  kill() { this.killed = true; this.exitCode = 0; setImmediate(() => this.emit('exit', null, 'SIGTERM')); return true; }
}

function runner() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-agent-'));
  const spawned: { child: FakeChild; env: NodeJS.ProcessEnv }[] = [];
  const r = new PrintScanRunner('/opt/scanner-agent', path.join(dir, 'scanner.env'), '/usr/bin/node', (_c, _a, o) => {
    const child = new FakeChild();
    spawned.push({ child, env: o.env });
    setImmediate(() => child.emit('spawn'));
    return child as unknown as ChildProcess;
  });
  return { r, spawned, envFile: path.join(dir, 'scanner.env') };
}

test('起こす: 鍵は子の環境変数だけ・.env には書かない・同じ設定なら起こし直さない', async () => {
  const { r, spawned, envFile } = runner();
  r.start('SCAN_BACKEND=wia\nSTORE_AGENT_KEY=\n', 'term1.secret');
  r.start('SCAN_BACKEND=wia\nSTORE_AGENT_KEY=\n', 'term1.secret');
  await new Promise(res => setImmediate(res));
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0]!.env.STORE_AGENT_KEY, 'term1.secret');
  assert.equal(spawned[0]!.env.SCANNER_AGENT_ENV, envFile);
  assert.ok(!fs.readFileSync(envFile, 'utf8').includes('term1.secret'));
  assert.equal(r.state, 'RUNNING');
  r.stop();
});

test('止める: 子を終わらせ、起こし直さない', async () => {
  const { r, spawned } = runner();
  r.start('A=1\n', 'k');
  await new Promise(res => setImmediate(res));
  r.stop();
  await new Promise(res => setImmediate(res));
  assert.equal(spawned[0]!.child.killed, true);
  assert.equal(r.state, 'STOPPED');
  assert.equal(spawned.length, 1);
});

test('落ちたら 5 秒置いて起こし直す（倍々）', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { r, spawned } = runner();
    r.start('A=1\n', 'k');
    await new Promise(res => setImmediate(res));
    spawned[0]!.child.exitCode = 1;
    spawned[0]!.child.emit('exit', 1, null);
    assert.equal(r.state, 'RESTARTING');
    assert.match(r.lastError ?? '', /終了コード 1/);
    mock.timers.tick(4_999);
    assert.equal(spawned.length, 1);
    mock.timers.tick(1);
    assert.equal(spawned.length, 2);
    r.stop();
  } finally {
    mock.timers.reset();
  }
});

test('🔴 設定が同じでも端末の鍵が替わったら（換機・鍵の作り直し）子を新しい鍵で起こし直す（A 任意①）', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { r, spawned } = runner();
    r.start('A=1\n', 'old.key');
    await new Promise(res => setImmediate(res));
    r.start('A=1\n', 'new.key');
    assert.equal(spawned[0]!.child.killed, true);
    await new Promise(res => setImmediate(res));   // exit が届く
    mock.timers.tick(5_000);
    assert.equal(spawned.length, 2);
    assert.equal(spawned[1]!.env.STORE_AGENT_KEY, 'new.key');
    r.stop();
  } finally {
    mock.timers.reset();
  }
});
