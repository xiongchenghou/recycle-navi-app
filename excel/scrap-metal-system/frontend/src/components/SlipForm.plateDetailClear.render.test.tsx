// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { emptySlipFormItem, type SlipTabState } from '../types';

const slipUpdate = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { update: slipUpdate, create: vi.fn(),
  executeActions: vi.fn(), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn().mockResolvedValue({ data: { id: 77, name: '車牌×確認', plateNo: '3300' } }),
  search: vi.fn().mockResolvedValue({ data: [] }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  create: vi.fn(), update: vi.fn(),
  updatePlateDetails: vi.fn().mockResolvedValue({ data: { id: 77, name: '車牌×確認' } }),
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

const store = () => useSlipTabStore.getState();
let tabId: string;
function patchTab(patch: Partial<SlipTabState>) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab, ...patch } : tab) });
}
function tabWithPlate(plate: { region: string; cls: string; kana: string }, extra: Partial<SlipTabState> = {}) {
  patchTab({
    customerId: 77, customerName: '車牌×確認', plateNo: '3300', slipType: 'PURCHASE',
    pendingPlateRegion: plate.region, pendingPlateClass: plate.cls, pendingPlateKana: plate.kana,
    items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100',
      netWeight: '100', unitPrice: '30', amount: '3000' }],
    ...extra,
  });
}
const clearButton = () => document.querySelector<HTMLButtonElement>('[data-testid="slip-plate-detail-clear"]');
const trigger = () => document.querySelector<HTMLButtonElement>('button.entry-plate-detail-trigger')!;

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  customerApi.updatePlateDetails.mockClear();
  slipUpdate.mockReset();
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/**
 * 車牌詳細の欄の右端の ✕（大王 2026-10-04「車号の欄と同じように、右端の ✕ で車牌詳細を素早く消す」）。
 * 消すのは今回来店の控え 3 項目だけ。パネルは開かず、顧客主档の車牌は送らない。
 */
describe('plate detail field has a quick clear ✕ like the plate number field', () => {
  it('clears the three plate fields without opening the panel or touching the customer master', async () => {
    tabWithPlate({ region: '横浜', cls: '330', kana: 'あ' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);

    const x = clearButton();
    expect(x).not.toBeNull();
    await act(async () => { x!.click(); });

    const tab = store().getTab(tabId)!;
    expect(tab.pendingPlateRegion).toBe('');
    expect(tab.pendingPlateClass).toBe('');
    expect(tab.pendingPlateKana).toBe('');
    // 印には、クリアしたときの客（77）の章が付く。別の客を選んだときだけ捨てる（Q-20261008-17）
    expect(tab.visitPlateDetailEdits).toEqual({ region: true, class: true, kana: true, by: 77 });
    expect(tab.plateNo).toBe('3300');
    expect(tab.customerId).toBe(77);
    expect(tab.customerName).toBe('車牌×確認');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger());
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
    expect(clearButton()).toBeNull();
  });

  it('shows the ✕ when only one of the three is filled', () => {
    tabWithPlate({ region: '', cls: '', kana: 'あ' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(clearButton()).not.toBeNull();
  });

  it('shows no ✕ when the plate detail is empty', () => {
    tabWithPlate({ region: '', cls: '', kana: '' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(clearButton()).toBeNull();
  });

  it('shows no ✕ on a printed (locked) slip', () => {
    tabWithPlate({ region: '横浜', cls: '330', kana: 'あ' }, {
      savedSlipId: 8801, savedSlipNo: 90801, savedSlipVersion: 3, slipStatus: 'PRINTED', isDirty: false,
    });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    expect(clearButton()).toBeNull();
  });

  it('cannot clear the plate detail while a real slip save is awaiting its response', async () => {
    let resolveSave!: (value: unknown) => void;
    slipUpdate.mockImplementation(() => new Promise(resolve => { resolveSave = resolve; }));
    tabWithPlate({ region: '横浜', cls: '330', kana: 'あ' }, {
      savedSlipId: 8801, savedSlipNo: 90801, savedSlipVersion: 3,
      slipStatus: 'SAVED', isDirty: true, saving: false,
    });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const save = document.querySelector<HTMLButtonElement>('button.entry-form__save')!;
    expect(save.disabled).toBe(false);
    await act(async () => { save.click(); await vi.advanceTimersByTimeAsync(300); });
    try {
      expect(store().getTab(tabId)!.saving).toBe(true);
      const x = clearButton();
      expect(x).not.toBeNull();
      expect(x!.disabled).toBe(true);
      await act(async () => { x!.click(); });
      const tab = store().getTab(tabId)!;
      expect([tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana]).toEqual(['横浜', '330', 'あ']);
      expect([tab.plateNo, tab.customerId, tab.customerName]).toEqual(['3300', 77, '車牌×確認']);
      expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        resolveSave({ data: { id: 8801, slipNo: 90801, version: 4, slipType: 'PURCHASE',
          status: 'SAVED', paymentMethod: 'CASH', items: [], totalAmount: 3000, taxAmount: 273 } });
      });
    }
    expect(store().getTab(tabId)!.saving).toBe(false);
    expect(clearButton()!.disabled).toBe(false);
  });
});

/**
 * 車号の欄の ✕ は車号だけを消す（大王 2026-10-23「点击哪处的删除x就只消除哪个输入框的内容」）。
 * 以前は車牌詳細・顧客名まで一緒に消していた。
 */
describe('plate number ✕ clears only the plate number', () => {
  const plateNoClear = () => document.querySelector<HTMLButtonElement>('[data-testid="slip-plate-no-clear"]');

  it('keeps the plate detail when no customer is attached', async () => {
    tabWithPlate({ region: '湘南', cls: '400', kana: 'ぬ' }, { customerId: undefined, customerName: '', plateNo: '7543' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { plateNoClear()!.click(); });
    const tab = store().getTab(tabId)!;
    expect(tab.plateNo).toBe('');
    expect([tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana]).toEqual(['湘南', '400', 'ぬ']);
    expect(document.activeElement).toBe(document.querySelector('input.entry-customer-plate'));
  });

  it('keeps the plate detail and the attached customer', async () => {
    tabWithPlate({ region: '横浜', cls: '330', kana: 'あ' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => { plateNoClear()!.click(); });
    const tab = store().getTab(tabId)!;
    expect(tab.plateNo).toBe('');
    expect([tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana]).toEqual(['横浜', '330', 'あ']);
    expect([tab.customerId, tab.customerName]).toEqual([77, '車牌×確認']);
    expect(customerApi.updatePlateDetails).not.toHaveBeenCalled();
  });
});
