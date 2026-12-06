// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const prefs = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: prefs }));
vi.mock('../i18n/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }));
import { usePageShortcuts } from './usePageShortcuts';
import { CUSTOMER_PRICE_NOTIFY_SHORTCUTS } from '../utils/customerPriceNotifyShortcuts';

const press = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', bubbles: true, cancelable: true }));

afterEach(() => { document.body.innerHTML = ''; vi.resetAllMocks(); });

describe('usePageShortcuts の opts.active（弹窗の中の操作・306③）', () => {
  it('🔴 宿主の弹窗（aria-modal）が出ていても active が true なら効き、false なら効かない', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { stop: 'F7' } });
    document.body.innerHTML = '<div aria-modal="true"></div>';
    const stop = vi.fn();
    let active = true;
    renderHook(() => usePageShortcuts(CUSTOMER_PRICE_NOTIFY_SHORTCUTS, { stop }, { active: () => active }));
    await waitFor(() => expect(prefs.get).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    act(() => { press(); });
    expect(stop).toHaveBeenCalledTimes(1);
    active = false;
    act(() => { press(); });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('active を渡さない画面は従来どおり、弹窗が出ている間は効かない', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { stop: 'F7' } });
    const stop = vi.fn();
    renderHook(() => usePageShortcuts(CUSTOMER_PRICE_NOTIFY_SHORTCUTS, { stop }));
    await waitFor(() => expect(prefs.get).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    act(() => { press(); });
    expect(stop).toHaveBeenCalledTimes(1);
    document.body.innerHTML = '<div aria-modal="true"></div>';
    act(() => { press(); });
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
