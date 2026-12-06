import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
vi.setConfig({ testTimeout: 20000 });

const A_SESSION = vi.hoisted(() => ({ current: { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
  signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null as number | null } as Record<string, unknown> }));
const follow = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const list = vi.hoisted(() => vi.fn());
const fillDeclared = vi.hoisted(() => vi.fn());
const createContact = vi.hoisted(() => vi.fn());
const getCustomer = vi.hoisted(() => vi.fn());
const updateContact = vi.hoisted(() => vi.fn());
const listContacts = vi.hoisted(() => vi.fn());
const createCustomer = vi.hoisted(() => vi.fn());
const attach = vi.hoisted(() => vi.fn().mockResolvedValue({ attempted: false }));
const stripCallbacks = vi.hoisted(() => ({ read: null as null | ((s: never) => void), collected: null as null | ((s: never) => void) }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    followCounterStoredFrontPlate: follow,
    // Preserve this legacy receipt fixture without issuing a real request for the new dependency.
    getCounterTransactionProfile: vi.fn().mockRejectedValue({response:{status:404}}),
    listCounterSessionsByTab: list,
    getCounterSession: vi.fn(async () => A_SESSION.current),
    collectCounterSession: vi.fn(async () => A_SESSION.current),
    releaseCounterSessionFromTab: release,
    attachCounterSlip: attach,
    requestCounterSession: vi.fn().mockResolvedValue('sess-B'),
    getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false, sessionId: 'sess-A' } }),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}` }));
vi.mock('../api/customers', () => ({ customerApi: { create: createCustomer, fillDeclaredFields: fillDeclared, createContact, updateContact, listContacts, getById: getCustomer, searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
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
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onNewCustomer }: { onNewCustomer: () => void }) =>
  <button onClick={onNewCustomer}>register-new-person</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('./customer/CounterSessionStrip', async (orig) => {
  const real = await orig<typeof import('./customer/CounterSessionStrip')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => {
    stripCallbacks.read = props.onSessionRead ?? null;
    stripCallbacks.collected = props.onCollected;
    return <real.default {...props} />;
  } };
});
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
beforeEach(() => {
  // 各合成ケースの受付占用追跡を隔離する。製品の解放門は変えない。
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => storage.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }), removeItem: vi.fn(), clear: vi.fn() });
  list.mockReset().mockImplementation(async () => [A_SESSION.current]);
  release.mockReset().mockResolvedValue(undefined);
  attach.mockClear();
  follow.mockReset().mockResolvedValue({ followed: true });
  stripCallbacks.read = null;
  stripCallbacks.collected = null;
  fillDeclared.mockReset().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } });
  createContact.mockReset(); updateContact.mockReset(); listContacts.mockReset().mockResolvedValue({ data: [{ id: 71, name: '架空担当Ａ' }] });
  getCustomer.mockReset().mockResolvedValue({ data: null });
  useCounterDeviceStore.setState({ dispatch: null, state: null });
  createCustomer.mockReset().mockResolvedValue({ data: { id: 31, name: '合成 太郎', plateNo: '1234' } });
  // 合成受付を毎ケース作り直し、顧客・本人確認・収下状態を持ち越さない。
  A_SESSION.current = { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
    signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs(); tabId = store().activeTabId;
  A_SESSION.current.pcTabKey = tabId;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); release.mockClear(); });

/**
 * 🔴 大王 2026-11-06 問答卡「受付跟着改，客人直接签」: 旧写しを採用した受付で PC が車号を直したら、受付の車号を揃えに行く。
 * 採用済みかどうかは後端が決める。ここで守るのは「どの受付へ・いつ送るか」（SlipForm の effect は純関数の外にあるので画面の層で測る）。
 */
describe('PC で車号を直したときの受付への追従', () => {
  const waiting = (over: Record<string, unknown> = {}) => ({ id: 'sess-A', status: 'IN_PROGRESS', step: 'SIGNATURE', plateNo: '333', intakeId: 55,
    customerId: 31, pcTabKey: tabId, signedAt: undefined, collectedAt: undefined, slipId: null, ...over });
  const open = async (session: Record<string, unknown>) => {
    A_SESSION.current = session;
    store().updateTabFields(tabId, { customerId: 31, customerName: '合成 太郎', plateNo: '333' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(stripCallbacks.read).toBeTypeOf('function'), { timeout: 5000 });
    await act(async () => { stripCallbacks.read!(session as never); });
  };
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 800)); });

  it('sends the edited number once, for this tab and customer', async () => {
    await open(waiting());
    await settle();
    expect(follow).not.toHaveBeenCalled();
    act(() => store().updateTabFields(tabId, { plateNo: '444' }));
    await waitFor(() => expect(follow).toHaveBeenCalledWith('sess-A', { pcTabKey: tabId, customerId: 31, plateNo: '444' }), { timeout: 5000 });
    await settle();
    expect(follow).toHaveBeenCalledTimes(1);
  });

  /* 打鍵の間合いは偽の時計で刻む。実時間の 100ms 待ちだと、CI で SlipForm の描き直しが重い便は間合いが
     600ms の待ちを超え、途中の「4」が送られて 2 回になった（2026-11-12 main 07542feec・shard 4/4 で実測）。
     時計を止めた後は描き直しに何秒かかっても間合いは 100ms のまま —— 守るのは「打ち終わるまで送らない」だけ */
  it('waits for typing to stop and sends only the final number', async () => {
    await open(waiting());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const keystroke = async (plateNo: string) => {
        await act(async () => { store().updateTabFields(tabId, { plateNo }); });
        await act(async () => { vi.advanceTimersByTime(100); });
      };
      await keystroke('4');
      await keystroke('44');
      await keystroke('444');
      expect(follow).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(800); });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => { await Promise.resolve(); });
    expect(follow).toHaveBeenCalledTimes(1);
    expect(follow.mock.calls[0][1]).toMatchObject({ plateNo: '444' });
  });

  it('sends nothing once the customer on the tab is someone else', async () => {
    await open(waiting());
    act(() => store().updateTabFields(tabId, { customerId: 32, plateNo: '444' }));
    await settle();
    expect(follow).not.toHaveBeenCalled();
  });

  it('sends nothing after the customer signed', async () => {
    await open(waiting({ signedAt: '2026-11-06T10:00:00' }));
    act(() => store().updateTabFields(tabId, { plateNo: '444' }));
    await settle();
    expect(follow).not.toHaveBeenCalled();
  });

  it('holds a newer number until the request in flight answers, so the two cannot land out of order', async () => {
    let answer: (value: unknown) => void = () => {};
    follow.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    const session = waiting();
    await open(session);
    act(() => store().updateTabFields(tabId, { plateNo: '444' }));
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(1), { timeout: 5000 });
    act(() => store().updateTabFields(tabId, { plateNo: '555' }));
    await settle();
    await act(async () => { stripCallbacks.read!({ ...session } as never); });
    await settle();
    expect(follow).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ followed: true }); });
    await act(async () => { stripCallbacks.read!({ ...session } as never); });
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(follow.mock.calls[1][1]).toMatchObject({ plateNo: '555' });
  });

  it('sends again once the adoption lands after a "not followed" answer, and does not keep asking before that', async () => {
    follow.mockResolvedValueOnce({ followed: false });
    const session = waiting({ intakeId: undefined });
    await open(session);
    act(() => store().updateTabFields(tabId, { plateNo: '444' }));
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await settle();
    await act(async () => { stripCallbacks.read!({ ...session } as never); });
    await settle();
    expect(follow).toHaveBeenCalledTimes(1);
    A_SESSION.current = { ...session, intakeId: 55 };   // 部品自身の読み直しも同じ受付を返す
    await act(async () => { stripCallbacks.read!(A_SESSION.current as never); });
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(follow.mock.calls[1][1]).toMatchObject({ plateNo: '444' });
  });

  it('retries after a network failure but not after the server answered with an error', async () => {
    follow.mockRejectedValueOnce({});
    const session = waiting();
    await open(session);
    act(() => store().updateTabFields(tabId, { plateNo: '444' }));
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await settle();
    await act(async () => { stripCallbacks.read!({ ...session } as never); });
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(2), { timeout: 5000 });
    follow.mockReset().mockRejectedValue({ response: { status: 409 } });
    act(() => store().updateTabFields(tabId, { plateNo: '555' }));
    await waitFor(() => expect(follow).toHaveBeenCalledTimes(1), { timeout: 5000 });
    await settle();
    await act(async () => { stripCallbacks.read!({ ...session } as never); });
    await settle();
    expect(follow).toHaveBeenCalledTimes(1);
  });
});
