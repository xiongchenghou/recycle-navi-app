// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';

vi.mock('../api/payLater', () => ({ payLaterApi: {
  bySlipNo: vi.fn().mockResolvedValue({ data: { slipId: 501, slipNo: 100231, amount: 75770, status: 'WAITING', slipType: 'PURCHASE', slipStatus: 'PRINTED', dueDate: '2026-10-20' } }),
  pay: vi.fn(),
} }));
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
import SlipForm from './SlipForm';

import { screen } from '@testing-library/react';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
const tab = () => store().tabs.find(t => t.id === tabId)!;
function worksheet(isActive = true) {
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={isActive} />);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  store().updateTabFields(tabId, {
    customerName: '山田商店', customerId: 7, plateNo: '1234', slipType: 'PURCHASE', paymentMethod: 'CASH',
    savedSlipId: 501, savedSlipNo: 100231, slipStatus: 'PRINTED', totalAmount: 75770,
  });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const openLedger = () => {
  const button = Array.from(document.querySelectorAll('button')).find(b => /出納帳|記入/.test(b.textContent ?? '') && b.className.includes('amber'));
  expect(button, '「記入」ボタンが見えている前提').toBeTruthy();
  act(() => { fireEvent.click(button!); });
};

describe('確認ダイアログは本標签だけを覆う（Q-20261008-10）', () => {
  it('🔴 出納帳記入の確認は fixed ではなく absolute（標签栏を覆わない）で、本標签の根の中にある', () => {
    const { container } = worksheet();
    openLedger();
    const dialog = screen.getByRole('dialog');
    const overlay = dialog.parentElement!;
    expect(overlay.className).toContain('absolute');
    expect(overlay.className).not.toContain('fixed');
    expect(container.querySelector('[data-order-id]')!.contains(overlay)).toBe(true);
    expect(container.querySelector('[data-order-id]')!.className).toContain('relative');
  });

  it('🔴 「あとで」で閉じても待ちは残り（pendingConfirm=ledger）、小標の合図で開き直せる', () => {
    worksheet();
    openLedger();
    expect(tab().pendingConfirm).toBe('ledger');
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tab().pendingConfirm).toBe('ledger');
    act(() => { store().requestConfirmReopen(tabId); });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('🔴 見えていない標签（isActive=false）には確認が出ない・キーも奪わない。戻ると同じ確認が戻る', () => {
    const { rerender } = worksheet(true);
    openLedger();
    expect(screen.getByRole('dialog')).toBeTruthy();
    rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(tab().pendingConfirm).toBe('ledger');
    rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('記入が成立した伝票には待ちを残さない', () => {
    worksheet();
    openLedger();
    act(() => { store().setSlipStatus(tabId, 'LEDGER_CONFIRMED'); });
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(tab().pendingConfirm).toBeUndefined();
  });

  it('🔴 後日払いの支払框も本標签だけを覆い（absolute）、Esc で閉じる', async () => {
    store().updateTabFields(tabId, { paymentMethod: 'PAY_LATER' });
    const { container } = worksheet();
    await act(async () => { fireEvent.click(screen.getByTestId('pay-later-open')); });
    const dialog = screen.getByRole('dialog');
    expect(dialog.parentElement!.className).toContain('absolute');
    expect(dialog.parentElement!.className).not.toContain('fixed');
    expect(container.querySelector('[data-order-id]')!.contains(dialog.parentElement!)).toBe(true);
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tab().pendingConfirm).toBeUndefined();
  });
});
