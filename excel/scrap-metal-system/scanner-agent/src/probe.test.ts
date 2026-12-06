import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { LanHttp } from './net/lanHttp';
import {
  DEFAULT_SCAN_REGION_MM,
  ESCL_UNREACHABLE_NOTE,
  ESCL_UNSUPPORTED_NOTE,
  esclBaseFromEnvValues,
  mustHonorFor,
  mustHonorNote,
  parseProbeArgs,
  pickRegion,
  printerIppUrlFromEnvValues,
  PROBE_USAGE,
  probeEscl,
  recommendationBlock,
  runScan,
  withinTolerance,
  withSuffix,
} from './probe';
import { CAPS_WITH_EXT } from './scan/__fixtures__/esclFixtures';

describe('parseProbeArgs', () => {
  it('defaults to help when nothing is given', () => {
    expect(parseProbeArgs([]).help).toBe(true);
  });

  it('reads --help', () => {
    expect(parseProbeArgs(['--help']).help).toBe(true);
    expect(parseProbeArgs(['-h']).help).toBe(true);
  });

  it('reads the scanner and printer targets', () => {
    const a = parseProbeArgs([
      '--scanner',
      'http://192.168.1.50',
      '--printer',
      'ipp://192.168.1.50:631/ipp/print',
    ]);
    expect(a.scanner).toBe('http://192.168.1.50');
    expect(a.printer).toBe('ipp://192.168.1.50:631/ipp/print');
    expect(a.help).toBe(false);
  });

  it('reads the flag-only subcommands', () => {
    const a = parseProbeArgs(['--wia-list', '--scan-test', '--print-test', '--calibrate']);
    expect(a.wiaList).toBe(true);
    expect(a.scanTest).toBe(true);
    expect(a.printTest).toBe(true);
    expect(a.calibrate).toBe(true);
  });

  it('reads --out, --card-at and --preview-dpi', () => {
    const a = parseProbeArgs([
      '--calibrate',
      '--out',
      'C:\\temp\\platen.jpg',
      '--card-at',
      '120,240',
      '--preview-dpi',
      '100',
    ]);
    expect(a.out).toBe('C:\\temp\\platen.jpg');
    expect(a.cardAt).toEqual({ px: 120, py: 240 });
    expect(a.previewDpi).toBe(100);
  });

  it('rejects a malformed --card-at', () => {
    expect(() => parseProbeArgs(['--card-at', 'abc'])).toThrowError(/--card-at/);
  });

  it('rejects an unknown flag rather than ignoring it', () => {
    expect(() => parseProbeArgs(['--scaner', 'x'])).toThrowError(/--scaner/);
  });

  it('reports a flag that is missing its value', () => {
    expect(() => parseProbeArgs(['--scanner'])).toThrowError(/--scanner/);
  });

  it('keeps a Windows path with a trailing backslash intact', () => {
    expect(parseProbeArgs(['--out', 'C:\\temp\\a.jpg']).out).toBe('C:\\temp\\a.jpg');
  });
});

describe('the usage text is Japanese and mentions every subcommand', () => {
  it('names the flags an operator has to type', () => {
    for (const flag of [
      '--scanner',
      '--printer',
      '--wia-list',
      '--scan-test',
      '--calibrate',
      '--print-test',
    ]) {
      expect(PROBE_USAGE).toContain(flag);
    }
    expect(PROBE_USAGE).toContain('診断');
  });
});

describe('recommendationBlock', () => {
  it('emits a pasteable .env fragment', () => {
    const block = recommendationBlock({
      scanBackend: 'escl',
      scannerUrl: 'http://192.168.1.50',
      printBackend: 'ipp',
      printerIppUrl: 'ipp://192.168.1.50:631/ipp/print',
      wiaDeviceName: 'EPSON PX-M791FT',
      esclMustHonor: true,
      scanRegionMm: '0,0,100,70',
    });
    expect(block).toContain('SCAN_BACKEND=escl');
    expect(block).toContain('SCANNER_URL=http://192.168.1.50');
    expect(block).toContain('PRINT_BACKEND=ipp');
    expect(block).toContain('PRINTER_IPP_URL=ipp://192.168.1.50:631/ipp/print');
    expect(block).toContain('ESCL_MUST_HONOR=true');
    expect(block).toContain('SCAN_REGION_MM=0,0,100,70');
  });

  // 診断から接続先の切替や共有鍵の消去を誘発しない。
  it('never writes a backend, environment or shared key setting', () => {
    const block = recommendationBlock({ scanBackend: 'wia', printBackend: 'windows' });
    expect(block).toContain('SCANNER_AGENT_KEY=');
    expect(block).not.toMatch(/^(API_BASE_URL|AGENT_ENVIRONMENT|OFFICE_WINDOWS_HOSTNAME|SCANNER_AGENT_KEY)=/m);
  });

  it('omits the keys that do not apply to the chosen backends', () => {
    const block = recommendationBlock({ scanBackend: 'wia', printBackend: 'windows' });
    expect(block).not.toContain('SCANNER_URL=');
    expect(block).not.toContain('PRINTER_IPP_URL=');
  });

  // 「試したうえで不要だった」と「そもそも試していない」は別。前者は明示する。
  it('states ESCL_MUST_HONOR=false when the probe measured that it is not needed', () => {
    const block = recommendationBlock({ scanBackend: 'escl', printBackend: 'none', esclMustHonor: false });
    expect(block).toContain('ESCL_MUST_HONOR=false');
  });

  it('omits ESCL_MUST_HONOR entirely when --scan-test was not run', () => {
    const block = recommendationBlock({ scanBackend: 'escl', printBackend: 'none' });
    expect(block).not.toContain('ESCL_MUST_HONOR');
  });
});

