// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { companySettingsApi, type ScannerConfiguration } from '../../api/companySettings';
import { useLayoutStore } from '../../stores/useLayoutStore';
import ScannerConfigurationPanel from './ScannerConfigurationPanel';

vi.mock('../../api/companySettings', () => ({
  companySettingsApi: {
    getScannerConfiguration: vi.fn(),
    saveScannerConfiguration: vi.fn(),
  },
}));

const getConfiguration = vi.mocked(companySettingsApi.getScannerConfiguration);
const saveConfiguration = vi.mocked(companySettingsApi.saveScannerConfiguration);

function configuration(overrides: Partial<ScannerConfiguration> = {}): ScannerConfiguration {
  return {
    scanDpi: 300,
    printColorMode: 'color',
    version: 3,
    updatedAt: '2026-09-07T16:00:00',
    agentOnline: true,
    agentStatus: 'READY',
    agentVersion: '1.1.0',
    scannerModel: 'EPSON PX-M791FT',
    remoteConfigSupported: true,
    appliedVersion: 3,
    configError: null,
    ...overrides,
  };
}

describe('ScannerConfigurationPanel', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    useLayoutStore.setState({ locale: 'ja-JP' });
    getConfiguration.mockResolvedValue({ data: configuration() } as never);
    saveConfiguration.mockResolvedValue({
      data: configuration({ scanDpi: 600, printColorMode: 'monochrome', version: 4, appliedVersion: 3 }),
    } as never);
  });

  it('shows saved and actually applied versions separately', async () => {
    render(<ScannerConfigurationPanel />);
    expect(await screen.findByText('機器へ適用済み')).toBeTruthy();
    expect(screen.getByText(/設定 v3/)).toBeTruthy();
    expect(screen.getByText(/適用 v3/)).toBeTruthy();
  });

  it('🔴 代理が離線なら、心跳表に残った機器名を「接続機器」と言わない（10-13 家庭の試験機 MFC-J5630CDW が出ていた）', async () => {
    // 本番の形: 代理は来ていない・Jackson non_null で appliedVersion は欠けて届く
    getConfiguration.mockResolvedValue({ data: { ...configuration({ agentOnline: false, scannerModel: 'Brother MFC-J5630CDW',
      version: 1 }), appliedVersion: undefined } } as never);
    render(<ScannerConfigurationPanel />);
    expect(await screen.findByText(/最後に接続していた機器（現在オフライン）/)).toBeTruthy();
    expect(screen.queryByText((_, el) => el?.tagName === 'P' && !!el.textContent?.startsWith('接続機器'))).toBeNull();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it('代理が在線なら機器名は「接続機器」（「最後に接続していた」とも「まだ一度も」とも言わない）', async () => {
    render(<ScannerConfigurationPanel />);
    expect(await screen.findByText((_, el) => el?.tagName === 'P' && el.textContent === '接続機器：EPSON PX-M791FT')).toBeTruthy();
    expect(screen.queryByText(/最後に接続していた機器|まだ一度も接続されていません/)).toBeNull();
  });

  it('一度も心跳が無い（新しい環境・LEFT JOIN で機器名も版も null）なら「最後に接続していた」と言わない', async () => {
    getConfiguration.mockResolvedValue({ data: { ...configuration({ agentOnline: false, scannerModel: null,
      agentVersion: null, version: 1 }), appliedVersion: undefined } } as never);
    render(<ScannerConfigurationPanel />);
    expect(await screen.findByText(/まだ一度も接続されていません/)).toBeTruthy();
    expect(screen.queryByText(/最後に接続していた機器/)).toBeNull();
  });

  it('saves the two company-managed values and then shows the pending state', async () => {
    render(<ScannerConfigurationPanel />);
    await screen.findByText('機器へ適用済み');

    fireEvent.click(screen.getByRole('radio', { name: '600 dpi' }));
    fireEvent.click(screen.getByRole('radio', { name: '白黒' }));
    fireEvent.click(screen.getByRole('button', { name: '複合機設定を保存' }));

    await waitFor(() => expect(saveConfiguration).toHaveBeenCalledWith({
      scanDpi: 600,
      printColorMode: 'monochrome',
    }));
    expect(await screen.findByText('機器の適用待ち')).toBeTruthy();
  });

  it('warns when a changed configuration is waiting for an old agent upgrade', async () => {
    getConfiguration.mockResolvedValue({
      data: configuration({ version: 2, remoteConfigSupported: false, appliedVersion: null }),
    } as never);
    render(<ScannerConfigurationPanel />);

    expect(await screen.findByText('アプリの更新が必要')).toBeTruthy();
    expect(screen.getByText(/更新が完了するまで新しい読取依頼は配られません/)).toBeTruthy();
  });

  it('keeps company settings usable when this independent panel cannot load', async () => {
    getConfiguration.mockRejectedValue(new Error('offline'));
    render(<ScannerConfigurationPanel />);

    expect((await screen.findByRole('alert')).textContent).toContain('会社情報の編集は続けられます');
    expect(screen.getByRole('button', { name: '再読み込み' })).toBeTruthy();
  });
});
