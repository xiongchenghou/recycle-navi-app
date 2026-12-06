// @vitest-environment jsdom
// 大王 2026-12-05: 選んだ老客の氏名に空白を打って消しただけで客が外れ、振り仮名も消え、交給 OCR で新客として証件を読み直させていた。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { emptySlipFormItem, type SlipTabState } from '../types';

vi.mock('../api/slips', () => ({ slipApi: { update: vi.fn(), create: vi.fn(),
  executeActions: vi.fn(), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
const customerApi = vi.hoisted(() => ({
  getById: vi.fn(),
  search: vi.fn().mockResolvedValue({ data: [] }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  create: vi.fn(), update: vi.fn(), updatePlateDetails: vi.fn(),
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
const dropdown = vi.hoisted(() => ({ onNewCustomer: null as null | (() => void) }));
vi.mock('./CustomerSearchDropdown', () => ({ default: (p: { onNewCustomer: () => void }) => {
  dropdown.onNewCustomer = p.onNewCustomer; return null;
} }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import SlipForm from './SlipForm';

const A = { id: 77, name: '架空 太一', nameKana: 'かくう たいち', plateNo: '5608', plateRegion: '横浜', plateClass: '880', plateKana: 'あ', paymentDefaultConfirmed: true };
const store = () => useSlipTabStore.getState();
let tabId: string;
const live = () => store().getTab(tabId)!;
const nameInput = () => document.querySelector<HTMLInputElement>('[data-tour="customer-name"]')!;
const typeName = async (value: string) => {
  await act(async () => { fireEvent.change(nameInput(), { target: { value } }); await vi.advanceTimersByTimeAsync(50); });
};
function renderWithA(extra: Partial<SlipTabState> = {}) {
  useSlipTabStore.setState({ tabs: store().tabs.map(tab => tab.id === tabId ? { ...tab,
    customerId: A.id, customerName: A.name, customerNameKana: A.nameKana, plateNo: A.plateNo, slipType: 'PURCHASE',
    paymentMethod: 'CASH', paymentMethodPicked: true,
    pendingPlateRegion: A.plateRegion, pendingPlateClass: A.plateClass, pendingPlateKana: A.plateKana, region: A.plateRegion,
    items: [{ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', netWeight: '100', unitPrice: '30', amount: '3000' }], ...extra } : tab) });
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().addTab();
  tabId = store().activeTabId;
  customerApi.getById.mockReset();
  customerApi.getById.mockResolvedValue({ data: A });
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('氏名欄を触って外れた客は、名前が元に戻れば付け直す（大王 2026-12-05）', () => {
  it('🔴 空白を打って消すと、同じ客が付き直り振り仮名も戻る', async () => {
    renderWithA();
    await typeName('架空 太一 ');
    expect(live().customerId).toBe(A.id); // 末尾の空白だけなら同じ名前
    await typeName('架空 太');
    expect(live().customerId).toBeUndefined();
    await typeName('架空 太一');
    expect(live()).toMatchObject({ customerId: A.id, customerName: A.name, customerNameKana: A.nameKana });
  });
  it('🔴 見た目が同じ字（一→ー）で打ち直しても同じ客へ戻り、名前は系統の名前で出す', async () => {
    renderWithA();
    await typeName('架空 太');
    await typeName('架空 太ー');
    expect(live()).toMatchObject({ customerId: A.id, customerName: A.name });
  });
  it('別の名前へ打ち替えたら戻さない', async () => {
    renderWithA();
    await typeName('別人 花子');
    expect(live().customerId).toBeUndefined();
  });
  it('姓名の ✕ で外した後は、同じ名前を打っても勝手に戻さない（操作員が外した）', async () => {
    renderWithA();
    await act(async () => { fireEvent.mouseDown(document.querySelector<HTMLButtonElement>('[data-testid="slip-customer-name-clear"]')!); });
    expect(live().customerId).toBeUndefined();
    await typeName('架空 太一');
    expect(live().customerId).toBeUndefined();
  });
  it('🔴 文字を直して外れた後に ✕ を押したら、同じ名前を打っても戻さない（Codex P2）', async () => {
    renderWithA();
    await typeName('架空 太');
    expect(live().customerId).toBeUndefined();
    await act(async () => { fireEvent.mouseDown(document.querySelector<HTMLButtonElement>('[data-testid="slip-customer-name-clear"]')!); });
    await typeName('架空 太一');
    expect(live().customerId).toBeUndefined();
  });
  it('🔴 問い合わせ中に打ち直して空振りしても、記録は残り次に名前が戻れば付け直す（Codex P2）', async () => {
    renderWithA();
    await typeName('架空 太');
    let resolve!: (v: { data: typeof A }) => void;
    customerApi.getById.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    await typeName('架空 太一');
    await typeName('架空 太');
    await act(async () => { resolve({ data: A }); await vi.advanceTimersByTimeAsync(50); });
    expect(live().customerId).toBeUndefined();
    await typeName('架空 太一');
    expect(live()).toMatchObject({ customerId: A.id, customerName: A.name });
  });
  it('🔴 文字を直して外れた後に「新規顧客」を選んだら、同じ名前を打っても戻さない（A nit）', async () => {
    renderWithA();
    await typeName('架空 太');
    expect(live().customerId).toBeUndefined();
    await act(async () => { dropdown.onNewCustomer!(); });
    await typeName('架空 太一');
    expect(live().customerId).toBeUndefined();
  });
});