describe('withSuffix — the two --scan-test variants get separate files', () => {
  it('inserts before the extension', () => {
    expect(withSuffix('C:\\temp\\test.jpg', '-musthonor')).toBe('C:\\temp\\test-musthonor.jpg');
    expect(withSuffix('/tmp/test.jpg', '-musthonor')).toBe('/tmp/test-musthonor.jpg');
  });

  it('appends when there is no extension', () => {
    expect(withSuffix('/tmp/scan', '-musthonor')).toBe('/tmp/scan-musthonor');
  });

  // `C:\my.folder\scan` の `.` はディレクトリ側なので拡張子ではない
  it('does not mistake a dot in a directory name for an extension', () => {
    expect(withSuffix('C:\\my.folder\\scan', '-x')).toBe('C:\\my.folder\\scan-x');
    expect(withSuffix('/a.b/scan', '-x')).toBe('/a.b/scan-x');
  });
});

// probe は現場の門。ここで矛盾した指示を出すと出張が1回増える。
describe('the MustHonor recommendation never contradicts what was just printed', () => {
  it('proposes false only when the plain variant actually honoured the region', () => {
    expect(mustHonorFor('plain')).toBe(false);
    expect(mustHonorFor('musthonor')).toBe(true);
  });

  it('proposes nothing when the answer is unknown', () => {
    expect(mustHonorFor('not-run')).toBeUndefined();
    expect(mustHonorFor('neither')).toBeUndefined();
    expect(mustHonorFor('failed')).toBeUndefined();
  });

  it('tells an un-run probe to run --scan-test', () => {
    expect(mustHonorNote('not-run').join('\n')).toContain('--scan-test');
  });

  // R4 では「--scan-test を実行すれば決まります」は嘘になる（もう実行して、決まらなかった）。
  it('does NOT tell the R4 case to run --scan-test — it already did, and it did not help', () => {
    const note = mustHonorNote('neither').join('\n');
    expect(note).not.toContain('自動で決まります');
    expect(note).toContain('報告');
  });

  it('says plainly that a failed scan-test leaves the value undetermined', () => {
    const note = mustHonorNote('failed').join('\n');
    expect(note).toContain('未確定');
    expect(note).toContain('やり直');
  });

  it('says nothing extra once the answer is known', () => {
    expect(mustHonorNote('plain')).toEqual([]);
    expect(mustHonorNote('musthonor')).toEqual([]);
  });
});

// --calibrate で校正した枠で試さなければ、目視の合否は本番が使わない枠についての合否になる。
describe('pickRegion — --scan-test uses the configured frame', () => {
  it('uses SCAN_REGION_MM from .env when it is set', () => {
    const r = pickRegion({ SCAN_REGION_MM: '12,8,100,70' }, '/agent/.env');
    expect(r.value).toBe('12,8,100,70');
    expect(r.source).toContain('/agent/.env');
  });

  it('falls back to the default when the key is absent, and says so', () => {
    const r = pickRegion({}, '/agent/.env');
    expect(r.value).toBe(DEFAULT_SCAN_REGION_MM);
    expect(r.source).toContain('既定値');
  });

  it('falls back when .env could not be read at all (probe must run before setup)', () => {
    const r = pickRegion(undefined, '/agent/.env');
    expect(r.value).toBe(DEFAULT_SCAN_REGION_MM);
  });

  it('falls back rather than throwing on a malformed value', () => {
    const r = pickRegion({ SCAN_REGION_MM: '0,0,100' }, '/agent/.env');
    expect(r.value).toBe(DEFAULT_SCAN_REGION_MM);
    expect(r.source).toContain('不正');
  });

  it('ignores an empty value', () => {
    expect(pickRegion({ SCAN_REGION_MM: '   ' }, '/x').value).toBe(DEFAULT_SCAN_REGION_MM);
  });
});

