import { describe, expect, it } from 'vitest';
import { createDeadline } from '../jobs/deadline';
import type { Logger } from '../log';
import type { PowerShellResult } from '../util/powershell';
import { lastJsonLine } from '../util/powershell';
import { createWiaBackend, listWiaDevices } from './wia';

const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

/** width/height = 取り込んだ画像の実寸、extent* = ドライバへ設定して読み戻した領域。 */
const OK_JSON =
  '{"ok":true,"device":"EPSON PX-M791FT","deviceId":"{6BDD1FC6}\\\\0000","width":1181,"height":827,"extentWidth":1181,"extentHeight":827,"bytes":312044,"format":"JPEG"}';

function harness(result: Partial<PowerShellResult>, fileBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9])) {
  const calls: Array<{ args: string[]; timeoutMs: number }> = [];
  const backend = createWiaBackend({
    options: {
      scriptPath: 'C:\\agent\\scripts\\wia-scan.ps1',
      deviceName: 'EPSON PX-M791FT',
      region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
      dpi: 300,
      requestTimeoutMs: 90_000,
      host: '192.168.1.50',
    },
    run: async (args, timeoutMs) => {
      calls.push({ args, timeoutMs });
      return { stdout: '', stderr: '', code: 0, timedOut: false, ...result };
    },
    readFile: async () => fileBytes,
    logger: nullLogger,
    tcpProbe: async () => true,
    now: () => 1_000_000,
  });
  return { backend, calls };
}

function scanArgs() {
  return {
    jobId: 12,
    dpi: 300,
    outPath: 'C:\\temp\\scan-12.jpg',
    deadline: createDeadline(110_000, Date.now),
  };
}

describe('lastJsonLine — the stdout contract', () => {
  it('takes the last non-empty line', () => {
    expect(lastJsonLine(`banner\nnoise\n${OK_JSON}\n`)).toMatchObject({ ok: true });
  });

  // PowerShell はバナー・進捗・符号化ノイズを平気で吐く。だから「最後の非空行」で切る。
  it('survives a banner-polluted stdout', () => {
    const polluted = [
      'Windows PowerShell',
      'Copyright (C) Microsoft Corporation. All rights reserved.',
      '',
      '   ',
      'WARNING: something',
      OK_JSON,
      '',
      '   ',
    ].join('\r\n');
    expect(lastJsonLine(polluted)).toMatchObject({ ok: true, width: 1181 });
  });

  it('returns undefined when the last line is not JSON', () => {
    expect(lastJsonLine('hello\nworld')).toBeUndefined();
  });

  it('returns undefined for empty output', () => {
    expect(lastJsonLine('')).toBeUndefined();
    expect(lastJsonLine('\r\n \r\n')).toBeUndefined();
  });
});

describe('wia backend — invocation', () => {
  it('checks DPI and colour support without scanning or writing a file', async () => {
    const { backend, calls } = harness({ stdout: '{"ok":true,"readback":{"xres":300,"yres":300}}' });
    expect(await backend.validateConfiguration?.()).toEqual({ ok: true });
    expect(calls[0]?.args).toContain('-ProbeConfiguration');
    expect(calls[0]?.args).not.toContain('-Out');
  });

  it('turns a driver readback mismatch into a stable configuration code', async () => {
    const { backend } = harness({
      stdout: '{"ok":false,"code":5,"message":"requested scan configuration was not honored"}',
      code: 5,
    });
    expect(await backend.validateConfiguration?.()).toEqual({
      ok: false,
      code: 'WIA_CONFIGURATION_UNSUPPORTED',
      detail: 'probe exit 5',
    });
  });

  it('passes device, dpi and the pixel extents', async () => {
    const { backend, calls } = harness({ stdout: OK_JSON });
    await backend.scan(scanArgs());
    const args = calls[0]?.args ?? [];
    expect(args).toContain('C:\\agent\\scripts\\wia-scan.ps1');
    expect(args).toContain('-Out');
    expect(args).toContain('C:\\temp\\scan-12.jpg');
    expect(args).toContain('-DeviceNameMatch');
    expect(args).toContain('EPSON PX-M791FT');
    expect(argValue(args, '-Dpi')).toBe('300');
    expect(argValue(args, '-XPos')).toBe('0');
    expect(argValue(args, '-YPos')).toBe('0');
    expect(argValue(args, '-XExtent')).toBe('1181');
    expect(argValue(args, '-YExtent')).toBe('827');
  });

  it('prefers an exact DeviceId when the probe found one', async () => {
    const calls: string[][] = [];
    const backend = createWiaBackend({
      options: {
        scriptPath: 's.ps1',
        deviceName: 'EPSON PX-M791FT',
        deviceId: '{6BDD1FC6-810F-11D0-BEC7-08002BE2092F}\\0000',
        region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
        dpi: 300,
        requestTimeoutMs: 1000,
      },
      run: async (args) => {
        calls.push(args);
        return { stdout: OK_JSON, stderr: '', code: 0, timedOut: false };
      },
      readFile: async () => Buffer.from([0xff, 0xd8]),
      logger: nullLogger,
      tcpProbe: async () => true,
      now: () => 0,
    });
    await backend.scan(scanArgs());
    expect(calls[0]).toContain('-DeviceId');
    expect(calls[0]).toContain('{6BDD1FC6-810F-11D0-BEC7-08002BE2092F}\\0000');
  });

  it('re-scans at the fallback dpi with the recomputed extents', async () => {
    const { backend, calls } = harness({ stdout: OK_JSON });
    await backend.scan({ ...scanArgs(), dpi: 200 });
    const args = calls[0]?.args ?? [];
    expect(argValue(args, '-Dpi')).toBe('200');
    // 1181px@300dpi = 100mm → 200dpi では 787px
    expect(argValue(args, '-XExtent')).toBe('787');
    expect(argValue(args, '-YExtent')).toBe('551');
  });

  it('returns the file the script wrote', async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0x01, 0x02]);
    const { backend } = harness({ stdout: OK_JSON }, bytes);
    const r = await backend.scan(scanArgs());
    expect(r.data.equals(bytes)).toBe(true);
    expect(r.mime).toBe('image/jpeg');
  });

  it('carries the driver readback into info for the log', async () => {
    const { backend } = harness({ stdout: OK_JSON });
    const r = await backend.scan(scanArgs());
    expect(r.info).toMatchObject({ width: 1181, height: 827, format: 'JPEG' });
  });

  // 「実際に撮れた画素」と「ドライバが読み戻した設定値」は別物。
  // 領域が黙って無視されると、後者は要求どおりに見えるのに前者だけが全面サイズになる。
  it('keeps the acquired size and the extent readback as separate fields', async () => {
    const drifted = JSON.stringify({
      ok: true,
      device: 'EPSON PX-M791FT',
      width: 2480, // 実際に撮れたのは全面
      height: 3508,
      extentWidth: 1181, // ドライバは要求どおりだと申告している
      extentHeight: 827,
      bytes: 900000,
      format: 'JPEG',
    });
    const { backend } = harness({ stdout: drifted });
    const r = await backend.scan(scanArgs());
    expect(r.info).toMatchObject({
      width: 2480,
      height: 3508,
      extentWidth: 1181,
      extentHeight: 827,
      requestedWidth: 1181,
      requestedHeight: 827,
    });
  });
});

