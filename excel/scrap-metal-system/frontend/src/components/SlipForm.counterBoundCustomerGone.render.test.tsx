import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
vi.setConfig({ testTimeout: 20000 });

/*
 * 🔴 UX-023（2026-11-15 本番 単 64757）: 受付が指すお客様が削除・統合で消えていると、受付の読み（1.5 秒ごと）のたびに
 * GET /customers/{id} を投げ、404 を黙って捨てて 1 分に 10 回読み直していた。操作員には何も見えなかった。
 * 404 を一度見たら同じ受付・同じお客様では読み直さず、画面で一度だけ「選び直して」と言う。営業は止めない。
 * （雛形は SlipForm.identityPending.render.test.tsx）
 */
const SESSION = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const assign = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const getSession = vi.hoisted(() => vi.fn());
const identity = vi.hoisted(() => ({ get: vi.fn(), decide: vi.fn() }));
const customerById = vi.hoisted(() => vi.fn());
const slipCreate = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    getCounterTransactionProfile: vi.fn().mockRejectedValue({ response: { status: 404 } }),
    listCounterSessionsByTab: vi.fn(async () => [SESSION.current]),
    getCounterSession: getSession,
    assignCounterPcCompany: assign,
    getCounterIdentity: identity.get,
    decideCounterIdentity: identity.decide,
    releaseCounterSessionFromTab: vi.fn().mockResolvedValue(undefined),
    attachCounterSlip: vi.fn().mockResolvedValue({ attempted: false }),
    requestCounterSession: vi.fn().mockResolvedValue('sess-B'),
    getCounterSignature: vi.fn().mockResolvedValue(null),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('../api/customers', () => ({ customerApi: { create: vi.fn(), fillDeclaredFields: vi.fn().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } }),
  createContact: vi.fn(), updateContact: vi.fn(), listContacts: vi.fn().mockResolvedValue({ data: [] }), getById: customerById,
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }), search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../api/idDocuments', async (orig) => {
  const real = await orig<typeof import('../api/idDocuments')>();
  return { ...real, idDocumentApi: { ...real.idDocumentApi, getStatus: vi.fn().mockResolvedValue({ data: { customerKind: 'CORPORATE' } }) } };
});
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onCustomerDeleted }: { onCustomerDeleted?: (id: number) => void }) =>
  <button onClick={() => onCustomerDeleted?.(31)}>delete-31</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() }) }));
import { toast } from 'sonner';
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const GONE = 31;
function decidedSession(over: Record<string, unknown> = {}) {
  return { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55, signedAt: '2026-10-10T09:00:00', collectedAt: '2026-10-10T09:01:00',
    slipId: null, customerId: GONE, pcTabKey: tabId,
    identityResolution: JSON.stringify({ outcome: 'ONE', customerId: GONE, documentResolution: { state: 'EXISTING', customerId: GONE, basis: 'DOCUMENT' } }), ...over };
}
const callsFor = (id: number) => customerById.mock.calls.filter(([x]) => x === id).length;
beforeEach(() => {
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => storage.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }), removeItem: vi.fn(), clear: vi.fn() });
  useCounterDeviceStore.setState({ dispatch: null, state: null });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabField(tabId, 'plateNo', '1234');
  assign.mockReset().mockResolvedValue(undefined);
  identity.get.mockReset().mockResolvedValue(null);
  identity.decide.mockReset();
  customerById.mockReset().mockImplementation(async (id: number) => {
    if (id === GONE) throw Object.assign(new Error('Request failed with status code 404'), { isAxiosError: true, response: { status: 404, data: {} } });
    return { data: { id, name: '別 太郎', customerKind: 'INDIVIDUAL', plateNo: '1234' } };
  });
  slipCreate.mockReset().mockImplementation(() => new Promise(() => {}));
  SESSION.current = decidedSession();
  getSession.mockReset().mockImplementation(async () => SESSION.current);
  vi.mocked(toast.warning).mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// 文言は大王 11-18 卡答 C で「削除されました。取消して受付をやり直して」へ（出口の釦つき・受付ごとに 1 枚）
const goneNotices = () => vi.mocked(toast.warning).mock.calls.filter(([m]) => String(m).includes('取消して受付をやり直して'));

describe('🔴 UX-023 受付が指すお客様が消えている（404）', () => {
  it('受付の読みが何度来ても、消えたお客様は 1 回しか読まず、画面で 1 回だけ言う', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(callsFor(GONE)).toBeGreaterThan(0), { timeout: 8000 });
    const readsBefore = getSession.mock.calls.length;
    // 受付の読みは 1.5 秒ごと。3 回ぶん待つ
    await waitFor(() => expect(getSession.mock.calls.length).toBeGreaterThanOrEqual(readsBefore + 3), { timeout: 8000 });
    expect(callsFor(GONE)).toBe(1);
    expect(goneNotices()).toHaveLength(1);
    expect((goneNotices()[0][1] as { action?: { label: string } } | undefined)?.action?.label).toBe('取消して受付をやり直す');
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
  });

  it('同じタブで別のお客様を選べば、その人はふつうに結べる（営業は止めない）', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(callsFor(GONE)).toBe(1), { timeout: 8000 });
    // 受付が新しいお客様（32）を指し直した —— 別の鍵なので読む
    SESSION.current = decidedSession({ customerId: 32, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 32,
      documentResolution: { state: 'EXISTING', customerId: 32, basis: 'DOCUMENT' } }) });
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(32), { timeout: 8000 });
    expect(callsFor(GONE)).toBe(1);
  });

  it('このタブでお客様を削除した直後（本番 64757 の形）: 受付がまだその人を指していても読みに行かず、1 回だけ言う', async () => {
    let deleted = false;
    customerById.mockReset().mockImplementation(async (id: number) => {
      if (deleted) throw Object.assign(new Error('Request failed with status code 404'), { isAxiosError: true, response: { status: 404, data: {} } });
      return { data: { id, name: '合成 太郎', customerKind: 'INDIVIDUAL', plateNo: '1234' } };
    });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(GONE), { timeout: 8000 });
    const before = callsFor(GONE);
    deleted = true;
    fireEvent.click(screen.getAllByText('delete-31')[0]);
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBeUndefined());
    const readsBefore = getSession.mock.calls.length;
    await waitFor(() => expect(getSession.mock.calls.length).toBeGreaterThanOrEqual(readsBefore + 3), { timeout: 8000 });
    expect(callsFor(GONE)).toBe(before);
    expect(goneNotices()).toHaveLength(1);
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
  });
});
