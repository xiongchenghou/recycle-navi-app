// @vitest-environment jsdom
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';

import { useAuthStore } from '../stores/useAuthStore';
import { toast } from 'sonner';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { isCounterSessionDiscarded } from '../utils/counterDiscardedSessions';
vi.setConfig({ testTimeout: 30000 });
configure({ asyncUtilTimeout: 8000 });

const A_SESSION = vi.hoisted(() => ({ current: { id: 'sess-A', status: 'COMPLETED', step: 'DONE', plateNo: '1234', intakeId: 55,
  signedAt: '2026-09-27T10:00:00', collectedAt: '2026-09-27T10:01:00', slipId: null as number | null } as Record<string, unknown> }));
const pushDisplay = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const request = vi.hoisted(() => vi.fn().mockResolvedValue('new-session'));
const getCustomer = vi.hoisted(() => vi.fn());
const getStatus = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const list = vi.hoisted(() => vi.fn());
const receipt = vi.hoisted(() => vi.fn());
const cancel = vi.hoisted(() => vi.fn());
const listContacts = vi.hoisted(() => vi.fn());
const readSession = vi.hoisted(() => vi.fn());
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
    getCounterSession: readSession, cancelCounterSession: cancel,
    collectCounterSession: collect,
    releaseCounterSessionFromTab: release,
    attachCounterSlip: attach,
    getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SIG', meta: { hasPressure: false } }),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id == null ? null : `data:image/png;base64,ID${id}` }));
vi.mock('../api/customers', () => ({ customerApi: { fillDeclaredFields: fillDeclared, createContact, getById: getCustomer,
  listContacts, searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }),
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
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;
const company = { id: 38, name: '架空会社', address: '架空の会社住所', phone: '000-0000-0038', customerKind: 'CORPORATE' };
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
  listContacts.mockReset().mockResolvedValue({ data: [] }); cancel.mockReset(); readSession.mockReset().mockImplementation(async () => A_SESSION.current); vi.mocked(toast.success).mockClear(); vi.mocked(toast.error).mockClear();
  receipt.mockReset().mockResolvedValue(null);
  request.mockReset().mockResolvedValue('new-session'); release.mockClear(); pushDisplay.mockClear(); attach.mockClear(); fillDeclared.mockReset().mockResolvedValue({data:{}});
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

/**
 * 🔴 取り消さずにお客様を切り替える（大王 2026-12-21「签名之前可以直接改客户、类型、司机，再按一下…当场切到新的人」）。
 * 勧めるかの判断は `utils/counterCustomerSwap.test.ts`。ここは開単頁の配線だけ: 渡す → 直す → 1 回押す → 同じ iPad へ
 * 「前の受付を置き換えて」と 1 回で送る（取消は飛ばない）。
 */
const person = { id: 50, name: '架空 花子', address: '架空の住所', customerKind: 'INDIVIDUAL' };
/** 捨てた受付の印は試験の間も残る（画面を読み直しても前の客を戻さないため）ので、受付の id は試験ごとに変える */
let turn = 0;
let oldId = '';
const live = (over: Record<string, unknown> = {}) => ({ id: oldId, pcTabKey: tabId, deviceId: 'test-ipad', customerId: 38, status: 'IN_PROGRESS', step: 'PROFILE',
  mode: 'PURCHASE', submittedJson: '{}', displayJson: '{"mode":"PURCHASE"}', signedAt: null, collectedAt: null, slipId: null, intakeId: null, deviceOnline: true, ...over });
const swapButton = () => screen.findByTestId('zone-swap');
async function handOver() {
  oldId = `sess-old-${++turn}`;
  store().updateTabFields(tabId, { customerId: 38, customerName: company.name, customerKindChoice: undefined, operatorPickedCustomerId: undefined });
  request.mockResolvedValueOnce(oldId);
  A_SESSION.current = live();
  mount();
  await act(async () => { fireEvent.click(await screen.findByTestId('counter-handoff')); });
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  await screen.findByTestId('zone-trio');
}
function pickPerson() {
  getCustomer.mockResolvedValue({ data: person });
  getStatus.mockResolvedValue({ data: { customerKind: 'INDIVIDUAL', copied: false } });
  act(() => store().updateTabFields(tabId, { customerId: 50, operatorPickedCustomerId: 50, customerName: person.name }));
}

describe('渡した後にお客様を直す', () => {
  it('直していない間は、今までどおり 3 つの釦だけ', async () => {
    await handOver();
    expect(screen.queryByTestId('zone-swap')).toBeNull();
  });

  it('🔴 客を選び直して 1 回押すと、同じ iPad へ前の受付を置き換えて送る（取消・解放は飛ばない）', async () => {
    await handOver(); pickPerson();
    const button = await swapButton();
    expect(button.textContent).toBe('架空 花子 様に切替');
    expect(button.getAttribute('title')).toContain('架空会社');
    // 送り先を選び直していても、いま接客中の台のまま
    act(() => useCounterDeviceStore.setState({ dispatch: { deviceId: 'other-ipad', testMode: true } }));
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1][0]).toMatchObject({ customerId: 50, replaceUnsignedSessionId: oldId, deviceId: 'test-ipad', pcTabKey: tabId });
    expect(cancel).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('iPad を切り替えました'));
    expect(isCounterSessionDiscarded(tabId, oldId), '前の受付の遅い応答を拾わない').toBe(true);
    expect(screen.queryByTestId('zone-swap')).toBeNull();
    expect(store().getTab(tabId)).toMatchObject({ customerId: 50, customerName: person.name });
  });

  it('最初に渡す時は、前の受付を置き換える指定を付けない', async () => {
    await handOver();
    expect(request.mock.calls[0][0].replaceUnsignedSessionId).toBeUndefined();
  });

  it('🔴 押した瞬間にもう署名済みなら送らない（前の人の受付はそのまま）', async () => {
    await handOver(); pickPerson();
    const button = await swapButton();
    readSession.mockResolvedValue(live({ signedAt: '2026-12-21T10:00:00', step: 'DETAILS' }));
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(vi.mocked(toast.error).mock.calls.flat().join()).toContain('もう切り替えられません'));
    expect(request).toHaveBeenCalledOnce();
    expect(isCounterSessionDiscarded(tabId, oldId)).toBe(false);
  });

  it('🔴 後端に断られたら前の受付を捨てない。もう一度押せる', async () => {
    await handOver(); pickPerson();
    request.mockRejectedValueOnce(new Error('synthetic refusal'));
    await act(async () => { fireEvent.click(await swapButton()); });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(isCounterSessionDiscarded(tabId, oldId)).toBe(false);
    await act(async () => { fireEvent.click(await swapButton()); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(request.mock.calls[2][0].replaceUnsignedSessionId).toBe(oldId);
  });

  it('快捷键でも切り替わる。釦が出ていない時は何もしない', async () => {
    await handOver();
    const press = () => act(async () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'counterSwapCustomer' })); });
    await press();
    expect(request).toHaveBeenCalledOnce();
    pickPerson(); await swapButton();
    await press();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });
});

