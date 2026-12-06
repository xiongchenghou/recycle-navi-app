// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useYardArrivalStore } from '../hooks/useYardArrivals';
import { emitYardScalePress } from '../utils/yardScale';
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
// 秤の帯は秤 ON の店でだけ釦の席を描く。ここでは席だけ描く（釦の配線を見るため）
vi.mock('./ScaleEntryLayer', () => ({ default: (p: { lookSlot?: React.ReactNode }) => <>{p.lookSlot}</> }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
vi.mock('../api/offSlipCharges', () => ({
  offSlipChargeApi: { gomi: () => new Promise(() => {}), forSlip: () => new Promise(() => {}) },
}));
const close = vi.fn();
const lookHandle = { available: true, open: false, look: null, busy: false, images: {}, start: vi.fn(), stop: vi.fn(), close, hide: vi.fn(), restore: vi.fn() };
vi.mock('../hooks/usePlateLook', () => ({ usePlateLook: () => lookHandle }));
const windowProps: { canWrite?: boolean }[] = [];
vi.mock('./PlateLookWindow', () => ({
  PlateLookButton: (p: { disabled: boolean; buttonRef?: React.Ref<HTMLButtonElement> }) => <button data-testid="plate-look-btn" ref={p.buttonRef} disabled={p.disabled} />,
  PlateLookWindow: (p: { canWrite: boolean }) => { windowProps.push(p); return null; },
}));
import SlipForm from './SlipForm';

/**
 * F8／F9 で大秤の重さを取った瞬間、車号が空なら「看车牌」も押す（大王 2026-11-30 問答卡「弹小窗等店员点填入（推荐）」）。
 * 本物の SlipForm を描いて、合図 → start が呼ばれる配線を固定する（書くのは小窓の「填入」だけ＝ここでは start 以外を呼ばない）。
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
  useYardArrivalStore.setState({ snapshot: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  lookHandle.start.mockClear();
  lookHandle.open = false;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const form = (isActive = true) => <SlipForm tabId={tabId} products={[]} operators={[]} isActive={isActive} />;
const press = async (id = tabId) => { await act(async () => { emitYardScalePress(id, 'gross'); await Promise.resolve(); }); };

describe('F8／F9 → 看车牌（SlipForm の配線）', () => {
  it('🔴 車号が空 → 看车牌を押す（小窓が出る）', async () => {
    const { getByTestId } = render(form());
    await act(async () => { await Promise.resolve(); });
    expect(getByTestId('plate-look-btn'), '釦が描かれている（陽性対照）').toBeTruthy();
    await press();
    expect(lookHandle.start).toHaveBeenCalledTimes(1);
  });

  it('車号が入っている → 押さない', async () => {
    render(form());
    await act(async () => { store().updateTabFields(tabId, { plateNo: '1234' }); await Promise.resolve(); });
    await press();
    expect(lookHandle.start).not.toHaveBeenCalled();
  });

  it('別の伝票の合図・後ろの伝票 → 押さない', async () => {
    const { rerender } = render(form());
    await act(async () => { await Promise.resolve(); });
    await press('other-tab');
    expect(lookHandle.start).not.toHaveBeenCalled();
    rerender(form(false));
    await act(async () => { await Promise.resolve(); });
    await press();
    expect(lookHandle.start).not.toHaveBeenCalled();
  });

  it('来車の自動読み取りが入っている → 押さない（二重に撮らない）', async () => {
    render(form());
    await act(async () => {
      useYardArrivalStore.setState({ snapshot: { enabled: true } as never });
      await Promise.resolve();
    });
    await press();
    expect(lookHandle.start).not.toHaveBeenCalled();
  });
});
