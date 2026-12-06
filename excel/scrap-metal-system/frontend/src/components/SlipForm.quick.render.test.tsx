// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { answerDispatchPrompt, useCounterDeviceStore } from '../stores/useCounterDeviceStore';

import { useAuthStore } from '../stores/useAuthStore';
vi.setConfig({ testTimeout: 20000 });

const A_SESSION = vi.hoisted(() => ({ current: { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
  signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null as number | null } as Record<string, unknown> }));
const pushDisplay = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const request = vi.hoisted(() => vi.fn().mockResolvedValue('new-session'));
const getCustomer = vi.hoisted(() => vi.fn());
const getStatus = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const list = vi.hoisted(() => vi.fn());
const receipt = vi.hoisted(() => vi.fn());
const fillDeclared = vi.hoisted(() => vi.fn());
const createContact = vi.hoisted(() => vi.fn());
const attach = vi.hoisted(() => vi.fn().mockResolvedValue({ attempted: false }));
const slipCreate = vi.hoisted(() => vi.fn());
const printPdf = vi.hoisted(() => vi.fn().mockResolvedValue([222]));
const collect = vi.hoisted(() => vi.fn());
const stripCallbacks = vi.hoisted(() => ({ read: null as null | ((s: never) => void), collected: null as null | ((s: never) => void) }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    listCounterSessionsByTab: list,
    getCounterDetailsReceipt: receipt,
    requestCounterSession: request,
    pushCounterDisplay: pushDisplay,
    getCounterSession: vi.fn(async () => A_SESSION.current),
    collectCounterSession: collect,
    releaseCounterSessionFromTab: release,
    attachCounterSlip: attach,
    getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false } }),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}` }));
vi.mock('../api/customers', () => ({ customerApi: { fillDeclaredFields: fillDeclared, createContact, getById: getCustomer,
  listContacts: vi.fn().mockResolvedValue({ data: [] }), searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
  search: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/printPdf', () => ({ printSlipGroup: printPdf }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../api/idDocuments', async (orig) => {
  const real = await orig<typeof import('../api/idDocuments')>();
  return { ...real, idDocumentApi: { ...real.idDocumentApi, getStatus } };
});
vi.mock('./counter/ContactPickerDialog', () => ({ default: (p: { onPick: (v: null) => void }) => <button onClick={() => p.onPick(null)}>新しい担当者で受付</button> }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('./customer/CounterSessionStrip', async (orig) => {
  const real = await orig<typeof import('./customer/CounterSessionStrip')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => {
    stripCallbacks.read = props.onSessionRead ?? null;
    stripCallbacks.collected = props.onCollected;
    return <real.default {...props} />;
  } };
});
const quickDialog = vi.hoisted(() => ({ send: null as null | ((id?: string) => Promise<void>), props: null as null | Record<string, unknown> }));
vi.mock('./counter/CorporateQuickDialog', () => ({ default: (p: { onSend: (id?: string) => Promise<void> }) => {
  quickDialog.send = p.onSend; quickDialog.props = p; return <div data-testid="quick-dialog">quick</div>;
} }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const company = { id: 38, name: '架空会社', address: '架空の会社住所', phone: '000-0000-0038', customerKind: 'CORPORATE' };
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useCounterDeviceStore.setState({ state: { readiness: 'READY' }, dispatch: { deviceId: 'test-ipad', testMode: true }, confirmed: ['test-ipad', 'other-test-device', 'another-ipad', 'other-ipad'] /* 初回確認は済み（大王 2026-10-19 v2 ③） */ });
  list.mockReset().mockResolvedValue([]);
  receipt.mockReset().mockResolvedValue(null);
  request.mockReset().mockResolvedValue('new-session'); quickDialog.send = null; quickDialog.props = null; release.mockClear(); pushDisplay.mockClear(); attach.mockClear(); fillDeclared.mockReset().mockResolvedValue({data:{}});
  collect.mockReset().mockImplementation(async () => { A_SESSION.current = {...A_SESSION.current,collectedAt:'2026-09-30T10:00:00'}; return A_SESSION.current; });
  slipCreate.mockReset().mockImplementation(async (payload) => ({data:{...payload,id:222,slipNo:100222,version:1,status:'SAVED',totalAmount:1000,taxAmount:91,items:payload.items}}));
  printPdf.mockClear().mockResolvedValue([222]);
  getCustomer.mockReset().mockResolvedValue({ data: company });
  getStatus.mockReset().mockResolvedValue({ data: { customerKind: 'CORPORATE', copied: false } });
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerId: 38, customerName: company.name, plateNo: '1847', items: [{ productId: 7, productName: 'テスト鉄', amount: '5000', netWeight: '5', unitPrice: '1000', grossWeight: '', emptyWeight: '', dustRate: '', dustDeduction: '', weightDeduction: '' }] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mount() { render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />); }



async function openQuick() {
  fireEvent.click(await screen.findByTestId('corporate-quick-entry'));
  await screen.findByTestId('quick-dialog');
}

describe('🔴 送り先を選んでいない PC の法人快速（大王 2026-10-19 草稿 v2・A 審査 #981）', () => {
  it('並ぶ平板が居れば押せる。押すと送り先を選ばせ、選んだら確認窓へ進む', async () => {
    useCounterDeviceStore.setState({ dispatch: null, confirmed: [], prompt: null,
      candidates: [{ id: 'cand-1', name: '受付', testMode: true, registeredTerminalId: 'term-1' }] });
    mount();
    const entry = await screen.findByTestId('corporate-quick-entry');
    expect((entry as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(entry);
    await waitFor(() => expect(useCounterDeviceStore.getState().prompt?.kind).toBe('pick'));
    expect(screen.queryByTestId('quick-dialog')).toBeNull();
    await act(async () => { answerDispatchPrompt('cand-1'); });
    await screen.findByTestId('quick-dialog');
  });
  it('並ぶ平板が無ければ押せない（陰性対照）', async () => {
    useCounterDeviceStore.setState({ dispatch: null, confirmed: [], prompt: null, candidates: [] });
    mount();
    expect(((await screen.findByTestId('corporate-quick-entry')) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('法人快速受付の原子送信', () => {
  it('今回の車と会社だけを送り、既存担当者・個人情報を引き継がない', async () => {
    mount(); await openQuick();
    await act(async () => { await quickDialog.send?.(); });
    expect(request).toHaveBeenCalledOnce();
    const body = request.mock.calls[0][0];
    expect(body).toMatchObject({ customerId: 38, plateNo: '1847', receptionMode: 'CORPORATE_QUICK', verificationItems: [{ productId: 7, amount: 5000 }] });
    expect(JSON.parse(body.displayJson)).toMatchObject({ company: { name: company.name }, plateNo: '1847' });
    expect(JSON.parse(body.displayJson)).not.toHaveProperty('name');
    expect(JSON.parse(body.displayJson)).not.toHaveProperty('contact');
    expect(JSON.parse(body.displayJson)).not.toHaveProperty('returning');
    expect(JSON.parse(body.displayJson).company).not.toHaveProperty('address');
    expect(store().getTab(tabId)?.plateNo).toBe('1847');
    expect(createContact).not.toHaveBeenCalled(); expect(fillDeclared).not.toHaveBeenCalled();
  });
  it('未署名の普通受付を cancel/release なしで原子的に差し替える', async () => {
    A_SESSION.current = { id: 'old-unsigned', pcTabKey: tabId, customerId: 38, status: 'IN_PROGRESS', step: 'PROFILE' };
    list.mockResolvedValue([A_SESSION.current]);
    mount(); await waitFor(() => expect(list).toHaveBeenCalled()); await openQuick();
    await act(async () => { await quickDialog.send?.('verification-current'); });
    expect(request.mock.calls[0][0]).toMatchObject({ replaceUnsignedSessionId: 'old-unsigned', verificationId: 'verification-current' });
    expect(release).not.toHaveBeenCalled();
    expect(screen.queryByTestId('quick-dialog')).toBeNull();
  });
  it('送信失敗時は旧受付を破棄せず、再送も同じ旧IDを使う', async () => {
    A_SESSION.current = { id: 'old-failed', pcTabKey: tabId, customerId: 38, status: 'PENDING', step: 'IDENTITY' };
    list.mockResolvedValue([A_SESSION.current]); request.mockRejectedValueOnce(new Error('offline'));
    mount(); await openQuick();
    await act(async () => { await expect(quickDialog.send?.()).rejects.toThrow('offline'); });
    expect(release).not.toHaveBeenCalled(); expect(screen.getByTestId('quick-dialog')).toBeTruthy();
    await act(async () => { await quickDialog.send?.(); });
    expect(request.mock.calls[1][0].replaceUnsignedSessionId).toBe('old-failed');
  });
  it('確認窓を開いた後の品目変更を検知して送信しない', async () => {
    mount(); await openQuick();
    act(() => store().updateTabFields(tabId, { totalAmount: 9999 }));
    await act(async () => { await expect(quickDialog.send?.()).rejects.toThrow(); });
    expect(request).not.toHaveBeenCalled();
  });
  it('送信中に別車へ移った応答は新しいタブ資料を消さない', async () => {
    const inflight = pending<string>(); request.mockReturnValue(inflight.promise);
    mount(); await openQuick();
    let sent!: Promise<void>;
    act(() => { sent = quickDialog.send!(); });
    act(() => store().updateTabFields(tabId, { plateNo: '2367', customerName: '別の会社', customerId: 50 }));
    await act(async () => { inflight.resolve('late-quick'); await expect(sent).rejects.toThrow(); });
    expect(store().getTab(tabId)).toMatchObject({ plateNo: '2367', customerId: 50, customerName: '別の会社' });
    expect(fillDeclared).not.toHaveBeenCalled();
  });
});
