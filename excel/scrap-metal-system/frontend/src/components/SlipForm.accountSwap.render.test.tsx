// @vitest-environment jsdom
import { forgetClosedCounterTab } from '../utils/counterTabClose';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
vi.setConfig({ testTimeout: 20000 });
const SESSION = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const swapApi = vi.hoisted(() => vi.fn());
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
    swapCounterAccount: swapApi,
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
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onSelect }: { onSelect: (c: unknown) => void }) =>
  <button onClick={() => onSelect({ id: 22, name: '合成運送（株）', customerKind: 'CORPORATE', plateNo: '1234' })}>pick-company</button> }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
import { toast } from 'sonner';
import SlipForm from './SlipForm';
import { profileChoiceTabPatch, type TransactionProfileChoice } from '../utils/counterTransactionProfile';
import type { CounterSession } from '../api/counter';

/*
 * 裁定 96（大王 11-06 D 稿 LcieJNqu6SHEYvu7TkF94f）: PC の個人 A と証件の人 B が別人で、後端が B へ替えた受付。
 * タブを B へ移し、月結だけ現金へ戻し、浮き条の釦で A へ戻せる／また B へ替えられる。
 */
const store = () => useSlipTabStore.getState();
let tabId: string;
const SHA = 'a'.repeat(64);
const base = () => ({ id: 'sess-A', status: 'IN_PROGRESS', step: 'CONFIRM', plateNo: '1234', intakeId: 55, signedAt: null, collectedAt: null,
  slipId: null, pcTabKey: tabId });
const onB = (version = 'v1') => ({ ...base(), customerId: 20, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 20,
  swappedFrom: { customerId: 10, created: true, version, orderName: '合成 太郎' } }) });
const onA = () => ({ ...base(), customerId: 10, identityResolution: JSON.stringify({ outcome: 'SEPARATE_VISITOR',
  visitor: { version: 'v2', sessionId: 'sess-A', accountId: 10, intakeId: 55, sha256: SHA, pcTabKey: tabId, plateNo: '1234', orderName: '合成 太郎',
    returnedFromDocumentCustomer: true, person: { name: '鈴木 一郎', address: '東京都', phone: '09000000000' } },
  nameChoice: { version: 'c1', visitorVersion: 'v2', choice: 'ORDER_NAME', name: '合成 太郎' },
  documentCustomerResolution: { outcome: 'ONE', customerId: 20, swappedFrom: { customerId: 10, created: true, version: 'v1' } } }) });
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
  store().updateTabFields(tabId, { plateNo: '1234', customerId: 10, customerName: '合成 太郎', paymentMethod: 'MONTHLY' });
  customerById.mockReset().mockImplementation(async (id: number) => ({ data: id === 20
    ? { id: 20, name: '鈴木 一郎', customerKind: 'INDIVIDUAL', plateNo: '1234', paymentDefaultConfirmed: true, defaultPaymentMethod: 'MONTHLY' }
    : { id: 10, name: '合成 太郎', customerKind: 'INDIVIDUAL', plateNo: '1234', paymentDefaultConfirmed: true, defaultPaymentMethod: 'MONTHLY' } }));
  SESSION.current = onB();
  getSession.mockReset().mockImplementation(async () => SESSION.current);
  swapApi.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const tab = () => store().getTab(tabId)!;
const bar = () => screen.findByTestId('account-swap-bar', {}, { timeout: 8000 });
/** この客を引く読込だけ止める（他の読込が同じ客を引いても一緒に止まる）。返した関数で放す */
const holdCustomerRead = (id: number) => {
  const real = customerById.getMockImplementation()!;
  let open: () => void = () => {};
  const gate = new Promise<void>(resolve => { open = resolve; });
  customerById.mockImplementation(async (asked: number) => { if (asked === id) await gate; return real(asked); });
  return open;
};

