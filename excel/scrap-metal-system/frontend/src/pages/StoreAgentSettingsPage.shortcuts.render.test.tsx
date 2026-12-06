// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StoreAgentSettingsPage from './StoreAgentSettingsPage';
import { storeAgentApi } from '../api/storeAgents';
import { uiPrefsApi } from '../api/uiPrefs';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 設定 → 店舗アプリの快捷键（裁定 234〔仮番〕・設定類の画面に共通の仕組み）。
 *
 * <ul>
 *   <li>既定のキーは無い。「⌨ ショートカット」で本人が録り、その場で保存（未設定は false）</li>
 *   <li>録ったキーを押すと、その操作が動く（ここでは「＋ この PC を追加」→ 6 桁の窓）</li>
 *   <li>窓（aria-modal）が出ている間は効かない</li>
 *   <li>1 台ごとの操作は、PC が 2 台以上で焦点が無ければ何もしない（黙って別の PC に効かせない）</li>
 * </ul>
 */
vi.mock('../api/storeAgents', () => ({
  storeAgentApi: {
    overview: vi.fn(), registerCode: vi.fn(), moveCode: vi.fn(), cancelCode: vi.fn(),
    saveModules: vi.fn(), setSecret: vi.fn(), copyFrom: vi.fn(), revoke: vi.fn(),
  },
}));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn(), put: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const row = (id: string, name: string) => ({ id, name, status: 'ACTIVE', online: true, modules: {}, leasedModules: [] });

beforeEach(() => {
  vi.mocked(storeAgentApi.overview).mockResolvedValue(
    { secretKeyConfigured: true, heartbeatSeconds: 15, terminals: [row('t1', '事務所 PC'), row('t2', '予備 PC')], openCodes: [] } as never);
  vi.mocked(storeAgentApi.registerCode).mockResolvedValue(
    { id: 'c1', purpose: 'STORE', kind: 'REGISTER', code: '551177', expiresAt: '2026-11-12T10:10:00' } as never);
  vi.mocked(uiPrefsApi.get).mockResolvedValue(null);
  vi.mocked(uiPrefsApi.put).mockResolvedValue({ data: { updatedAt: '' } } as never);
  useAuthStore.setState({ operatorId: 1, role: 'ADMIN' });
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const press = (target: Window | Element, key: string, mods: { ctrlKey?: boolean; code?: string } = {}) =>
  fireEvent.keyDown(target, { key, code: mods.code ?? key, ctrlKey: !!mods.ctrlKey, altKey: false, shiftKey: false, metaKey: false });

describe('StoreAgentSettingsPage の快捷键', () => {
  it('既定は未設定。録って保存し、窓を閉じた後にそのキーで「＋ この PC を追加」が動く', async () => {
    render(<MemoryRouter><StoreAgentSettingsPage /></MemoryRouter>);
    await screen.findByTestId('store-agent-list');
    press(window, 'F7');
    expect(storeAgentApi.registerCode).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('⌨ ショートカット'));
    const dialog = await screen.findByTestId('page-shortcut-settings');
    const rec = within(dialog).getByTestId('page-shortcut-rec-add');
    expect(rec.textContent).toBe('未設定');
    fireEvent.click(rec);
    press(rec, 'F7');
    await waitFor(() => expect(uiPrefsApi.put).toHaveBeenCalledWith('storeAgents.shortcuts',
      { version: 1, bindings: { add: 'F7', save: false, move: false, copy: false, revoke: false } }));
    // 窓が出ている間は効かない
    press(window, 'F7');
    expect(storeAgentApi.registerCode).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector('.system-modal__close') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByTestId('page-shortcut-settings')).toBeNull());
    press(window, 'F7');
    await waitFor(() => expect(storeAgentApi.registerCode).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('551177')).toBeTruthy();
  });

  it('録れないキー（修飾なしの字・Ctrl+C・Ctrl+W）は録らず保存もしない。理由はその場の 1 行で言う', async () => {
    render(<MemoryRouter><StoreAgentSettingsPage /></MemoryRouter>);
    await screen.findByTestId('store-agent-list');
    fireEvent.click(screen.getByText('⌨ ショートカット'));
    const dialog = await screen.findByTestId('page-shortcut-settings');
    const rec = within(dialog).getByTestId('page-shortcut-rec-add');
    fireEvent.click(rec);
    press(rec, 'k', { code: 'KeyK' });
    expect(within(dialog).getByTestId('page-shortcut-note').textContent).not.toBe('');
    press(rec, 'c', { code: 'KeyC', ctrlKey: true });
    press(rec, 'w', { code: 'KeyW', ctrlKey: true });
    await Promise.resolve();
    expect(uiPrefsApi.put).not.toHaveBeenCalled();
    // まだ録っている最中 —— 録れるキーを押せばそれが入る（上の 3 つが黙って捨てられたのではない証拠）
    press(rec, 'F7');
    await waitFor(() => expect(uiPrefsApi.put).toHaveBeenCalledTimes(1));
    expect(uiPrefsApi.put).toHaveBeenCalledWith('storeAgents.shortcuts',
      { version: 1, bindings: { add: 'F7', save: false, move: false, copy: false, revoke: false } });
  });

  it('🔴 1 台ごとの操作は焦点のある札の PC に効く: 2 枚目に焦点 →「移す」も「停止」も 2 台目', async () => {
    vi.mocked(uiPrefsApi.get).mockResolvedValue({ bindings: { move: 'F6', revoke: 'F4' } });
    vi.mocked(storeAgentApi.moveCode).mockResolvedValue(
      { id: 'c2', purpose: 'STORE', kind: 'REKEY', code: '660022', expiresAt: '2026-11-12T10:10:00' } as never);
    vi.mocked(storeAgentApi.revoke).mockResolvedValue({ data: undefined } as never);
    render(<MemoryRouter><StoreAgentSettingsPage /></MemoryRouter>);
    await screen.findByTestId('store-agent-list');
    await waitFor(() => expect(uiPrefsApi.get).toHaveBeenCalled());
    const second = document.querySelector('[data-store-agent-id="t2"]') as HTMLElement;
    (second.querySelector('button') as HTMLButtonElement).focus();
    press(window, 'F6');
    await waitFor(() => expect(storeAgentApi.moveCode).toHaveBeenCalledWith('t2'));
    expect(storeAgentApi.moveCode).not.toHaveBeenCalledWith('t1');
    fireEvent.click(document.querySelector('.system-modal__close') as HTMLButtonElement);
    await waitFor(() => expect(screen.queryByText('660022')).toBeNull());

    (second.querySelector('button') as HTMLButtonElement).focus();
    press(window, 'F4');
    expect(await screen.findByText(/予備 PC を停止しますか/)).toBeTruthy();
    fireEvent.click(screen.getByText('停止する'));
    await waitFor(() => expect(storeAgentApi.revoke).toHaveBeenCalledWith('t2'));
    expect(storeAgentApi.revoke).not.toHaveBeenCalledWith('t1');
  });

  it('1 台ごとの操作: 2 台あって焦点が無ければ何もしない', async () => {
    vi.mocked(uiPrefsApi.get).mockResolvedValue({ bindings: { move: 'F6' } });
    render(<MemoryRouter><StoreAgentSettingsPage /></MemoryRouter>);
    await screen.findByTestId('store-agent-list');
    await waitFor(() => expect(uiPrefsApi.get).toHaveBeenCalled());
    press(window, 'F6');
    await Promise.resolve();
    expect(storeAgentApi.moveCode).not.toHaveBeenCalled();
  });
});
