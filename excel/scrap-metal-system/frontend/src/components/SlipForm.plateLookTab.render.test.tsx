// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
vi.mock('../api/offSlipCharges', () => ({
  offSlipChargeApi: { gomi: () => new Promise(() => {}), forSlip: () => new Promise(() => {}) },
}));
const close = vi.fn();
const hide = vi.fn();
const restore = vi.fn();
const lookHandle = { available: true, open: true, look: null, busy: false, images: {}, start: vi.fn(), stop: vi.fn(), close, hide, restore };
vi.mock('../hooks/usePlateLook', () => ({ usePlateLook: () => lookHandle }));
const windowProps: { canWrite?: boolean }[] = [];
vi.mock('./PlateLookWindow', () => ({
  PlateLookButton: () => null,
  PlateLookWindow: (p: { canWrite: boolean }) => { windowProps.push(p); return null; },
}));
import SlipForm from './SlipForm';

/**
 * 「看车牌」の小窓は document.body へ浮くので、hidden になった伝票の小窓も見えてしまう（Codex #1899 P2・A の変異検査 11-28）。
 * 本物の SlipForm を描いて「伝票が後ろへ回ったら隠す」「後ろの伝票では填入を押せない」を固定する。
 * 隠すだけで答えは捨てない・戻ったら出し直す（大王 2026-12-05「切回来…就消失了」）。
 */
const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
  close.mockClear();
  hide.mockClear();
  restore.mockClear();
  windowProps.length = 0;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const form = (isActive: boolean) => <SlipForm tabId={tabId} products={[]} operators={[]} isActive={isActive} />;

describe('看车牌の小窓と伝票の切替（SlipForm の配線）', () => {
  it('🔴 前に居る伝票では隠さず・書ける・残した答えを出し直す', async () => {
    render(form(true));
    await act(async () => { await Promise.resolve(); });
    expect(close).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
    expect(restore, '開単頁へ戻ったとき、このタブで読んだ答えを出す').toHaveBeenCalled();
    expect(windowProps.at(-1)?.canWrite).toBe(true);
  });

  it('🔴 別の伝票へ移ったら小窓を隠す（答えは捨てない＝close しない）・後ろの伝票では填入を押せない・戻ったら出し直す', async () => {
    const { rerender } = render(form(true));
    await act(async () => { await Promise.resolve(); });
    restore.mockClear();
    rerender(form(false));
    await act(async () => { await Promise.resolve(); });
    expect(hide, '後ろへ回ったら隠す').toHaveBeenCalled();
    expect(close, '答えを捨てない').not.toHaveBeenCalled();
    expect(windowProps.at(-1)?.canWrite, '後ろの伝票へは書けない').toBe(false);
    rerender(form(true));
    await act(async () => { await Promise.resolve(); });
    expect(restore, '戻ったら出し直す').toHaveBeenCalled();
  });
});
