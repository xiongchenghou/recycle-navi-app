import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
vi.setConfig({ testTimeout: 20000 });
configure({ asyncUtilTimeout: 8000 });

/*
 * 🔴 受付のお客様を削除すると（本番 2026-11-18 受付 ec3c2e5e の形）、採用した旧写しの預かりも外れ、その受付へ明細を送るたびに
 * 後端が 409 STORED_DOCUMENT_CHANGED を返した。PC は「採用した旧写しの預かりがありません」の赤い一文だけで、出口が無かった。
 * 大王 2026-11-18 卡答 C: 削除と本人確認の口径は変えず、PC が「削除されました。取消して受付をやり直して」と言い、1 押しの出口を出す。
 * （雛形は SlipForm.counterBoundCustomerGone.render.test.tsx）
 */
const SESSION = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const getSession = vi.hoisted(() => vi.fn());
const pushDisplay = vi.hoisted(() => vi.fn());
const cancelSession = vi.hoisted(() => vi.fn());
const requestSession = vi.hoisted(() => vi.fn());
const customerById = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    getCounterTransactionProfile: vi.fn().mockRejectedValue({ response: { status: 404 } }),
    listCounterSessionsByTab: vi.fn(async () => [SESSION.current]),
    getCounterSession: getSession,
    getCounterIdentity: vi.fn().mockResolvedValue(null),
    getCounterDetailsReceipt: vi.fn().mockResolvedValue(null),
    releaseCounterSessionFromTab: vi.fn().mockResolvedValue(undefined),
    attachCounterSlip: vi.fn().mockResolvedValue({ attempted: false }),
    pushCounterDisplay: pushDisplay,
    cancelCounterSession: cancelSession,
    requestCounterSession: requestSession,
    getCounterSignature: vi.fn().mockResolvedValue(null),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('../api/customers', () => ({ customerApi: { create: vi.fn(), fillDeclaredFields: vi.fn().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } }),
  createContact: vi.fn(), updateContact: vi.fn(), listContacts: vi.fn().mockResolvedValue({ data: [] }), getById: customerById,
  guessCategory: vi.fn().mockResolvedValue({ data: { category: 'INDIVIDUAL', basis: '', certain: true } }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }), search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { create: vi.fn(() => new Promise(() => {})), idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../api/idDocuments', async (orig) => {
  const real = await orig<typeof import('../api/idDocuments')>();
  return { ...real, idDocumentApi: { ...real.idDocumentApi, getStatus: vi.fn().mockResolvedValue({ data: { customerKind: 'INDIVIDUAL' } }) } };
});
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() }) }));
import { toast } from 'sonner';
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const GONE = 31;
const MESSAGE = 'この受付のお客様は削除されました。取消して受付をやり直してください';
let deleted = false;
const axiosError = (status: number, data: Record<string, unknown>) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status, data } });
const STORED_CHANGED = () => axiosError(409, { code: 'STORED_DOCUMENT_CHANGED', message: '採用した旧写しの預かりがありません' });
type ToastOptions = { id?: string; duration?: number; action?: { label: string; onClick: () => void } };
const goneNotices = () => vi.mocked(toast.warning).mock.calls.filter(([m]) => m === MESSAGE) as unknown as [string, ToastOptions][];

beforeEach(() => {
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => storage.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }), removeItem: vi.fn(), clear: vi.fn() });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' }, dispatch: { deviceId: 'test-ipad', testMode: true }, confirmed: ['test-ipad'] } as never);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerId: GONE, customerName: '合成 太郎', plateNo: '1234' });
  store().updateTabItem(tabId, 0, { productName: '合成品目', grossWeight: '100', unitPrice: '50' });
  deleted = false;
  customerById.mockReset().mockImplementation(async (id: number) => {
    if (deleted && id === GONE) throw axiosError(404, {});
    return { data: { id, name: '合成 太郎', customerKind: 'INDIVIDUAL', plateNo: '1234' } };
  });
  SESSION.current = { id: 'sess-A', status: 'IN_PROGRESS', step: 'DETAILS', mode: 'PURCHASE', plateNo: '1234', pcTabKey: tabId, customerId: GONE };
  getSession.mockReset().mockImplementation(async () => SESSION.current);
  pushDisplay.mockReset().mockRejectedValue(STORED_CHANGED());
  cancelSession.mockReset().mockResolvedValue(undefined);
  requestSession.mockReset().mockResolvedValue('sess-B');
  vi.mocked(toast.warning).mockClear(); vi.mocked(toast.error).mockClear(); vi.mocked(toast.dismiss).mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** NewSlip と同じく、表に出ている伝票かどうかを store から渡す（伝票を切り替える試験のため） */
function Host() {
  const active = useSlipTabStore(s => s.activeTabId) === tabId;
  return <SlipForm tabId={tabId} products={[]} operators={[]} isActive={active} />;
}