describe('withinTolerance — the same ±20% the runner uses', () => {
  it('accepts a small deviation', () => {
    expect(withinTolerance(1181, 1181)).toBe(true);
    expect(withinTolerance(1200, 1181)).toBe(true);
    expect(withinTolerance(1000, 1181)).toBe(true);
  });

  it('rejects a full-platen image against a card-sized request', () => {
    expect(withinTolerance(2480, 1181)).toBe(false);
    expect(withinTolerance(3508, 827)).toBe(false);
  });

  it('is exactly ±20%', () => {
    expect(withinTolerance(1200, 1000)).toBe(true);
    expect(withinTolerance(1201, 1000)).toBe(false);
    expect(withinTolerance(800, 1000)).toBe(true);
    expect(withinTolerance(799, 1000)).toBe(false);
  });

  it('never divides by zero', () => {
    expect(withinTolerance(100, 0)).toBe(false);
  });
});

// ── defect 1: a sleeping/unreachable device was reported as "eSCL not supported" ──────────
// Reproduced on real hardware: with the printer asleep, --scanner returned EHOSTUNREACH on
// every port and the probe told the operator to switch to WIA. After a ping woke the device,
// the very same command found eSCL fine. "Could not connect" is not evidence of "unsupported".

function connectionError(code: string): NodeJS.ErrnoException {
  const err = new Error(`connect ${code} 192.168.3.4:80`) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

describe('ESCL_UNREACHABLE_NOTE / ESCL_UNSUPPORTED_NOTE — the two notes must not contradict each other', () => {
  it('the unreachable note never tells the operator to switch to WIA, and never claims eSCL is unsupported', () => {
    const text = ESCL_UNREACHABLE_NOTE.join('\n');
    expect(text).not.toContain('SCAN_BACKEND=wia');
    expect(text).not.toContain('非対応');
  });

  it('the unreachable note tells the operator to check power/network and retry after waking the device', () => {
    const text = ESCL_UNREACHABLE_NOTE.join('\n');
    expect(text).toMatch(/電源/);
    expect(text).toMatch(/ネットワーク/);
    expect(text).toMatch(/スリープ|起こし/);
  });

  it('only the unsupported note recommends WIA', () => {
    expect(ESCL_UNSUPPORTED_NOTE.join('\n')).toContain('SCAN_BACKEND=wia');
  });
});

describe('probeEscl — distinguishes "could not reach the device" from "reached it, no eSCL" (defect 1)', () => {
  it('reports unreachable — not unsupported — when every candidate fails with EHOSTUNREACH (device asleep)', async () => {
    const http: LanHttp = async () => {
      throw connectionError('EHOSTUNREACH');
    };
    const result = await probeEscl('http://192.168.3.4', http);
    expect(result.baseUrl).toBeUndefined();
    expect(result.unavailableReason).toBe('unreachable');
  });

  it('also reports unreachable for ETIMEDOUT / ENETUNREACH / ENOTFOUND / EAI_AGAIN / ECONNREFUSED — none of these prove eSCL is absent', async () => {
    for (const code of ['ETIMEDOUT', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']) {
      const http: LanHttp = async () => {
        throw connectionError(code);
      };
      const result = await probeEscl('http://192.168.3.4', http);
      expect(result.unavailableReason, `code=${code}`).toBe('unreachable');
    }
  });

  it('reports unsupported once a real HTTP response (404) comes back on every port tried', async () => {
    const http: LanHttp = async () => ({ status: 404, headers: {}, body: Buffer.from('') });
    const result = await probeEscl('http://192.168.3.4', http);
    expect(result.baseUrl).toBeUndefined();
    expect(result.unavailableReason).toBe('unsupported');
  });

  it('still reports unsupported when one candidate answers (unreachable) and another responds with a bad status', async () => {
    const http: LanHttp = async (opts) => {
      if (opts.url.startsWith('http://192.168.3.4:80/')) {
        throw connectionError('ECONNREFUSED');
      }
      return { status: 403, headers: {}, body: Buffer.from('') };
    };
    const result = await probeEscl('http://192.168.3.4', http);
    expect(result.unavailableReason).toBe('unsupported');
  });

  it('still finds eSCL normally when a candidate returns real capabilities (unaffected by the fix)', async () => {
    const http: LanHttp = async (opts) => {
      if (opts.url.startsWith('http://192.168.3.4:80/')) {
        return { status: 200, headers: {}, body: Buffer.from(CAPS_WITH_EXT) };
      }
      throw connectionError('ECONNREFUSED');
    };
    const result = await probeEscl('http://192.168.3.4', http);
    expect(result.baseUrl).toBe('http://192.168.3.4:80');
    expect(result.unavailableReason).toBeUndefined();
  });
});

// ── defect 2: --scan-test ignored .env's SCAN_BACKEND=escl when --scanner was not given ──
// Reproduced on real hardware: with a valid .env (SCAN_BACKEND=escl, SCANNER_URL=...) present,
// `--scan-test --out ...` still ran the WIA (PowerShell) backend and died with a PowerShell
// exit-127 error. Root cause: esclBase was only ever assigned inside `if (args.scanner)`.

describe('esclBaseFromEnvValues — --scan-test/--calibrate honor .env when --scanner is absent (defect 2)', () => {
  it('uses SCANNER_URL when SCAN_BACKEND is escl', () => {
    expect(esclBaseFromEnvValues({ SCAN_BACKEND: 'escl', SCANNER_URL: 'http://192.168.3.4:80' })).toBe(
      'http://192.168.3.4:80'
    );
  });

  it('does not silently switch to escl when .env says wia (no reverse misdiagnosis)', () => {
    expect(
      esclBaseFromEnvValues({ SCAN_BACKEND: 'wia', SCANNER_URL: 'http://192.168.3.4:80' })
    ).toBeUndefined();
  });

  it('returns undefined when SCAN_BACKEND=escl but SCANNER_URL is missing', () => {
    expect(esclBaseFromEnvValues({ SCAN_BACKEND: 'escl' })).toBeUndefined();
  });

  it('returns undefined when there is no .env at all', () => {
    expect(esclBaseFromEnvValues(undefined)).toBeUndefined();
  });
});

describe('printerIppUrlFromEnvValues — the symmetric fallback for --print-test (checked: equally broken)', () => {
  it('uses PRINTER_IPP_URL when PRINT_BACKEND is ipp', () => {
    expect(
      printerIppUrlFromEnvValues({ PRINT_BACKEND: 'ipp', PRINTER_IPP_URL: 'ipp://192.168.3.4:631/ipp/print' })
    ).toBe('ipp://192.168.3.4:631/ipp/print');
  });

  it('returns undefined when PRINT_BACKEND is windows or none', () => {
    expect(printerIppUrlFromEnvValues({ PRINT_BACKEND: 'windows', PRINTER_IPP_URL: 'ipp://x' })).toBeUndefined();
    expect(printerIppUrlFromEnvValues({ PRINT_BACKEND: 'none' })).toBeUndefined();
  });

  it('returns undefined when there is no .env at all', () => {
    expect(printerIppUrlFromEnvValues(undefined)).toBeUndefined();
  });
});

// ── defect 2, "Also:" clause: a cryptic PowerShell exit-127 is unreadable to an on-site operator ──
describe('runScan — refuses WIA plainly on a non-Windows host instead of a cryptic PowerShell exit code', () => {
  it('throws a clear Japanese explanation up front, without ever attempting the PowerShell call', async () => {
    // このガードは非 Windows のときだけ発動する設計。Windows の CI では意味を持たないので飛ばす。
    if (process.platform === 'win32') return;
    let caught: unknown;
    try {
      await runScan(undefined, undefined, 300, '0,0,100,70', '/tmp/recycle-navi-probe-test-output.jpg');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toContain('Windows');
    expect(message).not.toContain('exit 127');
    expect(message).not.toContain('wia-scan.ps1');
  });

  it('does not throw the guard when an eSCL base is given, even off Windows (only WIA needs Windows)', async () => {
    // esclBase が真であれば早期ガードは発動しない設計。実際に到達できるかは問わず、
    // "WIA 経路は Windows 専用です" の文言だけが出ないことを確認すれば十分 —
    // それ以外の失敗（接続不可など）は eSCL 側の別のエラーとして正しく報告されればよい。
    // 到達不能を高速・確実に再現するため、一度 listen して即 close したポートを使う
    // （escl.integration.test.ts の「死んだホスト」と同じ手法。実存在しないIPへの接続に
    //  頼るとルーティング次第でタイムアウトが長引き、テストが遅く・不安定になる）。
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));

    let caught: unknown;
    try {
      await runScan(
        `http://127.0.0.1:${port}`,
        undefined,
        300,
        '0,0,100,70',
        '/tmp/recycle-navi-probe-test-2.jpg'
      );
    } catch (e) {
      caught = e;
    }
    const message = caught instanceof Error ? caught.message : '';
    expect(message).not.toContain('WIA 経路は Windows 専用です');
  });
});
