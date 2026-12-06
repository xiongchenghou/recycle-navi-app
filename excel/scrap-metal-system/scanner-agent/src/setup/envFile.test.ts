import { describe, expect, it } from 'vitest';
import { buildConfig } from '../config';
import { applyEnvUpdates, readEnvValue } from './envFile';

/**
 * `.env` の書き換え。
 *
 * 🔴 いちばん守るべきは <b>`SCANNER_AGENT_KEY` を消さないこと</b>。
 * 消えると代理は起動直後から全 403 で、失敗ログは 5 分に 1 行へ間引かれているので
 * <b>静かに死ぬ</b>（現場からは「何も起きない」に見える）。
 */
describe('.env writer', () => {
  const REAL = [
    '# recycle-navi スキャン代理 設定ファイルの雛形',
    'API_BASE_URL=https://api.recycle-navi.co.jp/api',
    'AGENT_ENVIRONMENT=production',
    'OFFICE_WINDOWS_HOSTNAME=OFFICE-PC',
    '',
    '# 🔴 大王が直接この行に貼り付けてください。',
    'SCANNER_AGENT_KEY=s3cr#t-with-hash',
    '',
    '# escl か wia。',
    'SCAN_BACKEND=',
    '',
    '# SCAN_BACKEND=escl のとき必須。',
    '#SCANNER_URL=http://192.168.1.50',
  ].join('\n');

  it('never touches keys it was not asked to change', () => {
    const out = applyEnvUpdates(REAL, { SCAN_BACKEND: 'escl' });
    expect(readEnvValue(out, 'SCANNER_AGENT_KEY')).toBe('s3cr#t-with-hash');
    expect(readEnvValue(out, 'API_BASE_URL')).toBe('https://api.recycle-navi.co.jp/api');
  });

  it('fills an existing empty key in place', () => {
    const out = applyEnvUpdates(REAL, { SCAN_BACKEND: 'escl' });
    expect(out).toContain('SCAN_BACKEND=escl');
    // 行の位置は動かさない（雛形の説明文とのつながりが壊れる）
    expect(out.split('\n').indexOf('SCAN_BACKEND=escl')).toBe(REAL.split('\n').indexOf('SCAN_BACKEND='));
  });

  it('activates a commented-out key just below its explanation', () => {
    const out = applyEnvUpdates(REAL, { SCANNER_URL: 'http://192.168.1.77' });
    const lines = out.split('\n');
    const commentAt = lines.indexOf('#SCANNER_URL=http://192.168.1.50');
    expect(lines[commentAt + 1]).toBe('SCANNER_URL=http://192.168.1.77');
    // 元の説明（コメント）は残す —— 次に読む人の手掛かりなので消さない
    expect(out).toContain('# SCAN_BACKEND=escl のとき必須。');
  });

  it('appends unknown keys under a header that says who wrote them', () => {
    const out = applyEnvUpdates(REAL, { PRINTER_IPP_URL: 'ipp://192.168.1.50:631/ipp/print' });
    expect(out).toContain('# ── 導入器が書いた行（npm run setup）');
    expect(readEnvValue(out, 'PRINTER_IPP_URL')).toBe('ipp://192.168.1.50:631/ipp/print');
  });

  it('keeps CRLF and the BOM that Notepad adds', () => {
    const notepad = '﻿API_BASE_URL=https://x/api\r\n#SCANNER_URL=http://old\r\n';
    const out = applyEnvUpdates(notepad, { SCANNER_URL: 'http://192.168.1.50' });
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out).toContain('\r\n');
    expect(out).not.toMatch(/[^\r]\n/); // LF 単独が混ざっていない
  });

  it('does not mistake a commented key for a live one', () => {
    // `#SCANNER_URL=...` しか無い状態で読むと undefined（在ると誤読すると上書きし損ねる）
    expect(readEnvValue(REAL, 'SCANNER_URL')).toBeUndefined();
  });

  it('handles the export form', () => {
    const out = applyEnvUpdates('export SCAN_BACKEND=wia\n', { SCAN_BACKEND: 'escl' });
    expect(out).toContain('export SCAN_BACKEND=escl');
  });

  it('does not match a key that merely contains the name', () => {
    const src = 'MY_SCAN_BACKEND=old\nSCAN_BACKEND=old\n';
    const out = applyEnvUpdates(src, { SCAN_BACKEND: 'escl' });
    expect(out).toContain('MY_SCAN_BACKEND=old');
    expect(out).toContain('SCAN_BACKEND=escl');
  });

  /**
   * 🔴 いちばん大事な確認: 書いた `.env` を<b>本物の `buildConfig` が読めるか</b>。
   * 自分の書式を自分で確かめるだけでは、代理が起動しない `.env` を平気で吐く。
   */
  it('produces a file the real config parser accepts', async () => {
    const written = applyEnvUpdates(REAL, {
      SCAN_BACKEND: 'escl',
      SCANNER_URL: 'http://192.168.1.50',
      PRINT_BACKEND: 'ipp',
      PRINTER_IPP_URL: 'ipp://192.168.1.50:631/ipp/print',
    });

    const { parseEnvFile } = await import('../config');
    const cfg = buildConfig(parseEnvFile(written), { hostname: () => 'OFFICE-PC', tmpdir: () => '/tmp', platform: () => 'win32' });

    expect(cfg.scanBackend).toBe('escl');
    expect(cfg.scannerUrl).toBe('http://192.168.1.50');
    expect(cfg.printerIppUrl).toBe('ipp://192.168.1.50:631/ipp/print');
    expect(cfg.scannerKey()).toBe('s3cr#t-with-hash'); // 鍵が生き残っている
  });
});
