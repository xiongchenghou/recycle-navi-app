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

/**
 * 「車牌詳細 一括クリア」を押して保存すると、伝票の控え3列も本当に空になる。
 *
 * ⚠️ 空文字を `|| undefined` で落としてはならない。落とすと JSON から項目ごと消え、
 * 後端は「無指定＝知らない」として MyBatis Plus の既定戦略(NOT_NULL)で
 * SET 句から外す — つまり**旧値がそのまま残る**。画面は消えたように見え、
 * 再読込で戻ってくる。顧客主档側(`doClearAllPlate` の updatePlateDetails)は
 * 明示的に '' を送っているので、伝票の控えだけが取り残されていた。
 */
describe('clearing the plate detail actually reaches the saved slip', () => {
  it('sends empty strings for the three plate columns so the backend really clears them', async () => {
    savedSlipTab({ region: '', cls: '', kana: '' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);

    await saveViaToolbar();

    expect(slipUpdate).toHaveBeenCalledTimes(1);
    const payload = slipUpdate.mock.calls[0][1];
    expect(payload.plateRegion).toBe('');
    expect(payload.plateClass).toBe('');
    expect(payload.plateKana).toBe('');
  });

  it('still sends the entered plate detail unchanged when it is not cleared', async () => {
    // 陽性対照: 空にする話であって、値がある伝票まで潰していないことを同じ経路で示す
    savedSlipTab({ region: '横浜', cls: '330', kana: 'あ' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);

    await saveViaToolbar();

    expect(slipUpdate).toHaveBeenCalledTimes(1);
    const payload = slipUpdate.mock.calls[0][1];
    expect(payload.plateRegion).toBe('横浜');
    expect(payload.plateClass).toBe('330');
    expect(payload.plateKana).toBe('あ');
  });
});