describe('wia backend — health probe cost', () => {
  function healthHarness() {
    let enumerations = 0;
    const backend = createWiaBackend({
      options: {
        scriptPath: 's.ps1',
        deviceName: 'EPSON PX-M791FT',
        region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
        dpi: 300,
        requestTimeoutMs: 1000,
        host: '192.168.1.50',
      },
      run: async () => {
        enumerations++;
        return {
          stdout: '{"ok":true,"devices":[{"name":"EPSON PX-M791FT","deviceId":"x","description":"d"}]}',
          stderr: '',
          code: 0,
          timedOut: false,
        };
      },
      readFile: async () => Buffer.alloc(0),
      logger: nullLogger,
      tcpProbe: async () => true,
      now: () => 0,
    });
    return { backend, enumerations: () => enumerations };
  }

  // PowerShell の起動は重い。Transfer() の最中に重ねると CPU を食い合ううえ、
  // 同じ機器へ 2 つの WIA セッションを開きに行くことになる。
  it('does not spawn PowerShell when the caller says to skip expensive probes', async () => {
    const h = healthHarness();
    await h.backend.healthCheck({ skipExpensive: true });
    expect(h.enumerations()).toBe(0);
  });

  it('still reports the cached device state while skipping', async () => {
    const h = healthHarness();
    await h.backend.healthCheck(); // 1回目で機器を見る
    expect(h.enumerations()).toBe(1);
    const skipped = await h.backend.healthCheck({ skipExpensive: true });
    expect(skipped.ok).toBe(true);
    expect(skipped.model).toBe('EPSON PX-M791FT');
    expect(h.enumerations()).toBe(1);
  });

  it('still does the cheap TCP probe while skipping', async () => {
    let tcpCalls = 0;
    const backend = createWiaBackend({
      options: {
        scriptPath: 's.ps1',
        deviceName: 'EPSON PX-M791FT',
        region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
        dpi: 300,
        requestTimeoutMs: 1000,
        host: '192.168.1.50',
      },
      run: async () => ({ stdout: '{"ok":true,"devices":[]}', stderr: '', code: 0, timedOut: false }),
      readFile: async () => Buffer.alloc(0),
      logger: nullLogger,
      tcpProbe: async () => {
        tcpCalls++;
        return true;
      },
      now: () => 0,
    });
    await backend.healthCheck({ skipExpensive: true });
    expect(tcpCalls).toBe(1);
  });
});

