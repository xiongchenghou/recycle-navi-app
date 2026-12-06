import { describe, expect, it } from 'vitest';
import { applyRemoteConfiguration, buildConfig, ConfigError, parseEnvFile } from './config';

const MINIMAL = {
  API_BASE_URL: 'https://api.recycle-navi.co.jp/api',
  AGENT_ENVIRONMENT: 'production',
  OFFICE_WINDOWS_HOSTNAME: 'OFFICE-PC',
  SCANNER_AGENT_KEY: 'test-key-not-a-real-one',
  SCAN_BACKEND: 'escl',
  SCANNER_URL: 'http://192.168.1.50',
  PRINT_BACKEND: 'none',
};

const OPTS = { hostname: () => 'OFFICE-PC', tmpdir: () => '/tmp', platform: () => 'win32' };

describe('deployment boundary', () => {
  it.each(['darwin', 'linux'])('rejects production on %s even with the HTTP escape hatch', (platform) => {
    expect(() => buildConfig({ ...MINIMAL, ALLOW_INSECURE_API: 'true' },
      { ...OPTS, platform: () => platform })).toThrow(/Windows/);
  });
  it('requires explicit production enrollment on the matching physical host, not AGENT_ID', () => {
    expect(() => buildConfig({ ...MINIMAL, OFFICE_WINDOWS_HOSTNAME: '' }, OPTS)).toThrow(/OFFICE_WINDOWS_HOSTNAME/);
    expect(() => buildConfig({ ...MINIMAL, AGENT_ID: 'OFFICE-PC' },
      { ...OPTS, hostname: () => 'OTHER-PC' })).toThrow(/OFFICE_WINDOWS_HOSTNAME/);
    expect(() => buildConfig({ ...MINIMAL, OFFICE_WINDOWS_HOSTNAME: 'office-pc' }, OPTS)).not.toThrow();
  });
  it('rejects production by default and refuses other production endpoints', () => {
    expect(() => buildConfig({ ...MINIMAL, AGENT_ENVIRONMENT: '' }, OPTS)).toThrow(/local/);
    expect(() => buildConfig({ ...MINIMAL, API_BASE_URL: 'https://other.example/api' }, OPTS)).toThrow(/API_BASE_URL/);
    expect(() => buildConfig({ ...MINIMAL, API_BASE_URL: 'http://api.recycle-navi.co.jp/api',
      ALLOW_INSECURE_API: 'true' }, OPTS)).toThrow(/https/);
  });
  it('旧事務所envに新しい環境キーがない場合は、値を漏らさず追加手順を明示する', () => {
    const legacy = { ...MINIMAL, AGENT_ENVIRONMENT: undefined };
    expect(() => buildConfig(legacy, OPTS)).toThrow(/AGENT_ENVIRONMENT=production/);
    try { buildConfig(legacy, OPTS); } catch (error) {
      expect((error as Error).message).not.toContain(MINIMAL.SCANNER_AGENT_KEY);
      expect((error as Error).message).toContain('OFFICE_WINDOWS_HOSTNAME');
    }
  });
  it.each(['https://api.recycle-navi.co.jp/api', 'http://192.168.10.114:8109/api',
    'http://localhost.evil.example/api', 'http://127.0.0.1@api.recycle-navi.co.jp/api'])
  ('a Mac local agent refuses non-loopback backend %s', (url) => {
    expect(() => buildConfig({ ...MINIMAL, AGENT_ENVIRONMENT: 'local', API_BASE_URL: url,
      ALLOW_INSECURE_API: 'true' }, { ...OPTS, platform: () => 'darwin' })).toThrow(/local/);
  });
  it.each(['http://localhost:8109/api', 'http://127.0.0.1:8109/api', 'http://[::1]:8109/api'])
  ('allows an explicitly local test backend %s on Mac', (url) => {
    expect(buildConfig({ ...MINIMAL, AGENT_ENVIRONMENT: 'local', API_BASE_URL: url,
      ALLOW_INSECURE_API: 'true' }, { ...OPTS, platform: () => 'darwin' }).apiBaseUrl).toBe(url);
  });
});

