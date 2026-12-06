import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
vi.setConfig({ testTimeout: 20000 });

/*
 * 🔴 2026-10-10 P0（法人の死路）: 客が OCR で「法人」を選んで会社を待っている受付では、PC が顧客欄で選んだ会社を
 * その受付へ指定する（POST …/pc-company）。指定しないと OCR は会社が来るまで進めない（以前の死路）。
 * 会社待ちでない受付には指定しない（別タブの受付はこの開単頁へ復元されないので、ここでは試さない）。
 */
const SESSION = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const assign = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const getSession = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const autoAssign = vi.hoisted(() => vi.fn());
const customerById = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    getCounterTransactionProfile: vi.fn().mockRejectedValue({ response: { status: 404 } }),
    listCounterSessionsByTab: vi.fn(async () => [SESSION.current]),
    getCounterSession: getSession,
    assignCounterPcCompany: assign,
    autoAssignCounterPcCompany: autoAssign,
    releaseCounterSessionFromTab: vi.fn().mockResolvedValue(undefined),
    attachCounterSlip: vi.fn().mockResolvedValue({ attempted: false }),
    requestCounterSession: vi.fn().mockResolvedValue('sess-B'),
    getCounterSignature: vi.fn().mockResolvedValue(null),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('../api/customers', () => ({ customerApi: { create: customerCreate, fillDeclaredFields: vi.fn().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } }),
  createContact: vi.fn(), updateContact: vi.fn(), listContacts: vi.fn().mockResolvedValue({ data: [] }), getById: customerById,
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }), search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }), photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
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
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onSelect }: { onSelect: (c: unknown) => void }) =>
  <button onClick={() => onSelect({ id: 22, name: '合成運送（株）', customerKind: 'CORPORATE', plateNo: '1234' })}>pick-company</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
function liveSession(over: Record<string, unknown> = {}) {
  return { id: 'sess-A', status: 'IN_PROGRESS', step: 'PROFILE', plateNo: '1234', intakeId: 55, signedAt: null, collectedAt: null,
    slipId: null, awaitingPcCompany: true, pcTabKey: tabId, ...over };
}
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
  assign.mockReset().mockResolvedValue(undefined);
  autoAssign.mockReset().mockResolvedValue({ outcome: 'NONE' });
  customerById.mockReset().mockResolvedValue({ data: null });
  customerCreate.mockReset().mockImplementation(async (payload: { name: string }) => ({ data: { id: 501, name: payload.name } }));
  SESSION.current = liveSession();
  getSession.mockReset().mockImplementation(async () => SESSION.current);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function renderAndWaitForReceipt() {
  render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
  await waitFor(() => expect(getSession).toHaveBeenCalled(), { timeout: 8000 });
}

