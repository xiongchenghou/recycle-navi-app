// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StoreAgentSettingsPage from './StoreAgentSettingsPage';
import { storeAgentApi } from '../api/storeAgents';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 設定 → 店舗アプリ（V212〔仮番〕・大王 2026-11-11）。
 *
 * <ul>
 *   <li>モジュールの札（この PC で動作中／待機中／使わない）は後端の租約どおり</li>
 *   <li>🔴 暗証番号は「設定済み」だけ。入れた値は送ったら入力欄からも消える</li>
 *   <li>出した 6 桁は浮き層（Modal）に出る —— 一覧を押し下げない（裁定 111）</li>
 *   <li>入切を変えたら、その行だけ保存できる（後端へ送る形は utils の純関数）</li>
 * </ul>
 */
vi.mock('../api/storeAgents', () => ({
  storeAgentApi: {
    overview: vi.fn(),
    registerCode: vi.fn(),
    moveCode: vi.fn(),
    cancelCode: vi.fn(),
    saveModules: vi.fn(),
    setSecret: vi.fn(),
    copyFrom: vi.fn(),
    revoke: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const overview = {
  secretKeyConfigured: true,
  heartbeatSeconds: 15,
  terminals: [
    {
      id: 't1',
      name: '事務所 PC',
      status: 'ACTIVE',
      online: true,
      agentVersion: '1.0.0',
      lastSeenAt: '2026-11-12T10:00:00',
      modules: { PRINT_SCAN: { enabled: true, settings: { windowsPrinterName: 'EPSON' } }, SCALE: { enabled: true, settings: {} } },
      leasedModules: ['PRINT_SCAN'],
      secretsSet: { CAMERA: ['nvrPassword'] },
    },
  ],
  openCodes: [],
};

beforeEach(() => {
  vi.mocked(storeAgentApi.overview).mockResolvedValue(overview as never);
  vi.mocked(storeAgentApi.setSecret).mockResolvedValue({ data: undefined } as never);
  vi.mocked(storeAgentApi.saveModules).mockResolvedValue({ data: undefined } as never);
  vi.mocked(storeAgentApi.registerCode).mockResolvedValue(
    { id: 'c1', purpose: 'STORE', kind: 'REGISTER', code: '482913', expiresAt: '2026-11-12T10:10:00' } as never);
  useAuthStore.setState({ operatorId: 1, role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage() {
  return render(<MemoryRouter><StoreAgentSettingsPage /></MemoryRouter>);
}

describe('StoreAgentSettingsPage（設定 → 店舗アプリ）', () => {
  it('札: 租約を持つ印刷は「この PC で動作中」、持たない秤は「待機中」、切ったカメラは「使わない」', async () => {
    renderPage();
    const print = await screen.findByTestId('store-module-PRINT_SCAN');
    expect(within(print).getByText('この PC で動作中')).toBeTruthy();
    expect(within(screen.getByTestId('store-module-SCALE')).getByText('待機中')).toBeTruthy();
    expect(within(screen.getByTestId('store-module-CAMERA')).getByText('使わない')).toBeTruthy();
    expect(screen.getByText('接続中')).toBeTruthy();
  });

  it('🔴 暗証番号は「設定済み」だけ。保存した値は入力欄から消える', async () => {
    renderPage();
    const camera = await screen.findByTestId('store-module-CAMERA');
    expect(within(camera).getByText(/録画機の暗証番号（設定済み）/)).toBeTruthy();
    const input = camera.querySelector('input[type="password"]') as HTMLInputElement;
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { value: 'new-secret' } });
    fireEvent.click(within(camera).getAllByText('保存')[0]);
    await waitFor(() => expect(storeAgentApi.setSecret).toHaveBeenCalledWith('t1', 'CAMERA', 'nvrPassword', 'new-secret'));
    await waitFor(() => expect(input.value).toBe(''));
    expect(document.body.textContent).not.toContain('new-secret');
  });

  it('🔴 今の鍵で読めない暗証番号は見出しのその場で「読めません・入れ直してください」（行を足さない・入れ直せる）', async () => {
    const t1 = { ...overview.terminals[0], secretsUnreadable: { CAMERA: ['nvrPassword'] } };
    vi.mocked(storeAgentApi.overview).mockResolvedValue({ ...overview, terminals: [t1] } as never);
    renderPage();
    const camera = await screen.findByTestId('store-module-CAMERA');
    expect(within(camera).getByText(/録画機の暗証番号（読めません・入れ直してください）/)).toBeTruthy();
    expect(within(camera).queryByText(/録画機の暗証番号（設定済み）/)).toBeNull();
    // 111: 読めるときと同じ数の子（見出しの字だけ替わる）
    cleanup();
    vi.mocked(storeAgentApi.overview).mockResolvedValue(overview as never);
    renderPage();
    const okCount = (await screen.findByTestId('store-module-CAMERA')).querySelectorAll('*').length;
    cleanup();
    vi.mocked(storeAgentApi.overview).mockResolvedValue({ ...overview, terminals: [t1] } as never);
    renderPage();
    const broken = await screen.findByTestId('store-module-CAMERA');
    expect(broken.querySelectorAll('*').length).toBe(okCount);
    const input = broken.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'again' } });
    fireEvent.click(within(broken).getAllByText('保存')[0]);
    await waitFor(() => expect(storeAgentApi.setSecret).toHaveBeenCalledWith('t1', 'CAMERA', 'nvrPassword', 'again'));
  });

  it('6 桁は浮き層に出て、一覧はそのまま（閉じると二度と出ない）', async () => {
    renderPage();
    await screen.findByTestId('store-agent-list');
    fireEvent.click(screen.getByText('＋ この PC を追加'));
    const modal = await screen.findByTestId('store-agent-issued-code');
    expect(within(modal).getByText('482913')).toBeTruthy();
    expect(screen.getByTestId('store-agent-list')).toBeTruthy();
    fireEvent.click(within(modal).getByText('閉じる'));
    await waitFor(() => expect(screen.queryByText('482913')).toBeNull());
  });

  it('入切を変えると保存でき、送る形は全モジュール揃い・空の設定は落ちる', async () => {
    renderPage();
    const camera = await screen.findByTestId('store-module-CAMERA');
    const save = screen.getByText('設定を保存').closest('button') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(camera.querySelector('input[type="checkbox"]') as HTMLInputElement);
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(storeAgentApi.saveModules).toHaveBeenCalledTimes(1));
    const [, modules] = vi.mocked(storeAgentApi.saveModules).mock.calls[0];
    expect(Object.keys(modules)).toEqual(['PRINT_SCAN', 'YARD', 'CAMERA', 'SCALE']);
    expect(modules.CAMERA).toEqual({ enabled: true, settings: {} });
    expect(modules.PRINT_SCAN).toEqual({ enabled: true, settings: { windowsPrinterName: 'EPSON' } });
  });
});
