// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { emptySlipFormItem, type SlipTabState } from '../types';

const slipUpdate = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { update: slipUpdate, create: vi.fn(),
  executeActions: vi.fn(), salePriceReferences: vi.fn().mockResolvedValue({ data: [] }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn().mockResolvedValue({ data: { id: 77, name: '車牌クリア確認', plateNo: '3300' } }),
  search: vi.fn().mockResolvedValue({ data: [] }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  create: vi.fn(), update: vi.fn(),
  updatePlateDetails: vi.fn().mockResolvedValue({ data: { id: 77, name: '車牌クリア確認' } }),
  listSalesPartners: vi.fn().mockResolvedValue({ data: [] }),
}));
vi.mock('../api/customers', () => ({ customerApi }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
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
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import SlipForm from './SlipForm';
import { toast } from 'sonner';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab, ...patch } : tab) });
}
function savedSlipTab(plate: { region: string; cls: string; kana: string }) {
  patchTab({
    savedSlipId: 8801, savedSlipNo: 90801, savedSlipVersion: 3,
    customerId: 77, customerName: '車牌クリア確認', plateNo: '3300',
    slipType: 'PURCHASE', slipStatus: 'SAVED', isDirty: true, saving: false,
    pendingPlateRegion: plate.region, pendingPlateClass: plate.cls, pendingPlateKana: plate.kana,
    items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100',
      netWeight: '100', unitPrice: '30', amount: '3000' }],
  });
}
async function saveViaToolbar() {
  const save = document.querySelector<HTMLButtonElement>('button.entry-form__save')!;
  expect(save.disabled).toBe(false);
  await act(async () => { save.click(); await vi.advanceTimersByTimeAsync(300); });
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  slipUpdate.mockReset();
  slipUpdate.mockResolvedValue({ data: { id: 8801, slipNo: 90801, version: 4, slipType: 'PURCHASE',
    paymentMethod: 'CASH', items: [], totalAmount: 3000, taxAmount: 273 } });
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('販売の整単税別を実際の開単画面で操作する（2026-10-05・行ごとの抜/込は撤去）', () => {
  /** 旧画面で作られた混在単（税抜 44,000＋税込 550）。 */
  function sale(items?: SlipTabState['items'], totals = { totalAmount: 48950, taxAmount: 4450 }) {
    savedSlipTab({ region: '', cls: '', kana: '' });
    patchTab({ slipType: 'SALE', taxRate: 10, customerName: '販売テスト', items: items ?? [
      { ...emptySlipFormItem(), productName: '鉄', grossWeight: '1000', netWeight: '1000', unitPrice: '44', amount: '44000' },
      { ...emptySlipFormItem(), productName: '銅', grossWeight: '1', netWeight: '1', unitPrice: '550', amount: '550', priceTaxMode: 'INCL' },
    ], ...totals });
    return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  }
  const current = () => store().tabs.find(tab => tab.id === tabId)!;
  const toggle = () => within(document.querySelector<HTMLElement>('[data-sale-whole-tax]')!);
  const uniform = (mode: 'EXCL' | 'INCL', n = 2) => Array.from({ length: n }, (_, i) => ({ ...emptySlipFormItem(),
    productName: `合成品${i + 1}`, grossWeight: '100', netWeight: '100', unitPrice: '44', amount: '4400', priceTaxMode: mode }));

  it('行ごとの「抜/込」札は出ない。整単の二択だけが在る', () => {
    sale(uniform('EXCL'), { totalAmount: 9680, taxAmount: 880 });
    expect(document.querySelector('[data-price-tax-row]')).toBeNull();
    expect(document.querySelectorAll('[data-sale-whole-tax-mode]')).toHaveLength(2);
    expect(toggle().getByRole('button', { name: /^税抜$/ }).getAttribute('aria-pressed')).toBe('true');
    expect(toggle().getByRole('button', { name: /^税込$/ }).getAttribute('aria-pressed')).toBe('false');
  });

  it('切替は数字を変換せず全行をそろえ、前後の合計を出し、「元に戻す」で切替前の各行へ戻る（旧混在も）', () => {
    sale();
    expect(document.querySelector('[data-sale-whole-tax="MIXED"]')).not.toBeNull();   // 旧混在: どちらも押されていない
    expect(document.querySelector('[data-sale-tax-legacy-mixed]')).not.toBeNull();   // 黄色の帯
    fireEvent.click(toggle().getByRole('button', { name: /^税込$/ }));
    expect(current().items.map(item => item.unitPrice)).toEqual(['44', '550']);
    expect(current().items.map(item => item.priceTaxMode)).toEqual(['INCL', 'INCL']);
    expect(current().totalAmount).toBe(44550); expect(current().taxAmount).toBe(4050);
    expect(document.querySelector('[data-sale-tax-legacy-mixed]')).toBeNull();
    const calls = vi.mocked(toast.info).mock.calls;
    const [message, options] = calls[calls.length - 1] as unknown as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toContain('48,950'); expect(message).toContain('44,550');
    expect(options.action.label).toBe('元に戻す');
    act(() => options.action.onClick());
    expect(current().items.map(item => item.priceTaxMode)).toEqual(['EXCL', 'INCL']);
    expect(current().totalAmount).toBe(48950); expect(current().taxAmount).toBe(4450);
  });

  it('整単どうしの切替でも単価は動かず、7 行すべてが同じ値になる', () => {
    sale(uniform('EXCL', 7), { totalAmount: 33880, taxAmount: 3080 });
    fireEvent.click(toggle().getByRole('button', { name: /^税込$/ }));
    expect(current().items.every(item => item.priceTaxMode === 'INCL' && item.unitPrice === '44')).toBe(true);
    expect(current().totalAmount).toBe(30800);
    fireEvent.click(toggle().getByRole('button', { name: /^税抜$/ }));
    expect(current().items.every(item => item.priceTaxMode === 'EXCL' && item.unitPrice === '44')).toBe(true);
    expect(current().totalAmount).toBe(33880);
  });

  it('保存APIに整単の頭字段を渡す。旧混在単は頭字段を送らない（明細を触らない再保存は後端が原値で通す）', async () => {
    sale(uniform('INCL'), { totalAmount: 8800, taxAmount: 800 }); await saveViaToolbar();
    const payload = slipUpdate.mock.calls[0][1];
    expect(payload.salePriceTaxMode).toBe('INCL');
    expect(payload.items.every((item: { priceTaxMode: string }) => item.priceTaxMode === 'INCL')).toBe(true);
    cleanup(); slipUpdate.mockClear(); store().closeAllTabs(); tabId = store().activeTabId;
    sale(); await saveViaToolbar();
    const legacy = slipUpdate.mock.calls[0][1];
    expect(legacy.salePriceTaxMode).toBeUndefined();
    expect(legacy.items.map((item: { unitPrice: number; priceTaxMode: string }) => [item.unitPrice, item.priceTaxMode]))
      .toEqual([[44, 'EXCL'], [550, 'INCL']]);
    expect(legacy.taxRate).toBe(10);
  });

  it('印刷済みでは整単の税別も変更できない', () => {
    sale(); act(() => store().updateTabFields(tabId, { slipStatus: 'PRINTED' }));
    const controls = [...document.querySelectorAll<HTMLButtonElement>('[data-sale-whole-tax] button')];
    expect(controls).toHaveLength(2); expect(controls.every(button => button.disabled)).toBe(true);
  });

  it('仕入には販売用の税別操作を表示しない', () => {
    savedSlipTab({ region: '', cls: '', kana: '' }); render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(document.querySelector('[data-sale-whole-tax]')).toBeNull();
    expect(document.querySelector('[data-sale-price-tax-toolbar]')).toBeNull();
    expect(document.querySelector('[data-price-tax-row]')).toBeNull();
  });
});