describe('🔴 会社待ちの受付へ、顧客欄で選んだ会社を指定する（2026-10-10 P0）', () => {
  it('会社待ち・この開単タブの受付: 選んだ会社を (受付, タブ, 顧客) で指定し、受付を読み直す', async () => {
    await renderAndWaitForReceipt();
    const readsBefore = getSession.mock.calls.length;
    SESSION.current = liveSession({ awaitingPcCompany: false, customerId: 22 });
    fireEvent.click(screen.getAllByText('pick-company')[0]);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('sess-A', tabId, 22, undefined));
    await waitFor(() => expect(getSession.mock.calls.length).toBeGreaterThan(readsBefore));
  });

  it('会社待ちでない受付には指定しない', async () => {
    SESSION.current = liveSession({ awaitingPcCompany: false });
    await renderAndWaitForReceipt();
    fireEvent.click(screen.getAllByText('pick-company')[0]);
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('🔴 会社待ちの受付で、顧客欄に会社名だけが入っている（大王 2026-10-10「系统自动建档，不要再按登記客户」）', () => {
  /* 現場の形: 新しい車号・顧客欄に会社名を手で入れて OCR へ（顧客は未選択）。客が OCR で「法人」を選ぶと受付は会社待ちになる。
     以前は「顧客登録」を押すまで OCR が進めなかった。いまは PC が自動で決める */
  const typedNewCompany = (name: string, extra: Record<string, unknown> = {}) =>
    store().updateTabFields(tabId, { plateNo: '1234', customerName: name, ...extra });

  it('同じ会社が無ければ、押さずに会社（CORPORATE）として作り AUTO_CREATED で受付へ指定する（車牌詳細も新しい客へ）', async () => {
    typedNewCompany('株式会社平野産業', { pendingPlateRegion: '多摩', pendingPlateClass: '480', pendingPlateKana: 'に', pendingInvoiceRegistration: 'T1234567890123' });
    await renderAndWaitForReceipt();
    await waitFor(() => expect(autoAssign).toHaveBeenCalledWith('sess-A', tabId, '株式会社平野産業', 'T1234567890123'), { timeout: 8000 });
    await waitFor(() => expect(customerCreate).toHaveBeenCalledTimes(1));
    expect(customerCreate.mock.calls[0][0]).toMatchObject({ name: '株式会社平野産業', plateNo: '1234', plateRegion: '多摩', plateClass: '480', plateKana: 'に', customerKind: 'CORPORATE' });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('sess-A', tabId, 501, 'AUTO_CREATED'));
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(501));
  });

  it('同じ会社が在れば（後端が指定済み）作らずにタブをその会社へ結ぶ', async () => {
    typedNewCompany('合成運送(株)');
    autoAssign.mockResolvedValue({ outcome: 'ASSIGNED', customerId: 22, sameNameCount: 1 });
    customerById.mockResolvedValue({ data: { id: 22, name: '合成運送（株）', customerKind: 'CORPORATE', plateNo: '1234' } });
    await renderAndWaitForReceipt();
    await waitFor(() => expect(store().getTab(tabId)?.customerId).toBe(22), { timeout: 8000 });
    expect(customerCreate).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('顧客名欄に焦点がある間（打っている途中）は動かず、離れたら 1 回だけ', async () => {
    await renderAndWaitForReceipt();
    const input = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')
      ?? screen.getAllByRole('textbox').find(el => (el as HTMLInputElement).placeholder?.includes('証明書')) as HTMLInputElement;
    act(() => input.focus());
    for (const name of ['平', '平野', '平野産', '株式会社平野産業']) {
      act(() => store().updateTabFields(tabId, { plateNo: '1234', customerName: name }));
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(autoAssign).not.toHaveBeenCalled();
    act(() => input.blur());
    await waitFor(() => expect(autoAssign).toHaveBeenCalledTimes(1), { timeout: 8000 });
    expect(autoAssign.mock.calls[0][2]).toBe('株式会社平野産業');
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(autoAssign).toHaveBeenCalledTimes(1);
    expect(customerCreate).toHaveBeenCalledTimes(1);
  });

  /* 🔴 A 審 P2: 「久野」と打って候補の「株式会社平野産業」を押す —— 焦点が離れて自動の計時が走っても、打った途中の名前で作らない */
  const customerInput = () => document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;

  it('焦点が離れた直後（400ms 以内）に候補から選び始め、選択が 400ms より遅くても、自動は動かず作らない（選んだ会社を手選びで指定）', async () => {
    // 登録番号が入っていると、候補の選択は顧客を読み直してから確定する（＝400ms より遅い選択）
    typedNewCompany('平野', { pendingInvoiceRegistration: 'T1234567890123' });
    customerById.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: {
      id: 22, name: '合成運送（株）', customerKind: 'CORPORATE', plateNo: '1234', invoiceRegistration: 'T1234567890123' } }), 1200)));
    await renderAndWaitForReceipt();
    const input = customerInput();
    act(() => input.focus());
    await new Promise(resolve => setTimeout(resolve, 100));
    act(() => input.blur());
    fireEvent.click(screen.getAllByText('pick-company')[0]);
    // 選択の読み直し（1.2 秒）より長く待つ —— その間に自動の計時（400ms）が過ぎても、打った途中の「久野」で問い合わせも作成もしない
    await new Promise(resolve => setTimeout(resolve, 1800));
    expect(customerById).toHaveBeenCalledWith(22);
    expect(autoAssign).not.toHaveBeenCalled();
    expect(customerCreate).not.toHaveBeenCalled();
  });

  it('自動の問い合わせ中に候補から選び始めたら、NONE が返っても作らない', async () => {
    typedNewCompany('平野');
    let release: (value: unknown) => void = () => {};
    autoAssign.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    await renderAndWaitForReceipt();
    await waitFor(() => expect(autoAssign).toHaveBeenCalledTimes(1), { timeout: 8000 });
    fireEvent.click(screen.getAllByText('pick-company')[0]);
    await act(async () => { release({ outcome: 'NONE' }); });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('sess-A', tabId, 22, undefined), { timeout: 8000 });
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(customerCreate).not.toHaveBeenCalled();
  });

  it('会社待ちでない受付（客がまだ法人を選んでいない）では何もしない（主档を作らない）', async () => {
    SESSION.current = liveSession({ awaitingPcCompany: false });
    typedNewCompany('株式会社平野産業');
    await renderAndWaitForReceipt();
    await new Promise(resolve => setTimeout(resolve, 800));
    expect(autoAssign).not.toHaveBeenCalled();
    expect(customerCreate).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '顧客登録' })).toBeNull();
  });

  it('自動で決められなかったら理由を出し、「顧客登録」の欄は出口として残る（押せば作って指定）', async () => {
    typedNewCompany('株式会社平野産業');
    autoAssign.mockRejectedValue({ response: { status: 409, data: { code: 'COUNTER_PC_COMPANY_NOT_ASSIGNABLE', message: 'この受付はすでに終了しています' } } });
    await renderAndWaitForReceipt();
    await waitFor(() => expect(autoAssign).toHaveBeenCalled(), { timeout: 8000 });
    expect(customerCreate).not.toHaveBeenCalled();
    // 同じ受付では自動は 1 回だけ（失敗の後に社名を直しても、勝手に作り直さない。出口は下の「顧客登録」）
    act(() => store().updateTabFields(tabId, { customerName: '株式会社平野産業 本社' }));
    await new Promise(resolve => setTimeout(resolve, 800));
    expect(autoAssign).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole('button', { name: '顧客登録' }));
    await waitFor(() => expect(customerCreate).toHaveBeenCalledTimes(1));
    expect(customerCreate.mock.calls[0][0]).toMatchObject({ customerKind: 'CORPORATE' });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('sess-A', tabId, 501, undefined));
  });
});