describe('選び直す途中の「お名前が一致しません」', () => {
  it('🔴 氏名の欄に打っている間は窓をかぶせない。欄を離れても違うままなら今までどおり聞く', async () => {
    await handOver();
    const declared = live({ submittedJson: JSON.stringify({ declared: { name: '見本 太郎' } }) });
    const input = screen.getByPlaceholderText<HTMLInputElement>('証明書で自動確認（手動は検索）');
    act(() => { input.focus(); store().updateTabFields(tabId, { customerName: '見本 花子' }); });
    act(() => stripCallbacks.read?.(declared as never));
    expect(screen.queryByText('お名前が一致しません')).toBeNull();
    act(() => { input.blur(); });
    act(() => stripCallbacks.read?.(declared as never));
    expect(await screen.findByText('お名前が一致しません')).toBeTruthy();
  });

  it('🔴 客を選び直して切り替えの釦が出ている間は、前の人の氏名で聞かない（切り替えが前の受付ごと片づける）', async () => {
    await handOver();
    pickPerson();
    await swapButton();
    act(() => stripCallbacks.read?.(live({ submittedJson: JSON.stringify({ declared: { name: '見本 太郎' } }) }) as never));
    expect(screen.queryByText('お名前が一致しません')).toBeNull();
    expect(store().getTab(tabId)?.customerName).toBe(person.name);
  });
});

describe('渡した後に会社の司機を直す', () => {
  it('🔴 「本次司机」で別の司機を押すと切り替えの釦が出て、押せばその司機の受付になる', async () => {
    listContacts.mockResolvedValue({ data: [
      { id: 77, customerId: 38, name: '合成運転手', phone: '0000000077', primary: false },
      { id: 78, customerId: 38, name: '合成二人目', phone: '0000000078', primary: false }] });
    await handOver();
    fireEvent.click(await screen.findByTestId('driver-pick-78'));
    const button = await swapButton();
    expect(button.textContent).toBe('合成二人目 様に切替');
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1][0]).toMatchObject({ customerId: 38, replaceUnsignedSessionId: oldId });
    expect(JSON.parse(request.mock.calls[1][0].displayJson).contact).toMatchObject({ id: 78, name: '合成二人目' });
    await waitFor(() => expect(screen.queryByTestId('zone-swap')).toBeNull());
  });
});

describe('後端の断り', () => {
  it('🔴 後端が書いた理由をそのまま出す（こちらの決まり文句で上書きしない）', async () => {
    await handOver(); pickPerson();
    request.mockRejectedValueOnce(Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: { message: '合成の断り文句' } } }));
    await act(async () => { fireEvent.click(await swapButton()); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('合成の断り文句'));
    expect(store().getTab(tabId)?.customerId, '選び直した客はそのまま残す').toBe(50);
  });
});