describe('parseEnvFile', () => {
  it('strips a UTF-8 BOM (Notepad writes one)', () => {
    expect(parseEnvFile('﻿API_BASE_URL=https://x/api')).toEqual({ API_BASE_URL: 'https://x/api' });
  });

  it('handles CRLF line endings (Notepad writes those too)', () => {
    expect(parseEnvFile('A=1\r\nB=2\r\n')).toEqual({ A: '1', B: '2' });
  });

  it('skips blank lines and # comments', () => {
    expect(parseEnvFile('# 説明\n\n  # インデントされたコメント\nA=1\n')).toEqual({ A: '1' });
  });

  it('trims around the key and the value', () => {
    expect(parseEnvFile('  A  =  1  ')).toEqual({ A: '1' });
  });

  it('keeps "=" inside the value', () => {
    expect(parseEnvFile('K=abc=def==')).toEqual({ K: 'abc=def==' });
  });

  it('unwraps quoted values and keeps what is inside verbatim', () => {
    expect(parseEnvFile('A="  x #1  "\nB=\'y z\'')).toEqual({ A: '  x #1  ', B: 'y z' });
  });

  // 共有鍵に # が入りうるので、引用符なしの値から行末コメントは剥がさない。
  it('does NOT treat # inside an unquoted value as a comment', () => {
    expect(parseEnvFile('SCANNER_AGENT_KEY=ab#cd')).toEqual({ SCANNER_AGENT_KEY: 'ab#cd' });
  });

  it('tolerates a leading "export "', () => {
    expect(parseEnvFile('export A=1')).toEqual({ A: '1' });
  });

  it('last duplicate wins', () => {
    expect(parseEnvFile('A=1\nA=2')).toEqual({ A: '2' });
  });

  it('names the line number when a line is not KEY=VALUE', () => {
    expect(() => parseEnvFile('A=1\nこれはゴミ\n')).toThrowError(ConfigError);
    expect(() => parseEnvFile('A=1\nこれはゴミ\n')).toThrowError(/2 行目/);
  });
  it('does not put an accidentally pasted bare shared key in the error or service log', () => {
    const pasted = 'synthetic-bare-key-not-real';
    try { parseEnvFile(`A=1\n${pasted}\n`); throw new Error('must reject'); }
    catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as Error).message).toContain('2 行目');
      expect((error as Error).message).not.toContain(pasted);
    }
  });
});

