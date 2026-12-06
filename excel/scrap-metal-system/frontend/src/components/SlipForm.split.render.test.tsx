// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
const slipCreate = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
const fetchPlan = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, update: slipCreate, salePriceReferences: vi.fn().mockResolvedValue({ data: [] }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slipContinuation', () => ({ fetchContinuationPlan: fetchPlan }));
vi.mock('../api/counter', async importOriginal => ({ ...await importOriginal<typeof import('../api/counter')>(), listCounterSessionsByTab: async () => [] }));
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
const store = () => useSlipTabStore.getState();
let tabId: string;
const tab = () => store().getTab(tabId)!;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
  store().resetTabToNew(tabId);
  slipCreate.mockClear();
  fetchPlan.mockClear();
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const fill = () => {
  store().updateTabFields(tabId, { plateNo: '1234', customerName: '試験' });
  store().updateTabItem(tabId, 0, { productName: '鉄', grossWeight: '1000', unitPrice: '50' });
};

describe('開単の ✂ 伝票を分ける（分け台）', () => {
  it('🔴 押すと分け台が開き、確定までは表を変えない・確定で表は見せるだけ（inert）・釦は「分けた N 枚」', async () => {
    fill();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const btn = view.getByTestId('slip-split-toggle') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(view.queryByTestId('slip-split-board')).toBeNull();
    fireEvent.click(btn);
    expect(view.getByTestId('slip-split-board')).toBeTruthy();
    const table = view.container.querySelector('.entry-form__table-scroll')!;
    expect(table.className).not.toContain('hidden');
    // 格を選んで PC の鍵盤で正味 400 → Enter
    fireEvent.click(view.getByTestId('slip-split-cell-0-1'));
    for (const key of ['4', '0', '0', 'Enter']) fireEvent.keyDown(window, { key });
    expect(tab().split).toBeUndefined();
    fireEvent.click(view.getByTestId('slip-split-confirm'));
    expect(view.queryByTestId('slip-split-board')).toBeNull();
    // 受付を確かめてから行が動く（署名の後なら開き直す・slipSplitReturn）
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(tab().split).toBeDefined();
    expect(tab().items.filter(it => it.productName).map(it => it.grossWeight)).toEqual(['600', '400']);
    expect(table.hasAttribute('inert')).toBe(true);
    expect(btn.textContent).toBe('✂ 分けた 2 枚');
    // 開き直して「元に戻す」
    fireEvent.click(btn);
    fireEvent.click(view.getByTestId('slip-split-revert'));
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(tab().split).toBeUndefined();
    expect(table.hasAttribute('inert')).toBe(false);
  });

  it('Esc は格の入力だけやめ、窓は閉じない。もう一度の Esc で窓を閉じる（表は変えない）', () => {
    fill();
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    fireEvent.click(view.getByTestId('slip-split-toggle'));
    fireEvent.click(view.getByTestId('slip-split-cell-0-1'));
    fireEvent.keyDown(window, { key: '5' });
    expect(view.getByTestId('slip-split-pad-value').textContent).toBe('5kg');
    // 本物の鍵盤と同じく窓の中の要素から出す（window の capture → document の Modal へ届く道を通す）
    fireEvent.keyDown(view.getByTestId('slip-split-board'), { key: 'Escape' });
    expect(view.getByTestId('slip-split-board')).toBeTruthy();
    expect(view.getByTestId('slip-split-pad-value').textContent).not.toBe('5kg');
    fireEvent.keyDown(view.getByTestId('slip-split-board'), { key: 'Escape' });
    expect(view.queryByTestId('slip-split-board')).toBeNull();
    expect(tab().split).toBeUndefined();
  });

  it('販売・重さなしは押せず、理由を title に出す', () => {
    const view = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const btn = view.getByTestId('slip-split-toggle') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe('重さの入った行がありません');
    act(() => { fill(); store().updateTabFields(tabId, { slipType: 'SALE' }); });
    expect(btn.disabled).toBe(true);
  });

  it('🔴 移し過ぎのままの保存は止めて赤で言う（後端へ送らない）', async () => {
    fill();
    store().applyTabSplit(tabId, { parties: ['SAME', 'SAME', 'SAME'], moves: tab().items.map((_, i) => (i === 0 ? [600, 600] : [0, 0])) });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(tab().hasError).toBe(true);
    expect(tab().errorMessage).toContain('分ける重さが元の重さを超えています。「✂ 伝票を分ける」を開いて、分ける重さを減らしてください');
    expect(slipCreate).not.toHaveBeenCalled();
    expect(fetchPlan).not.toHaveBeenCalled();
  });
});
