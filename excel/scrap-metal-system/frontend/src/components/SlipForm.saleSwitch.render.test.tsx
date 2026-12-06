// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Product, SlipFormItem } from '../types';

const layout = vi.hoisted(() => ({ mobile: false }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => layout.mobile }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onSelect }: { onSelect: (c: unknown) => void }) =>
  <button data-testid="pick-buyer" onClick={() => onSelect({ id: 22, name: '合成買手', isSalesPartner: true, hasSales: true })}>pick</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  layout.mobile = false;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const iron = { id: 7, name: '鉄くず', unitPrice: 43, category: '鉄類', dustRate: 5, saleDeductionRate: 1, defaultWeightDeduction: 10 } as Product;

/** 買取で品目を選んだ後の行（7590kg・5%・固定控除 10kg） */
function seedBoughtRow(extra: Partial<SlipFormItem> = {}) {
  store().updateTabItem(tabId, 0, {
    productId: 7, productName: '鉄くず', grossWeight: '8800', emptyWeight: '1210', unitPrice: '43',
    dustRate: '5', weightDeduction: '10', autoWeightDeduction: '10', saleDeductionRate: '', ...extra,
  });
}

function clickType(container: HTMLElement, type: 'PURCHASE' | 'SALE') {
  fireEvent.click(container.querySelector(`button[data-slip-type="${type}"]`)!);
}

/** 🔴 裁定 124: 明細の後で区分を切り替えても、売りに買取の 5%・固定控除を残さない（選品の経路だけ守られていた） */
describe('取引区分の切替で行の控除を当て直す（裁定 124）', () => {
  beforeEach(() => {
    vi.mocked(toast.warning).mockClear();
    useLayoutStore.setState({ skipSlipTypeSwitchConfirm: true });
    // 描画後の closeAllTabs は受付の解放待ちで早退し前のタブが残る。行の状態を持ち越さないよう毎回新しいタブで始める
    store().addTab();
    tabId = store().activeTabId;
  });

  it('買取→販売: 5% と固定控除が外れ、売りの控除 80kg で正味と金額を計算し直す（手で打った単価はそのまま）', () => {
    seedBoughtRow({ unitPrice: '60' });
    expect(store().getTab(tabId)!.items[0].netWeight).toBe('7200.5'); // 7590 − 379.5 − 10
    const { container } = render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    clickType(container, 'SALE');
    const row = store().getTab(tabId)!.items[0];
    expect(store().getTab(tabId)!.slipType).toBe('SALE');
    expect(row).toMatchObject({ dustRate: '', dustDeduction: '', saleDeductionRate: '1', weightDeduction: '80', netWeight: '7510' });
    expect(row.unitPrice).toBe('60');
    expect(row.amount).toBe(String(7510 * 60));
  });

  it('切替の後で重量を直すと売りの控除が付いてくる', () => {
    seedBoughtRow();
    const { container } = render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    clickType(container, 'SALE');
    store().updateTabItem(tabId, 0, { grossWeight: '8010' }); // 6800→68→70
    expect(store().getTab(tabId)!.items[0]).toMatchObject({ weightDeduction: '70', netWeight: '6730' });
  });

  it('手で直した重量引は残る', () => {
    seedBoughtRow({ weightDeduction: '12', weightDeductionEdited: true });
    const { container } = render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    clickType(container, 'SALE');
    expect(store().getTab(tabId)!.items[0]).toMatchObject({ dustRate: '', weightDeduction: '12', netWeight: '7578' });
  });

  it('販売から買取へ戻すと 5% と固定控除が戻る', () => {
    seedBoughtRow();
    const { container } = render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    clickType(container, 'SALE');
    clickType(container, 'PURCHASE');
    expect(store().getTab(tabId)!.items[0]).toMatchObject({ dustRate: '5', saleDeductionRate: '', weightDeduction: '10', netWeight: '7200.5' });
  });

  it('客の食い違いの一言についた切替でも同じように当て直す', async () => {
    seedBoughtRow();
    render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    fireEvent.click(screen.getAllByTestId('pick-buyer')[0]);
    const call = await waitFor(() => {
      const found = vi.mocked(toast.warning).mock.calls.find(c => (c[1] as { id?: string } | undefined)?.id === 'slip-type-auto');
      expect(found).toBeTruthy();
      return found!;
    });
    act(() => { (call[1] as unknown as { action: { onClick: () => void } }).action.onClick(); });
    expect(store().getTab(tabId)!.slipType).toBe('SALE');
    expect(store().getTab(tabId)!.items[0]).toMatchObject({ dustRate: '', saleDeductionRate: '1', weightDeduction: '80', netWeight: '7510' });
  });

  it('確認を挟むときは確定するまで行を変えない', () => {
    useLayoutStore.setState({ skipSlipTypeSwitchConfirm: false });
    seedBoughtRow();
    const { container } = render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    clickType(container, 'SALE');
    expect(store().getTab(tabId)!.slipType).not.toBe('SALE');
    expect(store().getTab(tabId)!.items[0].dustRate).toBe('5');
  });
});

/**
 * 客を選んだ後の「填充」の 700ms の計時は、画面を閉じたら止める。
 * 止めないと試験が終わって環境を片付けた後に発火し `window is not defined` で CI の shard を赤くする（#1622 の shard 3/4・2026-11-13）。
 */
describe('客の填充の計時は閉じたら止める', () => {
  it('客を選んでから 700ms 以内に閉じると、その計時を消す', async () => {
    store().addTab();
    tabId = store().activeTabId;
    const setSpy = vi.spyOn(window, 'setTimeout');
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    const { unmount } = render(<SlipForm tabId={tabId} products={[iron]} operators={[]} isActive />);
    fireEvent.click(screen.getAllByTestId('pick-buyer')[0]);
    const idx = await waitFor(() => {
      const i = setSpy.mock.calls.findIndex((c) => c[1] === 700);
      expect(i).toBeGreaterThanOrEqual(0);
      return i;
    });
    const timerId = setSpy.mock.results[idx].value as number;
    clearSpy.mockClear();
    unmount();
    expect(clearSpy).toHaveBeenCalledWith(timerId);
  });
});