describe('wia backend — exit code mapping', () => {
  const cases: Array<[number, string, string, boolean]> = [
    [2, 'no device matched', 'scanner_not_found', false],
    [3, 'Connect failed', 'scanner_unreachable', true],
    [4, 'Transfer failed', 'scanner_busy', true],
    [5, 'property readback mismatch', 'region_not_honored', false],
    [1, 'something odd', 'protocol_error', false],
  ];

  for (const [code, message, expectedCode, retryable] of cases) {
    it(`exit ${code} -> ${expectedCode} (retryable=${retryable})`, async () => {
      const { backend } = harness({ stdout: JSON.stringify({ ok: false, code, message }), code });
      await expect(backend.scan(scanArgs())).rejects.toMatchObject({ code: expectedCode, retryable });
    });
  }

  it('reads cover_open out of an exit-4 message', async () => {
    const { backend } = harness({
      stdout: JSON.stringify({ ok: false, code: 4, message: 'The document cover is open' }),
      code: 4,
    });
    await expect(backend.scan(scanArgs())).rejects.toMatchObject({ code: 'cover_open' });
  });

  it('reads adf_jam out of an exit-4 message', async () => {
    const { backend } = harness({
      stdout: JSON.stringify({ ok: false, code: 4, message: 'paper jam in the feeder' }),
      code: 4,
    });
    await expect(backend.scan(scanArgs())).rejects.toMatchObject({ code: 'adf_jam' });
  });

  it('maps a timeout to scan_timeout', async () => {
    const { backend } = harness({ stdout: '', code: 1, timedOut: true });
    await expect(backend.scan(scanArgs())).rejects.toMatchObject({ code: 'scan_timeout' });
  });

  it('treats exit 0 with ok:false as a failure, not a success', async () => {
    const { backend } = harness({ stdout: JSON.stringify({ ok: false, code: 4, message: 'busy' }), code: 0 });
    await expect(backend.scan(scanArgs())).rejects.toMatchObject({ code: 'scanner_busy' });
  });

  it('treats exit 0 with no JSON line as a protocol failure', async () => {
    const { backend } = harness({ stdout: 'Windows PowerShell\nnothing useful', code: 0 });
    await expect(backend.scan(scanArgs())).rejects.toMatchObject({ code: 'protocol_error' });
  });

  it('never puts the script output verbatim into the error detail', async () => {
    const { backend } = harness({
      stdout: JSON.stringify({ ok: false, code: 2, message: 'C:\\Users\\架空太郎\\scan.jpg not found' }),
      code: 2,
    });
    try {
      await backend.scan(scanArgs());
    } catch (e) {
      expect(String(e)).not.toContain('架空太郎');
    }
  });
});

describe('wia backend — health', () => {
  it('is not ok when the TCP probe fails', async () => {
    const backend = createWiaBackend({
      options: {
        scriptPath: 's.ps1',
        deviceName: 'EPSON PX-M791FT',
        region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
        dpi: 300,
        requestTimeoutMs: 1000,
        host: '192.168.1.50',
      },
      run: async () => ({ stdout: '{"ok":true,"devices":[]}', stderr: '', code: 0, timedOut: false }),
      readFile: async () => Buffer.alloc(0),
      logger: nullLogger,
      tcpProbe: async () => false,
      now: () => 0,
    });
    const h = await backend.healthCheck();
    expect(h.ok).toBe(false);
  });

  it('is ok when TCP answers and the device enumerates', async () => {
    let enumerations = 0;
    const backend = createWiaBackend({
      options: {
        scriptPath: 's.ps1',
        deviceName: 'EPSON PX-M791FT',
        region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
        dpi: 300,
        requestTimeoutMs: 1000,
        host: '192.168.1.50',
      },
      run: async () => {
        enumerations++;
        return {
          stdout: '{"ok":true,"devices":[{"name":"EPSON PX-M791FT","deviceId":"x","description":"d"}]}',
          stderr: '',
          code: 0,
          timedOut: false,
        };
      },
      readFile: async () => Buffer.alloc(0),
      logger: nullLogger,
      tcpProbe: async () => true,
      now: () => 0,
    });
    const h = await backend.healthCheck();
    expect(h.ok).toBe(true);
    expect(h.model).toBe('EPSON PX-M791FT');
    // 列挙は毎回ではない（PowerShell 起動は重い）。2回目は TCP だけ。
    await backend.healthCheck();
    expect(enumerations).toBe(1);
  });
});

describe('listWiaDevices', () => {
  it('parses the -ListDevices payload', async () => {
    const devices = await listWiaDevices(
      async (args) => {
        expect(args).toContain('-ListDevices');
        return {
          stdout: `banner\n{"ok":true,"devices":[{"name":"EPSON PX-M791FT","deviceId":"{6BDD}\\\\0000","description":"WIA EPSON"}]}`,
          stderr: '',
          code: 0,
          timedOut: false,
        };
      },
      's.ps1',
      5000
    );
    expect(devices).toEqual([
      { name: 'EPSON PX-M791FT', deviceId: '{6BDD}\\0000', description: 'WIA EPSON' },
    ]);
  });

  it('returns an empty list rather than throwing when nothing is registered', async () => {
    const devices = await listWiaDevices(
      async () => ({ stdout: '{"ok":true,"devices":[]}', stderr: '', code: 0, timedOut: false }),
      's.ps1',
      5000
    );
    expect(devices).toEqual([]);
  });
});

function argValue(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}
