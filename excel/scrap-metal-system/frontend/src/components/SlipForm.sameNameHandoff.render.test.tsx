// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import type { Customer } from '../types';
import { forgetClosedCounterTab } from '../utils/counterTabClose';

/**
 * 🔴 #1649（2026-11-13 本番・車号 1199）: 「OCR へ渡す」の前に、保存時と同じ同名・登録番号の確認を通す —— の実際の画面の試験。
 * 既存の守りは SlipForm の字面（?raw）と純関数だけで、渡す道を実際に押す試験が無かった。
 * 2026-11-18 の変異検査で「待った後の表の標签の確認を外す」「登録番号の窓に purpose を渡さない」
 * 「渡す途中の戻るで保存の一言」の 3 つが字面の守りを素通りしたので、ここで押して確かめる。
 * 送り先の確認（ensureDispatchReady）は差し替え、そこへ来たか＝「渡す道を先へ進んだか」として数える。
 */
vi.setConfig({ testTimeout: 15000 });

const api = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn(), search: vi.fn(),
  delete: vi.fn(), create: vi.fn(), update: vi.fn(), updatePlateDetails: vi.fn(), listSalesPartners: vi.fn(), listContacts: vi.fn(),
  findByInvoiceRegistration: vi.fn(), findSameName: vi.fn(), recentPlates: vi.fn() }));
const slipCreate = vi.hoisted(() => vi.fn());
const slipUpdate = vi.hoisted(() => vi.fn());
const ensureDispatchReady = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, update: slipUpdate, executeActions: vi.fn(),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/printPdf', () => ({ printSlipGroup: vi.fn() }));
vi.mock('../api/idDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('../api/idDocuments')>(),
  scannerAgentApi: { status: vi.fn().mockResolvedValue({ data: { online: false } }) },
}));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/counter', async importOriginal => ({
  ...await importOriginal<typeof import('../api/counter')>(),
  listCounterSessionsByTab: vi.fn().mockResolvedValue([]),
}));
vi.mock('../stores/useCounterDeviceStore', async importOriginal => ({
  ...await importOriginal<typeof import('../stores/useCounterDeviceStore')>(),
  ensureDispatchReady,
}));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
const { toastMock } = vi.hoisted(() => ({ toastMock: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: toastMock }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const current = () => store().tabs.find(tab => tab.id === tabId)!;
const existing: Customer = { id: 9, name: '(株)入力客', plateNo: '9999', region: '', features: '', invoiceRegistration: 'T1234567890123' };
const NOT_SAVED = 'まだ保存していません。もう一度「保存」で確認します';

function worksheet() { return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />); }
const settle = async () => {
  await act(async () => {});
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
};
const handoff = async () => {
  const button = screen.getByTestId('counter-handoff');
  expect(button.getAttribute('data-ready'), '渡す釦が押せる状態で始める（前提）').toBe('true');
  fireEvent.click(button);
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipActionStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  useCounterDeviceStore.setState({ dispatch: { deviceId: 'test-ipad', testMode: true }, state: { readiness: 'READY' } } as never);
  store().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerName: '入力客', plateNo: '1234', operatorName: '担当' });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
  api.getById.mockResolvedValue({ data: existing });
  api.searchByPlateExact.mockResolvedValue({ data: [] });
  api.search.mockResolvedValue({ data: { data: [], totalCount: 0 } });
  api.listSalesPartners.mockResolvedValue({ data: [] });
  api.listContacts.mockResolvedValue({ data: [] });
  api.findSameName.mockResolvedValue({ data: [existing] });
  api.findByInvoiceRegistration.mockResolvedValue({ data: [] });
  api.create.mockResolvedValue({ data: { ...existing, id: 50, name: '入力客' } });
  slipCreate.mockResolvedValue({ data: { id: 77, slipNo: 77, version: 1, customerId: 50, slipType: 'PURCHASE',
    paymentMethod: 'CASH', items: [], totalAmount: 300, taxAmount: 27 } });
  ensureDispatchReady.mockResolvedValue(null);   // 送り先の確認まで来たら、そこで止める（来たかどうかだけ数える）
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('「OCR へ渡す」の前の同名・登録番号の確認（#1649）', () => {
  it('🔴 同名がいれば窓を出し、送り先の確認へ進まない（客も伝票も作らない）', async () => {
    worksheet();
    await handoff();
    expect(api.findSameName).toHaveBeenCalledWith('入力客');
    expect(screen.getByTestId('same-name')).toBeTruthy();
    expect(ensureDispatchReady).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
  });

  it('同名がいなければ窓なしで送り先の確認へ進む（陽性対照）', async () => {
    api.findSameName.mockResolvedValue({ data: [] });
    worksheet();
    await handoff();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(ensureDispatchReady).toHaveBeenCalledTimes(1);
  });

  it('🔴 渡す途中の窓で「戻る」: 保存の一言（まだ保存していません）を言わず、渡さない', async () => {
    worksheet();
    await handoff();
    fireEvent.click(screen.getByTestId('same-name-back'));
    await settle();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(toastMock.info).not.toHaveBeenCalledWith(NOT_SAVED);
    expect(ensureDispatchReady).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
  });

  it('🔴 同名を探している間に別の標签へ移ったら、答えが「いない」でも送り先の確認へ進まない（裏の標签から窓を出さない）', async () => {
    let answer!: (value: { data: Customer[] }) => void;
    api.findSameName.mockReturnValue(new Promise<{ data: Customer[] }>(resolve => { answer = resolve; }));
    worksheet();
    fireEvent.click(screen.getByTestId('counter-handoff'));
    await act(async () => {});
    expect(api.findSameName).toHaveBeenCalledWith('入力客');
    act(() => { store().addTab(); });
    expect(store().activeTabId).not.toBe(tabId);
    await act(async () => { answer({ data: [] }); });
    await settle();
    expect(ensureDispatchReady).not.toHaveBeenCalled();
  });

  it('🔴 登録番号の窓で「新しく登録」と答えたら、保存ではなく渡し直す（客も伝票も作らない）', async () => {
    api.findByInvoiceRegistration.mockResolvedValue({ data: [existing] });
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    worksheet();
    await handoff();
    expect(screen.getByTestId('registration-duplicate')).toBeTruthy();
    expect(ensureDispatchReady).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('registration-duplicate-create-new'));
    await act(async () => {});
    fireEvent.click(screen.getByTestId('registration-duplicate-confirm-create'));
    await settle();
    expect(screen.queryByTestId('registration-duplicate')).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(ensureDispatchReady).toHaveBeenCalledTimes(1);
    expect(current().customerId).toBeFalsy();
  });
});