describe('buildConfig — required keys', () => {
  it('names a missing API_BASE_URL in Japanese', () => {
    const { API_BASE_URL: _drop, ...rest } = MINIMAL;
    expect(() => buildConfig(rest, OPTS)).toThrowError(/API_BASE_URL/);
    expect(() => buildConfig(rest, OPTS)).toThrowError(/必須/);
  });

  it('店舗アプリが動かすとき（STORE_AGENT_KEY）は共有鍵が無くてよく、端末の鍵の頭で名乗る', () => {
    const { SCANNER_AGENT_KEY: _drop, ...rest } = MINIMAL;
    const cfg = buildConfig({ ...rest, STORE_AGENT_KEY: 'term1.store-key-not-real' }, OPTS);
    expect(cfg.authHeaders()).toEqual({ 'X-Store-Agent-Key': 'term1.store-key-not-real' });
    expect(cfg.scannerKey()).toBe('term1.store-key-not-real');
    expect(JSON.stringify(cfg)).not.toContain('term1.store-key-not-real');
  });

  it('STORE_AGENT_KEY が空なら今までどおり共有鍵で名乗る', () => {
    const cfg = buildConfig({ ...MINIMAL, STORE_AGENT_KEY: '' }, OPTS);
    expect(cfg.authHeaders()).toEqual({ 'X-Scanner-Key': MINIMAL.SCANNER_AGENT_KEY });
  });

  it('names a missing SCANNER_AGENT_KEY', () => {
    const { SCANNER_AGENT_KEY: _drop, ...rest } = MINIMAL;
    expect(() => buildConfig(rest, OPTS)).toThrowError(/SCANNER_AGENT_KEY/);
  });

  // 既定値を置かないのは意図的: 探測の結果で決まるので、黙って間違ったほうを選ばせない。
  it('has NO default for SCAN_BACKEND', () => {
    const { SCAN_BACKEND: _drop, ...rest } = MINIMAL;
    expect(() => buildConfig(rest, OPTS)).toThrowError(/SCAN_BACKEND/);
  });

  it('rejects an unknown SCAN_BACKEND value', () => {
    expect(() => buildConfig({ ...MINIMAL, SCAN_BACKEND: 'twain' }, OPTS)).toThrowError(/SCAN_BACKEND/);
  });

  it('requires SCANNER_URL only when the backend is escl', () => {
    const { SCANNER_URL: _drop, ...rest } = MINIMAL;
    expect(() => buildConfig(rest, OPTS)).toThrowError(/SCANNER_URL/);
    expect(() => buildConfig({ ...rest, SCAN_BACKEND: 'wia' }, OPTS)).not.toThrow();
  });

  it('requires PRINTER_IPP_URL only when the print backend is ipp', () => {
    expect(() => buildConfig({ ...MINIMAL, PRINT_BACKEND: 'ipp' }, OPTS)).toThrowError(/PRINTER_IPP_URL/);
    expect(() =>
      buildConfig(
        { ...MINIMAL, PRINT_BACKEND: 'ipp', PRINTER_IPP_URL: 'ipp://192.168.1.50:631/ipp/print' },
        OPTS
      )
    ).not.toThrow();
  });

  it('rejects a malformed SCANNER_URL with an example in the message', () => {
    expect(() => buildConfig({ ...MINIMAL, SCANNER_URL: '192.168.1.50' }, OPTS)).toThrowError(/SCANNER_URL/);
    expect(() => buildConfig({ ...MINIMAL, SCANNER_URL: '192.168.1.50' }, OPTS)).toThrowError(/192\.168/);
  });
});

describe('buildConfig — TLS on the cloud channel', () => {
  it('rejects an http: API base url', () => {
    expect(() => buildConfig({ ...MINIMAL, API_BASE_URL: 'http://api.example/api' }, OPTS)).toThrowError(
      /https/
    );
  });

  it('allows http: only with the explicit dev escape hatch', () => {
    const cfg = buildConfig(
      { ...MINIMAL, AGENT_ENVIRONMENT: 'local', API_BASE_URL: 'http://localhost:8080/api', ALLOW_INSECURE_API: 'true' },
      OPTS
    );
    expect(cfg.allowInsecureApi).toBe(true);
    expect(cfg.apiBaseUrl).toBe('http://localhost:8080/api');
  });
});