async function pushDetails() {
  render(<Host />);
  fireEvent.click(await screen.findByTestId('push-details'));
  await waitFor(() => expect(pushDisplay).toHaveBeenCalledTimes(1));
}

describe('🔴 受付のお客様が削除された（明細の 409 STORED_DOCUMENT_CHANGED・大王 11-18 卡答 C）', () => {
  it('お客様が本当に居なければ「削除されました。取消して受付をやり直して」と 1 枚だけ言い、出口の釦を付ける（赤い一文は重ねない）', async () => {
    deleted = true;
    await pushDetails();
    await waitFor(() => expect(goneNotices()).toHaveLength(1));
    const [, options] = goneNotices()[0];
    expect(options.duration).toBe(Infinity);
    expect(options.id).toContain('sess-A');
    expect(options.action?.label).toBe('取消して受付をやり直す');
    // 呼び手（明細を送る釦）が赤い一文を重ねると、出口の釦つきの知らせが押しのけられる
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it('釦を押すと、その受付を取り消してから、新しいお客様として受付を出し直す', async () => {
    deleted = true;
    await pushDetails();
    await waitFor(() => expect(goneNotices()).toHaveLength(1));
    goneNotices()[0][1].action!.onClick();
    await waitFor(() => expect(cancelSession).toHaveBeenCalledWith('sess-A', 'CUSTOMER_GONE'));
    await waitFor(() => expect(requestSession).toHaveBeenCalledTimes(1));
    expect(cancelSession.mock.invocationCallOrder[0]).toBeLessThan(requestSession.mock.invocationCallOrder[0]);
    expect(store().getTab(tabId)?.customerId).toBeUndefined();
    expect(vi.mocked(toast.dismiss)).toHaveBeenCalledWith(goneNotices()[0][1].id);
  });

  it('知らせを見た後で別の伝票へ切り替えてから釦を押しても、元の伝票へ戻って取消し、受付まで出し直す（取消だけで止まらない）', async () => {
    deleted = true;
    await pushDetails();
    await waitFor(() => expect(goneNotices()).toHaveLength(1));
    store().addTab();
    expect(store().activeTabId).not.toBe(tabId);
    goneNotices()[0][1].action!.onClick();
    await waitFor(() => expect(cancelSession).toHaveBeenCalledWith('sess-A', 'CUSTOMER_GONE'));
    await waitFor(() => expect(requestSession).toHaveBeenCalledTimes(1));
    expect(store().activeTabId).toBe(tabId);
  });

  it('取消を待つ間に別の伝票へ移ったら、出し直しは持ち越し、元の伝票へ戻った時に出す（意図を捨てない）', async () => {
    deleted = true;
    let settle!: () => void;
    cancelSession.mockReset().mockImplementation(() => new Promise<void>(resolve => { settle = resolve; }));
    await pushDetails();
    await waitFor(() => expect(goneNotices()).toHaveLength(1));
    goneNotices()[0][1].action!.onClick();
    await waitFor(() => expect(cancelSession).toHaveBeenCalledWith('sess-A', 'CUSTOMER_GONE'));
    act(() => { store().addTab(); });
    await act(async () => { settle(); });
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBeUndefined());
    expect(requestSession).not.toHaveBeenCalled();
    act(() => { store().setActiveTab(tabId); });
    await waitFor(() => expect(requestSession).toHaveBeenCalledTimes(1));
  });

  it('快捷键（裁定 234）でも同じ出口が効く', async () => {
    deleted = true;
    await pushDetails();
    await waitFor(() => expect(goneNotices()).toHaveLength(1));
    window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'counterGoneRestart' }));
    await waitFor(() => expect(cancelSession).toHaveBeenCalledWith('sess-A', 'CUSTOMER_GONE'));
  });

  it('取消を断られたら（403 など）出し直さず、理由を言って知らせを残す（出口を消さない）', async () => {
    deleted = true;
    cancelSession.mockReset().mockRejectedValue(axiosError(403, { message: '他の操作員の受付です。担当者または管理者に確認してください' }));
    await pushDetails();
    await waitFor(() => expect(goneNotices()).toHaveLength(1));
    goneNotices()[0][1].action!.onClick();
    await waitFor(() => expect(vi.mocked(toast.error).mock.calls.map(([m]) => m)).toContain('他の操作員の受付です。担当者または管理者に確認してください'));
    await waitFor(() => expect(goneNotices()).toHaveLength(2));
    expect(requestSession).not.toHaveBeenCalled();
    expect(store().getTab(tabId)?.customerId).toBe(GONE);
  });

  it('陰性対照: お客様が居るのに 409 なら「削除」とは言わず、今までどおり後端の一文を出す', async () => {
    await pushDetails();
    await waitFor(() => expect(vi.mocked(toast.error).mock.calls.map(([m]) => m)).toContain('採用した旧写しの預かりがありません'));
    expect(goneNotices()).toHaveLength(0);
    expect(cancelSession).not.toHaveBeenCalled();
  });
});