describe('🔴 裁定 96: 証件の方へ替えた受付', () => {
  it('タブを B へ移し、月結を現金へ戻して一言言う（B に月結があっても月結にしない）・旧い知らせと別人窓は出さない', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    expect(tab().customerId).toBe(20);
    expect(tab().paymentMethod).toBe('CASH');
    expect(screen.getByTestId('account-swap-text').textContent).toContain('鈴木 一郎');
    expect(screen.getByTestId('account-swap-pay')).toBeTruthy();
    expect(screen.getByTestId('account-swap-action').textContent).toContain('合成 太郎');
    expect(screen.queryByTestId('verified-switch-notice')).toBeNull();
    expect(screen.queryByText(/別の方|別人/)).toBeNull();
  });

  it('🔴 「A に戻す」→ A・注文の名前・月結へ戻す、「B に替える」→ また B・現金', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    swapApi.mockImplementationOnce(async () => { SESSION.current = onA(); return { customerId: 10, version: 'v2' }; });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(tab().customerId).toBe(10), { timeout: 8000 });
    expect(swapApi).toHaveBeenCalledWith('sess-A', { pcTabKey: tabId, expectedVersion: 'v1', target: 'ORIGINAL' });
    await waitFor(() => expect(screen.getByTestId('account-swap-action').textContent).toContain('鈴木 一郎'), { timeout: 8000 });
    expect(tab().customerName).toBe('合成 太郎');
    expect(tab().paymentMethod).toBe('MONTHLY');
    expect(screen.getByTestId('account-swap-pay')).toBeTruthy();

    swapApi.mockImplementationOnce(async () => { SESSION.current = onB('v3'); return { customerId: 20, version: 'v3' }; });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(tab().customerId).toBe(20), { timeout: 8000 });
    expect(swapApi).toHaveBeenLastCalledWith('sess-A', { pcTabKey: tabId, expectedVersion: 'v2', target: 'DOCUMENT' });
    expect(tab().paymentMethod).toBe('CASH');
  });

  it('🔴 操作員が手で付款を変えていたら A へ戻しても動かさない', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    store().updateTabFields(tabId, { paymentMethod: 'TRANSFER', paymentMethodPicked: true });
    swapApi.mockImplementationOnce(async () => { SESSION.current = onA(); return { customerId: 10, version: 'v2' }; });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(tab().customerId).toBe(10), { timeout: 8000 });
    await waitFor(() => expect(tab().accountSwapMemo?.direction).toBe('RETURNED'), { timeout: 8000 });
    expect(tab().paymentMethod).toBe('TRANSFER');
    expect(screen.queryByTestId('account-swap-pay')).toBeNull();
  });

  it('🔴 客を引いている間に押した付款は上書きしない（B へ替える）', async () => {
    const release = holdCustomerRead(20);
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(customerById).toHaveBeenCalledWith(20), { timeout: 8000 });
    expect(tab().customerId).toBe(10);
    store().updateTabFields(tabId, { paymentMethod: 'TRANSFER', paymentMethodPicked: true });
    release();
    await bar();
    expect(tab().customerId).toBe(20);
    expect(tab().paymentMethod).toBe('TRANSFER');
    expect(tab().paymentMethodPicked).toBe(true);
    expect(screen.queryByTestId('account-swap-pay')).toBeNull();
  });

  it('🔴 客を引いている間に現金を押したら A へ戻しても月結へ戻さない', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    const release = holdCustomerRead(10);
    swapApi.mockImplementationOnce(async () => { SESSION.current = onA(); return { customerId: 10, version: 'v2' }; });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(customerById).toHaveBeenLastCalledWith(10), { timeout: 8000 });
    expect(tab().customerId).toBe(20);
    store().updateTabFields(tabId, { paymentMethod: 'CASH', paymentMethodPicked: true });
    release();
    await waitFor(() => expect(tab().accountSwapMemo?.direction).toBe('RETURNED'), { timeout: 8000 });
    expect(tab().paymentMethod).toBe('CASH');
    expect(tab().paymentMethodPicked).toBe(true);
  });

  it('🔴 手打ちの名前で A へ戻したら、収下後の既定（A の登録名）で上書きさせない（裁定 13）', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    const typedA = () => { const session = onA(); const r = JSON.parse(session.identityResolution); r.visitor.orderName = '手打ちの別表記';
      return { ...session, identityResolution: JSON.stringify(r) }; };
    swapApi.mockImplementationOnce(async () => { SESSION.current = typedA(); return { customerId: 10, version: 'v2' }; });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(tab().accountSwapMemo?.direction).toBe('RETURNED'), { timeout: 8000 });
    expect(tab().customerName).toBe('手打ちの別表記');
    const registered = { choiceRev: 'r1', name: { value: '合成 太郎' }, address: { value: '東京都' } } as unknown as TransactionProfileChoice;
    const patch = profileChoiceTabPatch(SESSION.current as unknown as CounterSession, tab(), registered);
    expect(patch?.transactionProfileChoice).toBe(registered);
    expect(patch).not.toHaveProperty('customerName');
  });

  it('登録名のまま A へ戻したら「手で直した」印を付けない', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    swapApi.mockImplementationOnce(async () => { SESSION.current = onA(); return { customerId: 10, version: 'v2' }; });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(tab().accountSwapMemo?.direction).toBe('RETURNED'), { timeout: 8000 });
    expect(tab().counterNameCorrection).toBeUndefined();
  });

  it('🔴 後端が拒んだら何も変えない（B のまま・条も残る）', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await bar();
    swapApi.mockRejectedValueOnce({ response: { status: 409, data: { message: '伝票を保存した後は名義を替えられません' } } });
    fireEvent.click(screen.getByTestId('account-swap-action'));
    await waitFor(() => expect(swapApi).toHaveBeenCalled());
    await waitFor(() => expect(toast.error).toHaveBeenCalled(), { timeout: 8000 });
    expect(tab().customerId).toBe(20);
    expect(tab().paymentMethod).toBe('CASH');
    expect(screen.getByTestId('account-swap-bar')).toBeTruthy();
  });

  it('🔴 保存済みのタブは替えない', async () => {
    store().updateTabFields(tabId, { savedSlipId: 77 });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await waitFor(() => expect(getSession).toHaveBeenCalled(), { timeout: 8000 });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(tab().customerId).toBe(10);
    expect(tab().paymentMethod).toBe('MONTHLY');
    expect(screen.queryByTestId('account-swap-bar')).toBeNull();
  });
});