describe('buildConfig — defaults and derived values', () => {
  it('defaults AGENT_ID to the hostname', () => {
    expect(buildConfig(MINIMAL, OPTS).agentId).toBe('OFFICE-PC');
  });

  // 2026-10-13 事務所 PC: 計算機名が漢字のまま識別名になり、fetch がヘッダを作れず poll が全部失敗していた
  it('refuses an agent id that cannot travel in an HTTP header, and says to set AGENT_ID', () => {
    const kanjiHost = { ...OPTS, hostname: () => '事務所PC' };
    expect(() => buildConfig({ ...MINIMAL, OFFICE_WINDOWS_HOSTNAME: '事務所PC' }, kanjiHost)).toThrow(/AGENT_ID=OFFICE-PC/);
    expect(buildConfig({ ...MINIMAL, OFFICE_WINDOWS_HOSTNAME: '事務所PC', AGENT_ID: 'OFFICE-PC' }, kanjiHost).agentId).toBe('OFFICE-PC');
  });

  it.each(['ｔｅｓｔ-key-全角', 'test key with space'])('refuses a shared key that cannot travel in a header, without echoing it (%s)', (key) => {
    let message = '';
    try { buildConfig({ ...MINIMAL, SCANNER_AGENT_KEY: key }, OPTS); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/SCANNER_AGENT_KEY/);
    expect(message).not.toContain(key);
  });

  it('carries the documented defaults', () => {
    const cfg = buildConfig(MINIMAL, OPTS);
    expect(cfg.scanDpi).toBe(300);
    expect(cfg.scanFallbackDpi).toBe(200);
    expect(cfg.scanMaxBytes).toBe(2_800_000);
    // 1日 約28,800 回の心跳 upsert。1500 にすると倍になる（本番 RDS の1行への書き込み）。
    expect(cfg.pollIntervalMs).toBe(3000);
    expect(cfg.pollIntervalBusyMs).toBe(5000);
    expect(cfg.scanBudgetMs).toBe(110_000);
    expect(cfg.printBudgetMs).toBe(25_000);
    expect(cfg.uploadTimeoutMs).toBe(45_000);
    expect(cfg.httpTimeoutMs).toBe(10_000);
    // 大王の裁定 2026-09-05: 控えの紙は単独で監査に見られるので彩色（既定）。
    expect(cfg.printColorMode).toBe('color');
    expect(cfg.esclMustHonor).toBe(false);
    expect(cfg.scanIntent).toBeUndefined();
    expect(cfg.wiaDeviceName).toBe('EPSON PX-M791FT');
    expect(cfg.logRetentionDays).toBe(30);
    expect(cfg.logLevel).toBe('info');
  });

  it('derives the region in both unit systems', () => {
    const cfg = buildConfig(MINIMAL, OPTS);
    expect(cfg.scanRegionMm).toEqual({ x: 0, y: 0, w: 100, h: 70 });
    expect(cfg.regionUnits).toEqual({ xOffset: 0, yOffset: 0, width: 1181, height: 827 });
    expect(cfg.regionPixels).toEqual({ xOffset: 0, yOffset: 0, width: 1181, height: 827 });
  });

  it('reports a malformed SCAN_REGION_MM by name', () => {
    expect(() => buildConfig({ ...MINIMAL, SCAN_REGION_MM: '0,0,100' }, OPTS)).toThrowError(/SCAN_REGION_MM/);
  });

  it('rejects a non-numeric numeric setting by name', () => {
    expect(() => buildConfig({ ...MINIMAL, SCAN_DPI: 'たくさん' }, OPTS)).toThrowError(/SCAN_DPI/);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    expect(() => buildConfig({ ...MINIMAL, LOG_LEVEL: 'verbose' }, OPTS)).toThrowError(/LOG_LEVEL/);
  });

  it('joins api paths without doubling the slash', () => {
    const cfg = buildConfig({ ...MINIMAL, API_BASE_URL: 'https://api.recycle-navi.co.jp/api/' }, OPTS);
    expect(cfg.apiUrl('/scanner-agent/poll')).toBe('https://api.recycle-navi.co.jp/api/scanner-agent/poll');
    expect(cfg.apiUrl('scanner-agent/poll')).toBe('https://api.recycle-navi.co.jp/api/scanner-agent/poll');
  });
});

describe('buildConfig — the shared key never leaks', () => {
  it('is reachable only through a function, so JSON.stringify cannot print it', () => {
    const cfg = buildConfig(MINIMAL, OPTS);
    expect(cfg.scannerKey()).toBe('test-key-not-a-real-one');
    expect(JSON.stringify(cfg)).not.toContain('test-key-not-a-real-one');
    expect(Object.keys(cfg)).not.toContain('scannerAgentKey');
  });
});

describe('applyRemoteConfiguration', () => {
  it('changes only company-managed settings and recalculates the pixel region', () => {
    const base = buildConfig(MINIMAL, OPTS);
    const next = applyRemoteConfiguration(base, {
      version: 2,
      scanDpi: 600,
      printColorMode: 'monochrome',
    });

    expect(next.scanDpi).toBe(600);
    expect(next.printColorMode).toBe('monochrome');
    expect(next.regionPixels.width).toBe(base.regionPixels.width * 2);
    expect(next.apiBaseUrl).toBe(base.apiBaseUrl);
    expect(next.scannerKey()).toBe(base.scannerKey());
  });

  it('rejects malformed server values instead of guessing', () => {
    const base = buildConfig(MINIMAL, OPTS);
    expect(() =>
      applyRemoteConfiguration(base, { version: 0, scanDpi: 300, printColorMode: 'color' }),
    ).toThrow(ConfigError);
  });
});
