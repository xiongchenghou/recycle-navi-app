import { describe, expect, it } from 'vitest';
import type { DiscoveredMachine } from '../discover/mdns';
import { buildConfig, parseEnvFile } from '../config';
import { applyEnvUpdates } from './envFile';
import { describeMachine, planFor } from './plan';

const BOTH: DiscoveredMachine = {
  key: '192.168.1.50',
  label: 'EPSON PX-M791FT',
  address: '192.168.1.50',
  scannerUrl: 'http://192.168.1.50',
  printerIppUrl: 'ipp://192.168.1.50:631/ipp/print',
  services: [],
};

const MINIMAL_ENV = ['API_BASE_URL=https://api.recycle-navi.co.jp/api', 'SCANNER_AGENT_KEY=k', 'AGENT_ENVIRONMENT=production', 'OFFICE_WINDOWS_HOSTNAME=PC', 'SCAN_BACKEND='].join(
  '\n'
);

describe('setup plan', () => {
  it('wires a machine that scans and prints', () => {
    const plan = planFor(BOTH);
    expect(plan.env).toEqual({
      SCAN_BACKEND: 'escl',
      SCANNER_URL: 'http://192.168.1.50',
      PRINT_BACKEND: 'ipp',
      PRINTER_IPP_URL: 'ipp://192.168.1.50:631/ipp/print',
    });
    expect(plan.warnings).toEqual([]);
  });

  /**
   * 🔴 印刷を名乗らない機器に `PRINT_BACKEND=ipp` を残すと、代理は起動時に
   * 「PRINTER_IPP_URL が設定されていません」で**落ちます**（config.ts が必須にしている）。
   * 導入器が作った .env で代理が起動しないのは、いちばん現場を止める形。
   */
  it('falls back to the Windows spooler when the machine does not advertise printing', () => {
    const scanOnly: DiscoveredMachine = { ...BOTH, services: [] };
    delete (scanOnly as { printerIppUrl?: string }).printerIppUrl;

    const plan = planFor(scanOnly);
    expect(plan.env['PRINT_BACKEND']).toBe('windows');
    expect(plan.env['PRINTER_IPP_URL']).toBeUndefined();
    expect(plan.warnings.join()).toContain('PRINT_BACKEND=windows');
  });

  it('falls back to WIA when nothing was found on the network', () => {
    const plan = planFor(undefined);
    expect(plan.env['SCAN_BACKEND']).toBe('wia');
    expect(plan.env['SCANNER_URL']).toBeUndefined();
    expect(plan.warnings.join()).toContain('--wia-list');
  });

  /**
   * 🔴 WIA はネットワークスキャナーでも**利用者ごとの登録**なので、
   * サービス（Session 0）からは通常見えない（手順書 R2）。ここを service にすると
   * 「登録できたのに一生スキャンできない」形になる。
   */
  it('chooses logon for WIA and service for eSCL', () => {
    expect(planFor(undefined).installMode).toBe('logon');
    expect(planFor(BOTH).installMode).toBe('service');
  });

  it('points at the install script that already exists instead of registering itself', () => {
    // 同じ判断（NSSM か タスクか・管理者確認）を 2 か所に置かない
    expect(planFor(BOTH).nextCommands.join('\n')).toContain('install-windows.ps1 -Mode service');
  });

  it('warns when it could only resolve a .local name', () => {
    const byName: DiscoveredMachine = {
      key: 'EPSON1A.local',
      label: 'EPSON PX-M791FT',
      scannerUrl: 'http://EPSON1A.local',
      services: [],
    };
    expect(planFor(byName).warnings.join()).toContain('EPSON1A.local');
  });

  /**
   * いちばん大事な確認: 計画どおり書いた `.env` を<b>本物の config が読めるか</b>。
   * 自分の書式を自分で確かめるだけでは、代理が起動しない .env を平気で吐く。
   */
  it('produces an .env the real parser accepts (eSCL + IPP)', () => {
    const written = applyEnvUpdates(MINIMAL_ENV, planFor(BOTH).env);
    const cfg = buildConfig(parseEnvFile(written), { hostname: () => 'PC', tmpdir: () => '/tmp', platform: () => 'win32' });
    expect(cfg.scanBackend).toBe('escl');
    expect(cfg.scannerUrl).toBe('http://192.168.1.50');
    expect(cfg.printBackend).toBe('ipp');
  });

  it('produces an .env the real parser accepts (WIA + windows spooler)', () => {
    const written = applyEnvUpdates(MINIMAL_ENV, planFor(undefined).env);
    const cfg = buildConfig(parseEnvFile(written), { hostname: () => 'PC', tmpdir: () => '/tmp', platform: () => 'win32' });
    expect(cfg.scanBackend).toBe('wia');
    expect(cfg.printBackend).toBe('windows');
  });

  it('lists a machine in a line a person can read aloud', () => {
    expect(describeMachine(BOTH, 0)).toBe('  1) EPSON PX-M791FT  [192.168.1.50]  読み取り・印刷');
  });
});