describe('渡した後に「個人／法人」を直す', () => {
  it('🔴 押しても伝票の区分はまだ変えず、切り替えが済んでから書く（明細の送信だけ先に新しい区分にならない）', async () => {
    await handOver();
    const individual = await screen.findByTestId('customer-kind-INDIVIDUAL') as HTMLButtonElement;
    await waitFor(() => expect(individual.disabled).toBe(false));
    act(() => { fireEvent.click(individual); });
    expect(store().getTab(tabId)?.customerKindChoice).toBeUndefined();
    const button = await swapButton();
    expect(button.textContent).toBe('個人に切替');
    await act(async () => { fireEvent.click(button); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(request.mock.calls[1][0]).toMatchObject({ customerId: 38, replaceUnsignedSessionId: oldId });
    expect(JSON.parse(request.mock.calls[1][0].displayJson).company).toBeUndefined();
    await waitFor(() => expect(store().getTab(tabId)?.customerKindChoice).toMatchObject({ kind: 'INDIVIDUAL', customerId: 38 }));
  });

  it('🔴 切り替えを送っている間は区分を押せない（途中で押し戻しても前の選択で送られるため）。断られたらまた押せる', async () => {
    await handOver();
    const kind = (k: string) => screen.getByTestId(`customer-kind-${k}`) as HTMLButtonElement;
    await waitFor(() => expect(kind('INDIVIDUAL').disabled).toBe(false));
    act(() => { fireEvent.click(kind('INDIVIDUAL')); });
    const button = await swapButton();
    let answer: (v: unknown) => void = () => {};
    readSession.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await act(async () => { fireEvent.click(button); });
    expect(kind('CORPORATE').disabled).toBe(true);
    expect(kind('INDIVIDUAL').disabled).toBe(true);
    request.mockRejectedValueOnce(new Error('offline'));
    readSession.mockImplementation(async () => A_SESSION.current);
    await act(async () => { answer(live()); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(kind('CORPORATE').disabled).toBe(false));
  });

  it('もとの区分へ押し戻せば、切り替えの釦は消える', async () => {
    await handOver();
    await waitFor(() => expect((screen.getByTestId('customer-kind-INDIVIDUAL') as HTMLButtonElement).disabled).toBe(false));
    act(() => { fireEvent.click(screen.getByTestId('customer-kind-INDIVIDUAL')); });
    await swapButton();
    act(() => { fireEvent.click(screen.getByTestId('customer-kind-CORPORATE')); });
    await waitFor(() => expect(screen.queryByTestId('zone-swap')).toBeNull());
    expect(request).toHaveBeenCalledOnce();
  });

  it('署名した後は今までどおり押せない', async () => {
    await handOver();
    readSession.mockResolvedValue(live({ signedAt: '2026-12-21T10:00:00', step: 'DETAILS' }));
    await waitFor(() => expect((screen.getByTestId('customer-kind-INDIVIDUAL') as HTMLButtonElement).disabled).toBe(true));
    expect(screen.queryByTestId('zone-swap')).toBeNull();
  });
});

/**
 * 客が署名に入ったら、同じ格の見出しで「先に用意できます」と言う（大王 2026-12-21 第 3 批）。
 * 出す・出さないの判断は `utils/counterCashPrep.test.ts`。ここは受付 → 見出し → 額の変わり目の配線だけ。
 */
describe('署名に入ったら現金を先に用意できると言う', () => {
  const box = () => screen.getByTestId('rail-money');
  const label = () => box().querySelector('.rail-co__money-label > span')!.textContent;
  const feed = (over: Record<string, unknown>) => act(() => stripCallbacks.read!({ ...live(over), id: oldId } as never));
  const row = (amount: string, grossWeight = '5') => [{ productId: 7, productName: 'テスト鉄', amount, netWeight: grossWeight, unitPrice: '1000', grossWeight, emptyWeight: '', dustRate: '', weightDeduction: '' }];
  const amountIs = (n: number, items = row(String(n), String(n / 1000))) => act(() => store().updateTabFields(tabId, { customerId: 38, items: items as never, totalAmount: n, taxAmount: 0, paymentMethod: 'CASH' }));

  it('🔴 署名の頁で見出しが替わり、客へ送った後に額が変わったらそう言う。格も額の字も 1 つのまま', async () => {
    await handOver(); amountIs(5000);
    feed({ step: 'PROFILE' });
    expect(label()).toBe('お渡しする現金'); expect(box().dataset.prep).toBeUndefined();
    feed({ step: 'SIGNATURE' });
    expect(label()).toBe('先に用意できます'); expect(box().dataset.prep).toBe('ready');
    expect(box().textContent).toContain('¥5,000');
    amountIs(6000);
    expect(label(), 'まだ送っていない間は打ち足しただけ').toBe('先に用意できます');
    feed({ step: 'DETAILS', signedAt: '2026-12-21T10:00:00', details: { rev: 'r1', total: 6000 } });
    amountIs(8000);
    expect(label()).toBe('金額が変わりました'); expect(box().dataset.prep).toBe('changed');
    expect(box().textContent).toContain('¥8,000');
    expect(screen.getAllByTestId('slip-handover-amount')).toHaveLength(1);
  });

  it('品名だけ入れた行が残っている間は言わない', async () => {
    await handOver(); amountIs(5000, [...row('5000'), { ...row('')[0], grossWeight: '', unitPrice: '', productName: '打ちかけ' }]);
    feed({ step: 'SIGNATURE' });
    expect(box().dataset.prep).toBeUndefined();
  });
});
