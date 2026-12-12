import { forgetClosedCounterTab } from '../utils/counterTabClose';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import type { CreateSlipRequest, Customer } from '../types';
import type { CounterSession } from '../api/counter';

const api = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn(), search: vi.fn(),
  create: vi.fn(), update: vi.fn(), updatePlateDetails: vi.fn(), listSalesPartners: vi.fn(), fillDeclaredFields: vi.fn(), setDefaultPaymentMethod: vi.fn(),
  findByInvoiceRegistration: vi.fn(), findSameName: vi.fn() }));
const liveCounter = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), collect: vi.fn(), attach: vi.fn(), session: null as CounterSession | null }));
const counter = vi.hoisted(() => ({request:vi.fn(), read:vi.fn(), attach:vi.fn(), collect:vi.fn(), push:vi.fn()}));
const profileApi = vi.hoisted(() => ({ get: vi.fn(), choose: vi.fn() }));
const slipCreate = vi.hoisted(() => vi.fn());
const scaleLink = vi.hoisted(() => vi.fn());
vi.mock('../api/scale', async importOriginal => {
  const real = await importOriginal<typeof import('../api/scale')>();
  return { ...real, scaleApi: { ...real.scaleApi, linkSlip: scaleLink } };
});
const slipUpdate = vi.hoisted(() => vi.fn());
const printPdf = vi.hoisted(() => vi.fn());
const executeActions = vi.hoisted(() => vi.fn());
const agent = vi.hoisted(() => ({ status: vi.fn(), request: vi.fn(), read: vi.fn(), receipt: vi.fn(),
  printResult: vi.fn(), markPrinted: vi.fn() }));
/* 代理打印は 2026-10-10 に止めた（utils/agentPrintSwitch.ts）。この試験群は眠らせた仕組みを守り続けるので既定で「使える」にし、
   止めた後の振る舞い（いつも Chrome・案内を出さない）は末尾の describe が false にして見る */
const agentSwitch = vi.hoisted(() => ({ available: true }));
vi.mock('../utils/agentPrintSwitch', () => ({ get AGENT_PRINT_AVAILABLE() { return agentSwitch.available; } }));
vi.mock('../api/slipContinuation', () => ({ fetchContinuationPlan: vi.fn().mockResolvedValue([7, 1]) }));
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, update: slipUpdate, executeActions, salePriceReferences:vi.fn().mockResolvedValue({data:[]}),
  requestAgentPrint: agent.request, getAgentPrint: agent.read,
  markPrinted: agent.markPrinted, printResult: agent.printResult,
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/printPdf', () => ({ printSlipGroup: printPdf }));
const printReadyChime = vi.hoisted(() => vi.fn(() => 'played'));
vi.mock('../utils/arrivalChime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/arrivalChime')>(), playPrintReadyChime: printReadyChime }));
vi.mock('../api/idDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('../api/idDocuments')>(),
  scannerAgentApi: { status: agent.status },
  idDocumentApi: { ... (await importOriginal<typeof import('../api/idDocuments')>()).idDocumentApi, getStatus:vi.fn().mockResolvedValue({data:{customerKind:'INDIVIDUAL'}}) },
}));
vi.mock('../api/counter', async importOriginal => ({
  ...await importOriginal<typeof import('../api/counter')>(),
  // Existing receipts model the controlled older server; new profile behavior is tested separately.
  getCounterTransactionProfile: profileApi.get, chooseCounterTransactionProfile: profileApi.choose,
  getCounterDetailsReceipt: agent.receipt, requestCounterSession:counter.request, pushCounterDisplay:counter.push,
  getCounterSession: (id:string) => id === 'sale-receipt' ? counter.read(id) : liveCounter.read(id),
  collectCounterSession: (id:string) => id === 'sale-receipt' ? counter.collect(id) : liveCounter.collect(id),
  attachCounterSlip: (id:string, ...args:unknown[]) => id === 'sale-receipt' ? counter.attach(id,...args) : liveCounter.attach(id,...args),
  listCounterSessionsByTab: liveCounter.list,
  getCounterSignature: vi.fn().mockResolvedValue({ pngBase64: 'SYNTHETIC', meta: { hasPressure: false } }),
}));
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
const stripCancel = vi.hoisted(() => ({ fn: null as null | ((id: string, phase: 'start' | 'done' | 'failed') => void) }));
vi.mock('./customer/CounterSessionStrip', async (orig) => {
  const real = await orig<typeof import('./customer/CounterSessionStrip')>();
  return { ...real, default: (props: Parameters<typeof real.default>[0]) => {
    stripCancel.fn = props.onOperatorCancel ?? null;
    return <real.default {...props} />;
  } };
});
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: ({ onPick }: { onPick: (number: string, meta: object) => void }) =>
  <button onClick={() => onPick('T1234567890123', {})}>Pick registration</button> }));
vi.mock('./CustomerSearchDropdown', () => ({ default: ({ onSelect }: { onSelect: (candidate: Customer) => void }) =>
  <><button onClick={() => onSelect({ ...B, name: '入力客', plateNo: '1234' })}>選択 同名既存B</button>
    <button onClick={() => onSelect({ ...B, name: '月結既定法人', defaultPaymentMethod: 'MONTHLY', paymentDefaultConfirmed: false })}>選択 月結既定法人</button>
    <button onClick={() => onSelect({ ...B, name: '月結履歴法人', defaultPaymentMethod: 'CASH', hasMonthlyHistory: true, paymentDefaultConfirmed: false })}>選択 月結履歴法人</button>
    <button onClick={() => onSelect({ ...B, name: '月結判断済法人', defaultPaymentMethod: 'MONTHLY', hasMonthlyHistory: true, paymentDefaultConfirmed: true })}>選択 月結判断済法人</button>
    <button onClick={() => onSelect({ ...B, name: '現金判断済法人', defaultPaymentMethod: 'CASH', hasMonthlyHistory: true, paymentDefaultConfirmed: true })}>選択 現金判断済法人</button>
    <button onClick={() => onSelect({ ...B, name: '普通の法人', defaultPaymentMethod: null, hasMonthlyHistory: false, paymentDefaultConfirmed: false })}>選択 普通の法人</button></> }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
import SlipForm from './SlipForm';
import { counterDetailsSnapshot } from '../utils/counterDetailsSnapshot';
import { AUTO_PRINT_ENABLED_KEY, resetAutoPrintAttemptsForTest, saveAutoPrintEnabled } from '../utils/slipAutoPrint';
import { toast } from 'sonner';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
const current = () => store().tabs.find(tab => tab.id === tabId)!;
const customer = (id: number, name: string): Customer => ({ id, name, plateNo: '1234', region: '', features: '', invoiceRegistration: '' });
const A = customer(1, '候補Ａ'); const B = customer(2, '履歴Ｂ');
function worksheet(isActive = true) { return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive={isActive} />); }
const values = new Map<string, string>();
function confirmedReceipt() {
  const tab = current(); const rev = counterDetailsSnapshot(tab, { segments: [], segmentAmounts: [] }).detailsRev;
  return { id: 'session-A', slipId: tab.savedSlipId, status: 'COMPLETED', detailsConfirmedAt: 'now',
    details: { rev, confirmedRev: rev, total: tab.totalAmount, confirmedTotal: tab.totalAmount } };
}
function savedOrder() {
  store().updateTabFields(tabId, { customerId: A.id, customerName: A.name, customerNameKana: 'かな',
    customerInvoiceRegistration: '', savedSlipId: 77, savedSlipNo: 77, slipStatus: 'SAVED', isDirty: false });
}
// Synthetic API boundary: all test rows are 3 kg at 100 yen, no deductions.
function savedResponse(id: number, request: CreateSlipRequest) {
  return { data: { id, slipNo: 900000 + id, customerId: A.id, version: 2, status: 'SAVED',
    slipType: 'PURCHASE', paymentMethod: 'CASH', taxRate: 10,
    totalAmount: request.items.length * 300, taxAmount: request.items.length === 7 ? 191 : 27,
    items: request.items.map((item, index) => ({ ...item, id: id * 10 + index, slipId: id,
      netWeight: 3, amount: 300 })) } };
}
beforeEach(async () => {
  // 各合成ケースの受付占用追跡を隔離する。製品の解放門は変えない。
  useSlipTabStore.getState().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  vi.useFakeTimers(); vi.clearAllMocks();
  slipUpdate.mockReset();
  profileApi.get.mockReset().mockRejectedValue({response:{status:404}});
  profileApi.choose.mockReset().mockRejectedValue(new Error('unexpected profile choice'));
  liveCounter.session = null; liveCounter.list.mockReset().mockResolvedValue([]);
  liveCounter.read.mockReset().mockImplementation(async () => liveCounter.session);
  liveCounter.collect.mockReset().mockImplementation(async () => { liveCounter.session = { ...liveCounter.session!, collectedAt: 'collected' }; return liveCounter.session; });
  liveCounter.attach.mockReset().mockImplementation(async (_session, slipId) => { liveCounter.session = { ...liveCounter.session!, slipId }; return { attempted: true, handedOver: true }; });
  api.fillDeclaredFields.mockResolvedValue({ data: { filled: [], kept: [], customer: {} } });
  const moduleName = 'node:crypto';
  const { webcrypto, createHash } = await import(/* @vite-ignore */ moduleName);
  // The render checks use synchronous SHA-256 beneath a resolved WebCrypto-shaped API,
  // so assertions wait for UI state, not a separate crypto worker's wall clock.
  vi.stubGlobal('crypto', { randomUUID: () => webcrypto.randomUUID(), subtle: {
    digest: async (_algorithm: string, data: Uint8Array) => {
      const bytes = createHash('sha256').update(data).digest();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  } });
  vi.stubGlobal('navigator', Object.create(window.navigator, { locks: { configurable: true,
    value: { request: vi.fn(async (_name: string, _options: object, callback: () => unknown) => callback()) },
  } }));
  useCounterDeviceStore.setState({dispatch:null,state:null, confirmed: ['test-ipad', 'other-test-device', 'another-ipad', 'other-ipad'] /* 初回確認は済み（大王 2026-10-19 v2 ③） */});
  counter.request.mockReset().mockResolvedValue('sale-receipt');counter.read.mockReset().mockImplementation(()=>Promise.resolve({id:'sale-receipt',pcTabKey:tabId,mode:'SALE',status:'IN_PROGRESS',step:'DETAILS'}));
  counter.attach.mockReset().mockResolvedValue({attempted:false,handedOver:false});counter.collect.mockReset();counter.push.mockReset().mockResolvedValue(undefined);
  values.clear(); resetAutoPrintAttemptsForTest();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn((key: string) => { values.delete(key); }), clear: vi.fn(() => values.clear()) });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 20, y: 20, left: 20, top: 20, right: 820, bottom: 620, width: 800, height: 600, toJSON() {} });
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipActionStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  useSlipActionStore.getState().setAll({ doPrint: true, doEmail: false, doLine: false, doSlack: false, doLedger: false, doSaleRecord: false });
  store().closeAllTabs(); tabId = store().activeTabId;
  usePrintCueStore.getState().setBackgroundPrint(tabId, null);
  store().updateTabFields(tabId, { customerName: '入力客', plateNo: '1234', operatorName: '担当' });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
  api.getById.mockImplementation(id => Promise.resolve({ data: id === 1 ? A : B }));
  api.searchByPlateExact.mockResolvedValue({ data: [A, B] });
  api.listSalesPartners.mockResolvedValue({ data: [] });
  api.update.mockResolvedValue({ data: A });
  api.updatePlateDetails.mockResolvedValue({ data: A });
  printPdf.mockResolvedValue([77]);
  agent.status.mockResolvedValue({ data: { online: true, slipPrintSupported: true } });
  agent.request.mockResolvedValue({ data: { jobId: 'job-A', status: 'ACCEPTED', slipIds: [77] } });
  agent.read.mockImplementation((slipId: number, jobId: string | number) => Promise.resolve({ data: { jobId, status: 'ACCEPTED', slipIds: [slipId] } }));
  agent.receipt.mockImplementation(() => Promise.resolve(confirmedReceipt()));
  agent.printResult.mockResolvedValue({ data: {} });
  agent.markPrinted.mockResolvedValue({ data: { id: 77, version: 2, status: 'PRINTED' } });
  executeActions.mockResolvedValue({ data: {} });
  slipUpdate.mockReset();
  slipCreate.mockReset();
  scaleLink.mockReset(); scaleLink.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('actual SlipForm agent print wiring', () => {
  // 大王 2026-11-25「销售时，客户在OCR上签字后，不自动打印…应该了是自动打印啊」
  it('SALE auto-prints once after the customer confirmed this version on the iPad', async () => {
    savedOrder(); store().updateTabFields(tabId, {slipType:'SALE',taxRate:10});
    store().updateTabFields(tabId, {isDirty:false});
    values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(agent.request.mock.calls[0][1].requestKey).toMatch(/^auto-/);
    expect(agent.request.mock.calls[0][1].expectedDetailsRevision).toContain('"mode":"SALE"');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
  });
  it('SALE not confirmed by the customer never auto-prints; manual print needs no customer confirmation', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null); store().updateTabFields(tabId, {slipType:'SALE',taxRate:10});
    store().updateTabFields(tabId, {isDirty:false});
    values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled();expect(printPdf).not.toHaveBeenCalled();
    const button=document.querySelector('[data-tour="btn-execute"]')!;
    await act(async()=>{fireEvent.click(button);await vi.advanceTimersByTimeAsync(100);});
    expect(agent.request).toHaveBeenCalledTimes(1);expect(agent.request.mock.calls[0][1].expectedDetailsRevision).toBeUndefined();
  });


  // 大王 2026-10-14（RULINGS 92 行）: 販売は OCR 送信と同時に明細も送り、直したら手を止めて 2 秒で送り直す
  it('sale dispatch sends header, then details automatically; edits re-send after 2s idle without double-sending', async () => {
    savedOrder();store().updateTabFields(tabId,{slipType:'SALE',taxRate:10,pendingPlateRegion:'湘南',pendingPlateClass:'400',pendingPlateKana:'あ'});
    store().updateTabItem(tabId,0,{productName:'合成鉄',grossWeight:'1000',unitPrice:'44',priceTaxMode:'EXCL'});
    store().updateTabItem(tabId,1,{productName:'合成銅',grossWeight:'1',unitPrice:'550',priceTaxMode:'INCL'});
    useCounterDeviceStore.setState({dispatch:{deviceId:'test-ipad',testMode:true},state:{readiness:'READY'}});
    worksheet();await act(async()=>{fireEvent.click(screen.getByTestId('counter-handoff'));});
    expect(counter.request).toHaveBeenCalledTimes(1);
    const header=JSON.parse(counter.request.mock.calls[0][0].displayJson);expect(header.mode).toBe('SALE');expect(header.items).toBeUndefined();
    await act(async()=>{await vi.advanceTimersByTimeAsync(2000);});
    expect(counter.push).toHaveBeenCalledTimes(1);
    const details=JSON.parse(counter.push.mock.calls[0][1]);
    expect(details).toMatchObject({mode:'SALE',taxRate:10,tax:'¥4,450',subtotal:'¥44,500',total:'¥48,950'});
    expect(details.items.map((x:{unitPrice:string;priceTaxMode:string})=>[x.unitPrice,x.priceTaxMode])).toEqual([['¥44','EXCL'],['¥550','INCL']]);
    expect(details.plateRegion).toBe('湘南');expect(counter.collect).not.toHaveBeenCalled();
    act(()=>store().updateTabItem(tabId,1,{unitPrice:'600'}));await act(async()=>{await vi.advanceTimersByTimeAsync(1900);});
    expect(counter.push).toHaveBeenCalledTimes(1);
    await act(async()=>{await vi.advanceTimersByTimeAsync(200);});
    expect(counter.push).toHaveBeenCalledTimes(2);
    expect(JSON.parse(counter.push.mock.calls[1][1]).items[1].unitPrice).toBe('¥600');
    // 待っている間に手で送った版は、2 秒後に重ねて送らない
    act(()=>store().updateTabItem(tabId,1,{unitPrice:'650'}));
    await act(async()=>{fireEvent.click(screen.getByTestId('push-details'));});
    expect(counter.push).toHaveBeenCalledTimes(3);
    await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
    expect(counter.push).toHaveBeenCalledTimes(3);
  });
  it('sale printing waits for real slip attachment without collecting or signing', async () => {
    savedOrder();store().updateTabFields(tabId,{slipType:'SALE',taxRate:10,isDirty:false});
    useCounterDeviceStore.setState({dispatch:{deviceId:'test-ipad',testMode:true},state:{readiness:'READY'}});
    worksheet();await act(async()=>{fireEvent.click(screen.getByTestId('counter-handoff'));});
    let finish!:(x:object)=>void;counter.attach.mockImplementation(()=>new Promise(r=>{finish=r;}));
    await act(async()=>{fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);});
    expect(counter.attach).toHaveBeenCalledWith('sale-receipt',77,null);expect(printPdf).not.toHaveBeenCalled();
    await act(async()=>{finish({attempted:false,handedOver:false});await vi.advanceTimersByTimeAsync(100);});
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77,{reprint:false});expect(counter.collect).not.toHaveBeenCalled();
  });
  it.each([['expired', 404], ['cancelled', 409], ['network', 0]])('sale display %s attachment failure warns but still requests the official PDF', async (_reason, status) => {
    savedOrder(); store().updateTabFields(tabId, {slipType:'SALE', taxRate:10, isDirty:false});
    useCounterDeviceStore.setState({dispatch:{deviceId:'test-ipad',testMode:true}, state:{readiness:'READY'}});
    worksheet(); await act(async () => { fireEvent.click(screen.getByTestId('counter-handoff')); });
    counter.attach.mockRejectedValue({response:{status,data:{message:'synthetic attachment failure'}}});
    await act(async () => { fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await vi.advanceTimersByTimeAsync(100); });
    expect(counter.attach).toHaveBeenCalledWith('sale-receipt',77,null);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77,{reprint:false});
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('販売'), expect.objectContaining({duration:10000}));
    expect(counter.collect).not.toHaveBeenCalled();
    expect(agent.markPrinted).not.toHaveBeenCalled();
  });
  it.each(['save', 'print'] as const)('sale display attachment failure during %s preserves saved order and warns only once', async (action) => {
    savedOrder(); store().updateTabFields(tabId,{slipType:'SALE',taxRate:10,isDirty:true});
    slipUpdate.mockResolvedValue({data:{id:77,slipNo:77,slipType:'SALE',status:'SAVED',version:2}});
    useCounterDeviceStore.setState({dispatch:{deviceId:'test-ipad',testMode:true},state:{readiness:'READY'}});
    worksheet(); await act(async () => { fireEvent.click(screen.getByTestId('counter-handoff')); });
    counter.attach.mockRejectedValue(new Error('synthetic association failure'));
    await act(async () => {
      if(action === 'save') fireEvent.keyDown(window,{key:'s',ctrlKey:true});
      else fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(slipUpdate).toHaveBeenCalled();
    expect(current()).toMatchObject({savedSlipId:77,slipStatus:'SAVED',isDirty:false,saving:false});
    expect(counter.attach).toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    if(action === 'save') {
      expect(printPdf).not.toHaveBeenCalled();
      expect(vi.mocked(toast.warning).mock.calls[0][0]).not.toContain('印刷は続けます');
    } else expect(printPdf).toHaveBeenCalledExactlyOnceWith(77,{reprint:false});
    expect(agent.markPrinted).not.toHaveBeenCalled();
  });
  it.each(['customer', 'slip', 'revision'] as const)('late failed sale attachment cannot print after %s changes', async (change) => {
    savedOrder(); store().updateTabFields(tabId, {slipType:'SALE',taxRate:10,isDirty:false});
    useCounterDeviceStore.setState({dispatch:{deviceId:'test-ipad',testMode:true},state:{readiness:'READY'}});
    worksheet(); await act(async () => { fireEvent.click(screen.getByTestId('counter-handoff')); });
    let reject!: (error: Error) => void;
    counter.attach.mockImplementation(() => new Promise((_resolve, fail) => { reject=fail; }));
    await act(async () => { fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); });
    expect(counter.attach).toHaveBeenCalled();
    act(() => {
      if (change === 'customer') store().updateTabFields(tabId,{customerId:B.id,customerName:B.name});
      if (change === 'slip') store().updateTabFields(tabId,{savedSlipId:88});
      if (change === 'revision') store().updateTabItem(tabId,0,{unitPrice:'200'});
    });
    await act(async () => { reject(new Error('synthetic delayed failure')); await vi.advanceTimersByTimeAsync(100); });
    expect(printPdf).not.toHaveBeenCalled();
    expect(agent.request).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });
  it('late sale attachment after reset cannot print the former slip', async () => {
    savedOrder();store().updateTabFields(tabId,{slipType:'SALE',taxRate:10,isDirty:false});
    useCounterDeviceStore.setState({dispatch:{deviceId:'test-ipad',testMode:true},state:{readiness:'READY'}});
    worksheet();await act(async()=>{fireEvent.click(screen.getByTestId('counter-handoff'));});
    let finish!:(x:object)=>void;counter.attach.mockImplementation(()=>new Promise(r=>{finish=r;}));
    await act(async()=>{fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);});
    expect(counter.attach).toHaveBeenCalled();
    act(()=>store().updateTabFields(tabId,{counterResetAt:123456,customerId:B.id,customerName:B.name,savedSlipId:null}));
    await act(async()=>{finish({attempted:false,handedOver:false});await vi.advanceTimersByTimeAsync(100);});
    expect(printPdf).not.toHaveBeenCalled();expect(agent.request).not.toHaveBeenCalled();expect(counter.collect).not.toHaveBeenCalled();
  });

  it('keeps the selected transaction explicit at the top and footer without changing the order', async () => {
    savedOrder(); worksheet(); await act(async () => {});
    const before = current();
    // PC の交易条は色と札で区分を示す（「現在：…伝票 向…」は大王 2026-10-24 屏 A で外した）
    const context = screen.getByTestId('entry-trade-strip');
    expect(screen.queryByTestId('entry-type-context')).toBeNull();
    expect(context.getAttribute('data-slip-type')).toBe('PURCHASE');
    const toggle = screen.getByRole('group', { name: '取引区分' });
    expect(within(toggle).getByRole('button', { name: '買取' }).querySelector('[data-type-selected]')).toBeTruthy();
    expect(within(toggle).getByRole('button', { name: '販売' }).querySelector('[data-type-selected]')).toBeNull();
    expect(document.querySelector('.entry-form__execution-identity [data-slip-type]')?.getAttribute('data-slip-type')).toBe('PURCHASE');
    expect(current()).toEqual(before);
    act(() => store().updateTabFields(tabId, { slipType: 'SALE' }));
    expect(context.getAttribute('data-slip-type')).toBe('SALE');
    expect(context.textContent).not.toContain('買主へ販売する');
    expect(within(toggle).getByRole('button', { name: '販売' }).querySelector('[data-type-selected]')).toBeTruthy();
    expect(within(toggle).getByRole('button', { name: '買取' }).querySelector('[data-type-selected]')).toBeNull();
    expect(document.querySelector('.entry-form__execution-identity [data-slip-type]')?.getAttribute('data-slip-type')).toBe('SALE');
    expect(slipCreate).not.toHaveBeenCalled(); expect(executeActions).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
  });
  it.each(['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER'] as const)(
    'visually marks only the selected payment %s and retains all four choices', async paymentMethod => {
      savedOrder(); store().updateTabFields(tabId, { paymentMethod });
      worksheet(); await act(async () => {});
      const choice = screen.getByTestId('entry-payment-choice');
      expect(within(choice).getAllByRole('button')).toHaveLength(4);
      expect(choice.querySelectorAll('[data-payment-selected]')).toHaveLength(1);
      expect(choice.querySelector('[data-payment-selected]')?.closest('button')?.getAttribute('data-payment-method')).toBe(paymentMethod);
      expect(current().paymentMethod).toBe(paymentMethod);
      expect(slipCreate).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    });
  it.each([
    ['zh-CN', '向客户买货', '向买主卖货'],
    ['en-US', 'Buying from the customer', 'Selling to the buyer'],
  ] as const)('PC does not repeat the transaction direction in %s (the strip colour and toggle carry it)', async (locale, purchase, sale) => {
    useLayoutStore.setState({ locale }); savedOrder(); worksheet(); await act(async () => {});
    const strip = screen.getByTestId('entry-trade-strip');
    expect(strip.getAttribute('data-slip-type')).toBe('PURCHASE');
    expect(document.body.textContent).not.toContain(purchase);
    act(() => store().updateTabFields(tabId, { slipType: 'SALE' }));
    expect(strip.getAttribute('data-slip-type')).toBe('SALE');
    expect(document.body.textContent).not.toContain(sale);
  });
  it('retains the transaction type on printed orders while all financial choices remain disabled', async () => {
    savedOrder(); store().updateTabFields(tabId, { slipStatus: 'PRINTED', isDirty: false });
    worksheet(); await act(async () => {});
    expect(screen.getByTestId('entry-trade-strip').getAttribute('data-slip-type')).toBe('PURCHASE');
    const type = document.querySelector('.entry-type-switch')!;
    const payment = screen.getByTestId('entry-payment-choice');
    expect([...type.querySelectorAll('button'), ...payment.querySelectorAll('button')].every(b => b.disabled)).toBe(true);
    expect(current()).toMatchObject({ slipStatus: 'PRINTED', isDirty: false, paymentMethod: 'CASH' });
    expect(slipCreate).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });
  it.each(['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER'] as const)(
    'selecting a monthly-default corporation preserves the order payment method %s', async paymentMethod => {
      store().updateTabFields(tabId, { customerId: A.id, paymentMethod, paymentMethodPicked: true });   // 操作員が手で押した選択
      worksheet(); await act(async () => {});
      fireEvent.click(screen.getAllByRole('button', { name: '選択 月結既定法人' })[0]);
      await act(async () => {});
      expect(current().customerId).toBe(B.id);
      expect(current().paymentMethod).toBe(paymentMethod);
      expect(slipCreate).not.toHaveBeenCalled();
      expect(executeActions).not.toHaveBeenCalled();
    });
  it('preserves the latest payment choice while a customer registration lookup is pending', async () => {
    store().updateTabFields(tabId, { customerName: B.name, pendingInvoiceRegistration: 'T1234567890123' });
    let finish!: (response: object) => void;
    api.getById.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: '選択 月結既定法人' })[0]);
    await act(async () => {});
    expect(api.getById).toHaveBeenCalledWith(B.id);
    act(() => store().updateTabFields(tabId, { paymentMethod: 'PAY_LATER', paymentMethodPicked: true }));
    await act(async () => { finish({ data: { ...B, defaultPaymentMethod: 'MONTHLY', invoiceRegistration: 'T1234567890123' } }); });
    expect(current()).toMatchObject({ customerId: B.id, paymentMethod: 'PAY_LATER', pendingInvoiceRegistration: '' });
    expect(slipCreate).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
  });
  it('shows the payment selector beside the main transaction choice, not hidden in the footer', async () => {
    savedOrder(); worksheet(); await act(async () => {});
    const choice = screen.getByTestId('entry-payment-choice');
    // 第 10 版（2026-10-05）: PC では取引区分と同じ交易条（客のカードの上）に並ぶ。意図は「取引区分の隣・底栏に隠さない」
    const strip = choice.closest('[data-testid="entry-trade-strip"]');
    expect(strip).toBeTruthy();
    expect(strip!.querySelector('.entry-type-switch')).toBeTruthy();
    expect(choice.closest('.entry-form__settlement')).toBeNull();
    expect(within(choice).getByRole('button', { name: '現金' }).getAttribute('aria-pressed')).toBe('true');
    act(() => store().updateTabFields(tabId, { slipType: 'SALE', paymentMethod: 'CASH' }));
    expect(within(choice).getByRole('button', { name: '振込' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(choice).getByRole('button', { name: '現金' }).getAttribute('aria-pressed')).toBe('false');
    expect(within(choice).getAllByRole('button').every(button => (button as HTMLButtonElement).disabled)).toBe(true);
  });
  const choose = async (name: string) => { worksheet(); await act(async () => {}); fireEvent.click(screen.getAllByRole('button', { name: `選択 ${name}` })[0]); await act(async () => {}); };
  const prompt = () => document.querySelector('[data-testid="payment-default-prompt"]');
  it('🔴 档案が月結で未判断の法人を選ぶと、本単は現金のまま、「月結か現金か」を一度だけ聞く（月結を勝手に選ばない）', async () => {
    await choose('月結既定法人');
    expect(current().paymentMethod).toBe('CASH');
    expect(prompt()).not.toBeNull();
    expect(prompt()!.textContent).toContain('月結既定法人');
  });
  it('🔴 履歴に月結があるだけ（档案は現金）で未判断でも聞く', async () => {
    await choose('月結履歴法人');
    expect(prompt()).not.toBeNull();
    expect(current().paymentMethod).toBe('CASH');
  });
  it('🔴 「月結」と答えると、档案を月結に直す口を expected 付きで呼び、本単は月結・聞く帯は消える', async () => {
    const spy = api.setDefaultPaymentMethod.mockResolvedValue({ data: { changed: true, method: 'MONTHLY' } } as never);
    await choose('月結履歴法人');
    await act(async () => { fireEvent.click(prompt()!.querySelectorAll('button')[0]); });
    expect(spy).toHaveBeenCalledWith(B.id, { method: 'MONTHLY', expected: 'CASH' });
    expect(current().paymentMethod).toBe('MONTHLY');
    expect(current().paymentMethodPicked).toBe(true);
    expect(prompt()).toBeNull();
  });
  it('🔴 「現金」と答えると現金（档案が月結だった客を現金に直す）。帯は消える', async () => {
    const spy = api.setDefaultPaymentMethod.mockResolvedValue({ data: { changed: true, method: 'CASH' } } as never);
    await choose('月結既定法人');
    await act(async () => { fireEvent.click(prompt()!.querySelectorAll('button')[1]); });
    expect(spy).toHaveBeenCalledWith(B.id, { method: 'CASH', expected: 'MONTHLY' });
    expect(current().paymentMethod).toBe('CASH');
    expect(prompt()).toBeNull();
  });
  it('🔴 判断済みの客は聞かない。档案が月結なら月結が既定、現金なら現金', async () => {
    await choose('月結判断済法人');
    expect(prompt()).toBeNull();
    expect(current().paymentMethod).toBe('MONTHLY');
    cleanup(); store().updateTabFields(tabId, { paymentMethod: 'CASH', paymentMethodPicked: undefined, customerId: undefined });
    await choose('現金判断済法人');
    expect(prompt()).toBeNull();
    expect(current().paymentMethod).toBe('CASH');
  });
  it('🔴 档案が空で履歴に月結も無い公司は、聞かず現金のまま', async () => {
    await choose('普通の法人');
    expect(prompt()).toBeNull();
    expect(current().paymentMethod).toBe('CASH');
  });
  it('🔴 先に手で現金を押してから未判断の客を選んでも、付款方式は変えない（帯は出る）', async () => {
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-payment-method="CASH"]') as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: '選択 月結履歴法人' })[0]);
    await act(async () => {});
    expect(current().paymentMethod).toBe('CASH');
    expect(current().paymentMethodPicked).toBe(true);
    expect(prompt()).not.toBeNull();
  });
  // 裁定 229〔仮番〕: 本番の取り入れ 36 行は伝票の番号が全部空だった。結べなくても保存は止めない
  it('初めての保存で秤の読数を伝票へ結ぶ・結べなくても止まらない（保存中に客が変わった回でも結ぶ）', async () => {
    slipCreate.mockImplementation(request => Promise.resolve(savedResponse(77, request)));
    scaleLink.mockRejectedValue(new Error('down'));
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: '選択 月結既定法人' })[0]);
    await act(async () => {});
    const ref = store().getTab(tabId)!.scaleRef;
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(scaleLink).toHaveBeenCalledWith(ref, 77);
  });
  // 監査 11-13 08-swallow P3: 結べなかったことを黙って呑まない。保存は止めず、秤を使った伝票だけ一行で知らせる（toast＝浮き層・裁定 111）
  const LINK_FAILED = '伝票 No.900077 は保存しました。秤の読み取りをこの伝票に結べなかったため、秤の履歴では伝票なしに見えることがあります。';
  // この流れは上の試験と同じく「保存中に客が変わった」回（伝票は後端に保存済み・画面は印刷しない）。そこでも結ぶ・知らせる
  it('🔴 秤から取り入れた伝票で結べなかったら、保存のまま一行で知らせる', async () => {
    slipCreate.mockImplementation(request => Promise.resolve(savedResponse(77, request)));
    scaleLink.mockRejectedValue(new Error('down'));
    store().updateTabItem(tabId, 0, { scaleMarks: { gross: { kind: 'scale', source: 'truck', seq: 3, value: 3, takeId: 41 } } });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: '選択 月結既定法人' })[0]);
    await act(async () => {});
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(scaleLink).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls.filter(([m]) => m === LINK_FAILED)).toHaveLength(1);
  });
  it('秤を使っていない伝票では、結べなくても何も出さない（結ぶ物が無い・雑音にしない）', async () => {
    slipCreate.mockImplementation(request => Promise.resolve(savedResponse(77, request)));
    scaleLink.mockRejectedValue(new Error('down'));
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: '選択 月結既定法人' })[0]);
    await act(async () => {});
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(scaleLink).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.warning).mock.calls.filter(([m]) => m === LINK_FAILED)).toHaveLength(0);
  });
  it('submits CASH after choosing a monthly-default corporation instead of saving the master default', async () => {
    slipCreate.mockImplementation(request => Promise.resolve(savedResponse(77, request)));
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: '選択 月結既定法人' })[0]);
    await act(async () => {});
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => {});
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ paymentMethod: 'CASH', slipType: 'PURCHASE' });
    expect(executeActions).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
  });
  it('keeps customer, total and existing execution controls in one compact confirmation area', async () => {
    worksheet(); await act(async () => {});
    const checkout = document.querySelector('.entry-form__checkout')!;
    const identity = checkout.querySelector('.entry-form__execution-identity')!;
    expect(identity.parentElement).toBe(checkout);
    expect(within(identity as HTMLElement).getByText('入力客')).toBeTruthy();
    expect(within(identity as HTMLElement).getByText('1234')).toBeTruthy();
    expect(checkout.querySelector('.entry-form__total')?.textContent).toContain('¥300');
    expect(checkout.querySelector('.entry-form__subtotal')?.textContent).toContain('¥273');
    expect(checkout.querySelector('.entry-form__tax')?.textContent).toContain('¥27');
    const summary = checkout.querySelector('.entry-form__action-summary')!;
    expect(summary.textContent).toContain('印刷');
    fireEvent.click(within(checkout as HTMLElement).getByRole('button', { name: '実行オプション' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('switch', { name: /出納帳/ }));
    expect(summary.textContent).toContain('出納帳');
    expect(current().totalAmount).toBe(300);
    expect(slipCreate).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
  });
  // 大王 2026-10-13「先打印后发通知」: 印刷 ON は通知を待たずに紙を出すので「通知待ちの間の編集」は
  // 印刷しない経路（記帳だけ）にしか残らない。印刷 ON の順序は下の「通知を待たずに印刷する」が守る。
  it.each([
    { edit: 'remarks', versioned: true, print: false },
    { edit: 'remarks', versioned: false, print: false },
    { edit: 'amount', versioned: false, print: false },
  ])('manual save during notification cannot revive old execution ($edit, versioned=$versioned, print=$print)', async ({ edit, versioned, print }) => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    if (versioned) store().updateTabFields(tabId, { savedSlipVersion: 1, isDirty: false });
    useSlipActionStore.getState().setAll({ doPrint: print, doEmail: true, doLine: false,
      doSlack: false, doLedger: true, doSaleRecord: false });
    let finish!: (response: object) => void;
    executeActions.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    slipUpdate.mockImplementation((id, request: CreateSlipRequest) => {
      const response = savedResponse(id, request);
      return Promise.resolve({ data: { ...response.data, version: versioned ? 2 : undefined,
        ...(edit === 'amount' ? { totalAmount: 600, taxAmount: 55,
          items: response.data.items.map(item => ({ ...item, netWeight: 3, amount: 600 })) } : {}) } });
    });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(executeActions).toHaveBeenCalledTimes(1);
    act(() => {
      if (edit === 'remarks') store().updateTabField(tabId, 'remarks', '手動で保存した新しい内容');
      else store().updateTabItem(tabId, 0, { unitPrice: '200' });
    });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true }); await act(async () => {});
    expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(current()).toMatchObject({ savedSlipId: 77, isDirty: false, saving: false,
      savedSlipVersion: versioned ? 2 : null });
    if (edit === 'remarks') expect(current().remarks).toBe('手動で保存した新しい内容');
    else {
      expect(current().items[0]).toMatchObject({ unitPrice: '200', amount: '600' });
      expect(current().totalAmount).toBe(600);
    }
    const newlySaved = current();
    await act(async () => finish({ data: { slipNo: 77, email: true } }));
    expect(printPdf).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
    expect(agent.markPrinted).not.toHaveBeenCalled(); expect(agent.printResult).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    expect(executeActions).toHaveBeenCalledTimes(1); expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(current()).toEqual(newlySaved);
    expect(useSlipActionStore.getState().doEmail).toBe(true);
  });
  it('🔴 102886: 受付の読み直しを待つ間に何度押しても 1 回だけ走る（本番: 5 回分が 35ms 内に一斉に実行され通知が 5 回出た）', async () => {
    await confirmedNewReceipt(false);
    useSlipActionStore.getState().setAll({ doPrint: false, doEmail: true, doLine: false,
      doSlack: true, doLedger: false, doSaleRecord: false });
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    liveCounter.read.mockImplementation(async () => { await gate; return liveCounter.session; });
    const button = document.querySelector('[data-tour="btn-execute"]')!;
    for (let i = 0; i < 5; i++) { fireEvent.click(button); await act(async () => {}); }
    expect(button.getAttribute('aria-busy')).toBe('true');
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(3000); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    // 旧: 保存 1 回の後に残り 4 回が一斉に実行され、同じ伝票へ通知を 4 回送った
    expect(executeActions.mock.calls.length).toBeLessThanOrEqual(1);
  });
  it('a changed saved version without input changes invalidates the pending notification execution', async () => {
    savedOrder(); store().updateTabFields(tabId, { savedSlipVersion: 1, isDirty: false }); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: false, doEmail: true, doLine: false,
      doSlack: false, doLedger: true, doSaleRecord: false });
    let finish!: (response: object) => void;
    executeActions.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    act(() => store().updateTabFields(tabId, { savedSlipVersion: 2, isDirty: false }));
    await act(async () => finish({ data: { email: true } }));
    expect(current()).toMatchObject({ savedSlipVersion: 2, isDirty: false });
    expect(printPdf).not.toHaveBeenCalled(); expect(slipUpdate).not.toHaveBeenCalled();
    expect(executeActions).toHaveBeenCalledTimes(1);
  });
  it('🔴 印刷は通知（メール・Slack）の応答を待たない —— 通知が返る前に紙を出し、通知は同じ保存の伝票へ 1 回だけ送る', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: true, doLine: false,
      doSlack: true, doLedger: true, doSaleRecord: false });
    let finish!: (response: object) => void;
    executeActions.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(executeActions).toHaveBeenCalledExactlyOnceWith(77, {
      print: false, email: true, line: false, slack: true, ledger: false,
    });
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    await act(async () => finish({ data: { slipNo: 77, email: true, slack: true } }));
    expect(printPdf).toHaveBeenCalledTimes(1); expect(executeActions).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Slack'));
  });
  it.each([404, 401, 403, 409, 500])('execute-actions HTTP %i no longer holds the paper: it reports the failure and keeps input', async status => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.receipt.mockResolvedValue(null);
    agent.status.mockResolvedValue({ data: { online: false } });
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: true, doLine: false,
      doSlack: false, doLedger: true, doSaleRecord: false });
    const message = `実行できません (${status})`;
    executeActions.mockRejectedValue({ isAxiosError: true, response: { status, data: { message } } });
    worksheet(); await act(async () => {});
    const before = current();
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(executeActions).toHaveBeenCalledExactlyOnceWith(77, {
      print: false, email: true, line: false, slack: false, ledger: false,
    });
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(agent.request).not.toHaveBeenCalled();
    expect(agent.markPrinted).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(current()).toMatchObject({ savedSlipId: 77, customerName: before.customerName,
      plateNo: before.plateNo, items: before.items, totalAmount: before.totalAmount });
  });
  it('テスト伝票は「送信しません」と言い、送信済みとは言わない・紙は出す', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: true, doLine: true,
      doSlack: true, doLedger: false, doSaleRecord: false });
    executeActions.mockResolvedValue({ data: { slipNo: 77, email: 'test', line: 'test', slack: 'test' } });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('テスト伝票のため送信しません（メール・LINE・Slack）');
    for (const [message] of vi.mocked(toast.success).mock.calls) expect(String(message)).not.toMatch(/メール|LINE|Slack/);
    expect(current().actionsDone ?? {}).not.toMatchObject({ email: 1 });
  });
  it.each(['Mail', 'LINE', 'Slack'])('印刷済みのテスト伝票で %s を押しても、成功にも失敗にも見せない', async label => {
    savedOrder(); store().updateTabFields(tabId, { slipStatus: 'PRINTED', isDirty: false });
    executeActions.mockResolvedValue({ data: { slipNo: 77, email: 'test', line: 'test', slack: 'test' } });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: label })[0]); await act(async () => {});
    expect(executeActions).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('テスト伝票のため送信しません（メール・LINE・Slack）');
    expect(toast.success).not.toHaveBeenCalled(); expect(toast.error).not.toHaveBeenCalled();
  });
  it('a valid slip with a channel error in its successful response can still print', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: true, doLine: false,
      doSlack: false, doLedger: false, doSaleRecord: false });
    executeActions.mockResolvedValue({ data: { slipNo: 77, email: 'error: SMTP unavailable' } });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(executeActions).toHaveBeenCalledTimes(1);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(agent.markPrinted).not.toHaveBeenCalled();
  });
  // Q-20261008-10（頭号の場面）: 印刷結果の確認は本標签の内容区だけを覆う。全画面（fixed）に戻ると、確認を終えるまで
  // 標签栏も「＋」も押せず、次の客を開けなくなる
  it('🔴 印刷結果の確認は本標签だけを覆い（absolute・本標签の根の中）、全画面遮罩にならない', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: false, doLine: false,
      doSlack: false, doLedger: false, doSaleRecord: false });
    executeActions.mockResolvedValue({ data: { slipNo: 77 } });
    const { container } = worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    const dialog = screen.getByRole('dialog', { name: '印刷結果の確認' });
    const overlay = dialog.parentElement!;
    expect(overlay.className).toContain('absolute');
    expect(overlay.className).not.toContain('fixed');
    expect(container.querySelector('[data-order-id]')!.contains(overlay)).toBe(true);
    expect(store().tabs.find(t => t.id === tabId)?.pendingConfirm).toBe('print');
  });
  it('failed notification execution cannot fall through to ledger when printing is off', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: false, doEmail: true, doLine: false,
      doSlack: false, doLedger: true, doSaleRecord: false });
    executeActions.mockRejectedValue({ isAxiosError: true,
      response: { status: 404, data: { message: '伝票が見つかりません' } } });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(executeActions).toHaveBeenCalledTimes(1);
    expect(current().slipStatus).toBe('SAVED');
    expect(current().actionsDone?.ledger).toBeUndefined();
    expect(printPdf).not.toHaveBeenCalled();
  });
  it.each(['PRINTED', 'LEDGER_CONFIRMED'] as const)('a valid locked %s slip can reprint without attempting to save incidental dirty state', async slipStatus => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().updateTabFields(tabId, { slipStatus, isDirty: true });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '印刷' })); await act(async () => {});
    expect(slipUpdate).not.toHaveBeenCalled();
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: true });
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(executeActions).not.toHaveBeenCalled();
  });
  it.each([404, 409, 500])('failed PUT %i cannot use an old saved id to continue execution', async status => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().updateTabFields(tabId, { isDirty: true });
    const message = `保存できません (${status})`;
    slipUpdate.mockRejectedValue({ isAxiosError: true, response: { status, data: { message } } });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(current()).toMatchObject({ savedSlipId: 77, isDirty: true, hasError: true, errorMessage: message });
    expect(printPdf).not.toHaveBeenCalled();
    expect(agent.request).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
  });
  it('an edit made while the save is in flight stays dirty and cannot trigger another save or printing', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().updateTabFields(tabId, { isDirty: true });
    let finish!: (response: object) => void;
    slipUpdate.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    const sent = slipUpdate.mock.calls[0][1] as CreateSlipRequest;
    act(() => store().updateTabItem(tabId, 0, { unitPrice: '200' }));
    await act(async () => finish(savedResponse(77, sent)));
    expect(current().items[0].unitPrice).toBe('200');
    expect(current().isDirty).toBe(true);
    expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(printPdf).not.toHaveBeenCalled();
    expect(agent.request).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
  });
  it('a successful save prints its internal id, not the distinct display number', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().updateTabFields(tabId, { savedSlipNo: 900077, isDirty: true });
    slipUpdate.mockImplementation((id, request: CreateSlipRequest) => Promise.resolve(savedResponse(id, request)));
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(current()).toMatchObject({ savedSlipId: 77, savedSlipNo: 900077, isDirty: false, hasError: false });
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
  });
  it('a failed new-slip create preserves the input and does not start printing or ledger', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().updateTabFields(tabId, { savedSlipId: null, savedSlipNo: null, isDirty: true });
    slipCreate.mockRejectedValue({ isAxiosError: true, response: { status: 500, data: { message: '保存できません' } } });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(current()).toMatchObject({ savedSlipId: null, isDirty: true, hasError: true, customerId: A.id });
    expect(current().items[0].productName).toBe('タイヤ');
    expect(printPdf).not.toHaveBeenCalled(); expect(executeActions).not.toHaveBeenCalled();
  });
  it.each([false, true])('continuation save failure=%s only prints after the whole group is saved', async fails => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().addTabItemRow(tabId);
    for (let i = 0; i < 8; i++) store().updateTabItem(tabId, i, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
    slipUpdate.mockImplementation((id, request: CreateSlipRequest) => Promise.resolve(savedResponse(id, request)));
    slipCreate.mockImplementation((request: CreateSlipRequest) => fails
      ? Promise.reject({ isAxiosError: true, response: { status: 500, data: { message: '続き保存できません' } } })
      : Promise.resolve(savedResponse(78, request)));
    printPdf.mockResolvedValue([77, 78]);
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(current().savedSlipId).toBe(77);
    expect(current().isDirty).toBe(fails);
    if (fails) {
      expect(current().hasError).toBe(true);
      expect(printPdf).not.toHaveBeenCalled(); expect(executeActions).not.toHaveBeenCalled();
    } else {
      expect(current().continuationSlips).toMatchObject([{ slipId: 78, seq: 2 }]);
      expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
      expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    }
  });
  it('an edit during notification execution cannot ledger or auto-save the changed amount', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    useSlipActionStore.getState().setAll({ doPrint: false, doEmail: true, doLine: false,
      doSlack: false, doLedger: true, doSaleRecord: false });
    let finish!: (response: object) => void;
    executeActions.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    act(() => store().updateTabItem(tabId, 0, { unitPrice: '200' }));
    await act(async () => finish({ data: { slipNo: 77, email: true } }));
    expect(current().items[0].unitPrice).toBe('200'); expect(current().isDirty).toBe(true);
    expect(slipUpdate).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(executeActions).toHaveBeenCalledTimes(1);
  });
  it('defaults off even when the current saved slip is customer-confirmed', async () => {
    savedOrder(); worksheet(); await act(async () => {});
    expect(agent.receipt).toHaveBeenCalledWith(77); expect(agent.request).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
  });
  it('current confirmed tab prints once; ACCEPTED cannot write printed_at without operator action', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(agent.request.mock.calls[0][1]).toMatchObject({ reprint: false, expectedDetailsRevision: confirmedReceipt().details.rev });
    expect(agent.request.mock.calls[0][1].requestKey).toMatch(/^auto-[A-Za-z0-9:_-]+$/);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(agent.printResult).not.toHaveBeenCalled(); expect(agent.markPrinted).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '印刷成功' })); await act(async () => {});
    expect(agent.markPrinted).toHaveBeenCalledExactlyOnceWith(77, undefined, undefined, undefined, 20_000); // 記録には待ちの上限（utils/printFailure PRINT_MARK_TIMEOUT_MS）
    expect(agent.printResult).toHaveBeenCalledWith(77, { result: 'SUCCESS', printType: 'FIRST' });
  });
  // 大王 11-08 卡答「走代理的电脑后台也打」: 代理の PC は別の標签を操作中でも刷る。右下に一言・標签に打勾・確認は戻ってから
  it('🔴 background tab on an agent PC prints once, says which slip, ticks its tab, and asks for confirmation only after returning', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    act(() => store().addTab()); expect(store().activeTabId).not.toBe(tabId);
    const view = worksheet(false); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('裏のタブで印刷しました'), expect.anything());
    expect(usePrintCueStore.getState().background[tabId]).toBe('printed');
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1);
    act(() => store().setActiveTab(tabId));
    view.rerender(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(usePrintCueStore.getState().background[tabId]).toBeUndefined();
  });
  it('🔴 background tab never opens the browser print window when the agent is offline: no paper, red tab, one notice', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); agent.status.mockResolvedValue({ data: { online: false } });
    act(() => store().addTab()); expect(store().activeTabId).not.toBe(tabId);
    worksheet(false); await act(async () => {});
    expect(printPdf).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
    expect(usePrintCueStore.getState().background[tabId]).toBe('failed');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('裏のタブで印刷できませんでした'), expect.anything());
    expect(toast.info).not.toHaveBeenCalledWith(expect.stringContaining('ブラウザ'), expect.anything());
  });
  // A 意見⑤（#1464）: 紙が出たか分からないときは「印刷失敗」と言わない（言うと人が刷り直して二重になる）
  it('🔴 background tab whose agent result is unknown says "check the paper", not "could not print", and marks the tab 要確認', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'f', status: 'FAILED', printError: 'IPP_TIMEOUT', slipIds: [77] } });
    act(() => store().addTab()); expect(store().activeTabId).not.toBe(tabId);
    worksheet(false); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(usePrintCueStore.getState().background[tabId]).toBe('attention');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('出たか分かりません'), expect.anything());
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('印刷できませんでした'), expect.anything());
  });
  it('background tab with auto print OFF does nothing (browser-print PCs still print on returning)', async () => {
    savedOrder(); act(() => store().addTab()); expect(store().activeTabId).not.toBe(tabId);
    worksheet(false); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(usePrintCueStore.getState().background[tabId]).toBeUndefined();
  });
  it('late receipt for a different saved slip cannot print', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.receipt.mockImplementation(() => Promise.resolve({ ...confirmedReceipt(), slipId: 78 }));
    worksheet(); await act(async () => {}); expect(agent.request).not.toHaveBeenCalled();
  });
  it('FAILED stays failed through repeat polls, and only a newly confirmed current revision can trigger again', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'job-A', status: 'FAILED', slipIds: [77] } });
    worksheet(); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    act(() => { store().updateTabItem(tabId, 0, { unitPrice: '200' }); store().updateTabFields(tabId, { isDirty: false }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(agent.request).toHaveBeenCalledTimes(2);
  });
  it('agent status delayed until after customer changes cannot dispatch an old order', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    let finish!: (data: object) => void; agent.status.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    act(() => store().updateTabFields(tabId, { customerId: B.id, customerName: B.name }));
    await act(async () => finish({ data: { online: true, slipPrintSupported: true } }));
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });
  it('late ACCEPTED cannot put an old confirmation dialog on the changed customer', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    let finish!: (data: object) => void; agent.request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    worksheet(); await act(async () => {});
    act(() => store().updateTabFields(tabId, { customerId: B.id, customerName: B.name }));
    await act(async () => finish({ data: { jobId: 'job-A', status: 'ACCEPTED', slipIds: [77] } }));
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    expect(agent.markPrinted).not.toHaveBeenCalled(); expect(agent.printResult).not.toHaveBeenCalled();
  });
  it('explicit offline uses the existing group PDF fallback with a clear notice', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); agent.status.mockResolvedValue({ data: { online: false } });
    worksheet(); await act(async () => {});
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false }); expect(agent.request).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('ブラウザ'), expect.anything());
  });
  it('after manual printing and closing its dialog, enabling auto cannot duplicate the same confirmed revision', async () => {
    savedOrder(); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(agent.request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '印刷せずに閉じる' })); await act(async () => {});
    act(() => { saveAutoPrintEnabled(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(agent.request).not.toHaveBeenCalled();
    expect(printPdf).toHaveBeenCalledTimes(1);
  });
  it('failed auto can be explicitly retried by the operator with a new manual request key', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValueOnce({ data: { jobId: 'failed', status: 'FAILED', slipIds: [77] } });
    worksheet(); await act(async () => {}); expect(agent.request).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(2);
    expect(agent.request.mock.calls[1][1].requestKey).not.toBe(agent.request.mock.calls[0][1].requestKey);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
  });
  it('accepted group IDs must match the group which the operator will finalize', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'wrong-group', status: 'ACCEPTED', slipIds: [78] } });
    worksheet(); await act(async () => {});
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    expect(agent.markPrinted).not.toHaveBeenCalled(); expect(toast.error).toHaveBeenCalled();
  });

  it('offline browser automatic printing cannot repeat after refresh before markPrinted', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); agent.status.mockResolvedValue({ data: { online: false } });
    worksheet(); await act(async () => {}); expect(printPdf).toHaveBeenCalledTimes(1);
    expect(agent.markPrinted).not.toHaveBeenCalled();
    cleanup(); resetAutoPrintAttemptsForTest(); worksheet(); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1); expect(agent.request).not.toHaveBeenCalled();
  });
  it('manual browser printing durably suppresses refresh auto but allows another explicit manual reprint', async () => {
    savedOrder(); agent.status.mockResolvedValue({ data: { online: false } }); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1);
    cleanup(); resetAutoPrintAttemptsForTest(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    worksheet(); await act(async () => {}); expect(printPdf).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(2);
  });
  it('auto storage failure shows a recovery message and never sends paper', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    vi.mocked(window.localStorage.setItem).mockImplementation(() => { throw new Error('quota'); });
    worksheet(); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('自動では出紙しません'), expect.anything());
  });
  it('manual printing remains available when durable auto suppression cannot be stored', async () => {
    savedOrder(); vi.mocked(window.localStorage.setItem).mockImplementation(() => { throw new Error('quota'); });
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1);
    expect(agent.request).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('防重記録'), expect.anything());
  });
  it('customer changes during digest cannot start printing the previous confirmation', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    let finish!: (bytes: ArrayBuffer) => void;
    vi.stubGlobal('crypto', { subtle: { digest: () => new Promise<ArrayBuffer>(resolve => { finish = resolve; }) } });
    worksheet(); await act(async () => {});
    act(() => store().updateTabFields(tabId, { customerId: B.id, customerName: B.name }));
    await act(async () => finish(new Uint8Array(32).buffer));
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });

  it('missing browser exclusion warns and stops automatic paper, while manual printing is still available', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    vi.stubGlobal('navigator', Object.create(window.navigator, { locks: { configurable: true, value: undefined } }));
    worksheet(); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('このブラウザ'), expect.anything());
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
  });

  it('manual paper before a delayed receipt still suppresses that version after refresh', async () => {
    savedOrder(); agent.receipt.mockImplementation(() => new Promise(() => {}));
    agent.status.mockResolvedValue({ data: { online: false } }); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1);
    cleanup(); resetAutoPrintAttemptsForTest(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.receipt.mockImplementation(() => Promise.resolve(confirmedReceipt()));
    worksheet(); await act(async () => {}); expect(printPdf).toHaveBeenCalledTimes(1);
  });

  it('manual OFF uses the original browser route without querying or requesting the agent', async () => {
    savedOrder(); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(agent.status).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
  });
  it('manual ON uses the agent while a customer receipt is not yet confirmed', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); agent.receipt.mockResolvedValue(null);
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
  });
  it('signed but uncollected receipt cannot consume the automatic attempt; collection then prints once', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    let collected = false;
    agent.receipt.mockImplementation(() => Promise.resolve({ ...confirmedReceipt(), signedAt: 'now', collectedAt: collected ? 'later' : null }));
    worksheet(); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled();
    expect([...values.keys()].filter(key => key.startsWith('counter_auto_print_attempt_v1:'))).toEqual([]);
    collected = true; await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(agent.request).toHaveBeenCalledTimes(1);
  });
  it('switching tab after dispatch retains the original order confirmation on returning', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    let finish!: (value: object) => void;
    agent.request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = worksheet(); await act(async () => {});
    const original = tabId; act(() => { store().addTab(); });
    view.rerender(<SlipForm tabId={original} products={[]} operators={[]} isActive={false} />);
    await act(async () => finish({ data: { jobId: 'job-A', status: 'ACCEPTED', slipIds: [77] } }));
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    act(() => store().setActiveTab(original));
    view.rerender(<SlipForm tabId={original} products={[]} operators={[]} isActive />); await act(async () => {});
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(agent.request).toHaveBeenCalledTimes(1);
  });
  it('reopening an ACCEPTED task restores the paper confirmation without physically submitting again', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '印刷せずに閉じる' })); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
  });
  it('the same live order can finish printing at 61 seconds under its server lease', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    const pending = { jobId: 'slow', status: 'CLAIMED', slipIds: [77], expiresAt: new Date(Date.now() + 180_000).toISOString() };
    agent.request.mockResolvedValue({ data: pending }); agent.read.mockResolvedValue({ data: pending });
    worksheet(); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    agent.read.mockResolvedValue({ data: { ...pending, status: 'ACCEPTED' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    expect(agent.request).toHaveBeenCalledTimes(1);
  });

  async function confirmedNewReceipt(enabled: boolean, holdSave?: Promise<void>, newCustomer = false, background = false) {
    store().updateTabFields(tabId, { customerId: newCustomer ? undefined : A.id });
    if (enabled) values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    liveCounter.session = { id: 'live-new', pcTabKey: tabId, customerId: newCustomer ? undefined : A.id, plateNo: '1234', status: 'IN_PROGRESS', step: 'PROFILE' };
    liveCounter.list.mockResolvedValue([liveCounter.session]);
    agent.receipt.mockResolvedValue(null);
    slipCreate.mockImplementation(async payload => {
      if (holdSave) await holdSave;
      // 保存 API の完全なヘッダ・行を返し、確認済み内容を人工的に欠落させない。
      return { data: { ...savedResponse(77, payload).data, version: 1, totalNetWeight: 3 } };
    });
    // background: 客が確認する前に操作員が別の標签へ移っている（大王 11-08「走代理的电脑后台也打」）
    if (background) act(() => { store().addTab(); });
    worksheet(!background); await act(async () => {});
    const rev = counterDetailsSnapshot(current(), { segments: [], segmentAmounts: [] }).detailsRev;
    liveCounter.session = { ...liveCounter.session, status: 'COMPLETED', step: 'DONE', signedAt: 'signed', profileConfirmedAt: 'confirmed', detailsConfirmedAt: 'confirmed',
      identityResolution: JSON.stringify(newCustomer ? { outcome: 'NOT_FOUND' } : { outcome: 'ONE', customerId: A.id }),
      submittedJson: JSON.stringify({ declared: { party: 'INDIVIDUAL', name: '入力客', phone: '0000000000' } }),
      details: { rev, confirmedRev: rev, total: current().totalAmount, confirmedTotal: current().totalAmount } };
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
  }
  it.each(['1234 ', '１２３４'])('normalized unchanged plate %s preserves the collected receipt and manual name correction', async raw => {
    await confirmedNewReceipt(false);
    liveCounter.session = { ...liveCounter.session!, intakeId: 42 };
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    expect(liveCounter.collect).toHaveBeenCalledTimes(1);
    expect(liveCounter.session).toMatchObject({ id: 'live-new', customerId: A.id, signedAt: 'signed', collectedAt: 'collected', intakeId: 42 });
    act(() => store().updateTabFields(tabId, { pendingPlateRegion: '相模', pendingPlateClass: '100', pendingPlateKana: 'あ',
      visitPlateDetailEdits: { region: true, class: true, kana: true } }));
    fireEvent.change(document.querySelector('[data-tour="customer-name"]')!, { target: { value: '今回手書訂正' } });
    const before = current();
    expect(before.counterNameCorrection).toMatchObject({ sessionId: 'live-new', customerId: A.id, plateNo: '1234' });
    fireEvent.change(document.querySelector('[data-tour="plate-no"]')!, { target: { value: raw } });
    expect(current()).toMatchObject({ customerId: A.id, customerName: '今回手書訂正', plateNo: '1234',
      pendingPlateRegion: '相模', pendingPlateClass: '100', pendingPlateKana: 'あ',
      visitPlateDetailEdits: before.visitPlateDetailEdits, counterNameCorrection: before.counterNameCorrection });
    expect(current().counterResetAt).toBe(before.counterResetAt);
    expect((document.querySelector('[data-tour="customer-name"]') as HTMLInputElement).value).toBe('今回手書訂正');
    expect((document.querySelector('[data-tour="plate-no"]') as HTMLInputElement).value).toBe('1234');
    expect(liveCounter.attach).not.toHaveBeenCalled();
    // 通常の保存処理を通して、保持された受付参照の帰属も確かめる。
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => {});
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ customerId: A.id, customerName: '今回手書訂正', plateNo: '1234', counterSessionId: 'live-new' });
    expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null);
    expect(liveCounter.session).toMatchObject({ id: 'live-new', customerId: A.id, signedAt: 'signed', collectedAt: 'collected', intakeId: 42 });
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });
  it.each(['5678', ''])('🔴 a genuinely changed plate %s keeps the selected customer and only this slip changes (大王 11-06 問答卡 A)', async nextPlate => {
    await confirmedNewReceipt(false);
    // 真に変えたときは、この回の車牌詳細の手入力印（visitPlateDetailEdits）も捨てる——先に印を立てておいて、変わることを固定する（A の指摘）
    act(() => store().updateTabFields(tabId, { pendingPlateRegion: '相模', pendingPlateClass: '100', pendingPlateKana: 'あ', visitPlateDetailEdits: { region: true, kana: true } }));
    expect(current().visitPlateDetailEdits).toEqual({ region: true, kana: true });
    fireEvent.change(document.querySelector('[data-tour="customer-name"]')!, { target: { value: '今回手書訂正' } });
    fireEvent.change(document.querySelector('[data-tour="plate-no"]')!, { target: { value: nextPlate } });
    expect(current().customerId).toBe(A.id);
    expect(current()).toMatchObject({ plateNo: nextPlate, pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
    expect(current().visitPlateDetailEdits).toMatchObject({ region: true, class: true, kana: true });
    expect(slipCreate).not.toHaveBeenCalled(); expect(liveCounter.attach).not.toHaveBeenCalled();
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });
  it('🔴 署名・収下済みの受付で車号を直しても保存を止めない: 同じ客・新しい車号で受付を名乗り、署名を結ぶ', async () => {
    await confirmedNewReceipt(false);
    fireEvent.change(document.querySelector('[data-tour="plate-no"]')!, { target: { value: '5678' } });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => {});
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ customerId: A.id, plateNo: '5678', counterSessionId: 'live-new' });
    expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null);
  });
  it('ONの新規は客の明細確認から保存・署名結び付け・代理出紙を各一度だけ行う', async () => {
    await confirmedNewReceipt(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null);
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(liveCounter.collect).toHaveBeenCalledTimes(1);
    expect(current().savedSlipId).toBe(77);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(slipCreate).toHaveBeenCalledTimes(1); expect(liveCounter.attach).toHaveBeenCalledTimes(1); expect(agent.request).toHaveBeenCalledTimes(1);
  });
  it('OFFなら新規の客が明細確認しても自動保存・自動出紙しない', async () => {
    await confirmedNewReceipt(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(slipCreate).not.toHaveBeenCalled(); expect(liveCounter.attach).not.toHaveBeenCalled();
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });
  // A 意見⑪（#1464）: 新規の保存から裏の標签で走り切る（保存・署名結び付け・代理出紙を各一度・打勾）
  it('🔴 ONの新規は裏の標签でも客の明細確認から保存・結び付け・代理出紙を各一度だけ行い、標签に打勾する', async () => {
    await confirmedNewReceipt(true, undefined, false, true);
    expect(store().activeTabId).not.toBe(tabId);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null);
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(usePrintCueStore.getState().background[tabId]).toBe('printed');
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('裏のタブで印刷しました'), expect.anything());
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(slipCreate).toHaveBeenCalledTimes(1); expect(agent.request).toHaveBeenCalledTimes(1);
  });
  // A 意見④（#1464）: 裏の標签で確認の窓（登録番号）が開いたら、見えない窓で黙って止まらず「要確認」。自動では選ばない
  it('🔴 裏の標签で登録番号の確認の窓が開いたら、保存も紙も出さず「要確認」と言う（印刷失敗とは言わない）', async () => {
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    api.findByInvoiceRegistration.mockResolvedValue({ data: [B] });
    await confirmedNewReceipt(true, undefined, true, true);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(api.findByInvoiceRegistration).toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(usePrintCueStore.getState().background[tabId]).toBe('attention');
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('確認の窓が開いています'), expect.anything());
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('印刷できませんでした'), expect.anything());
  });
  it.each(['customer', 'reset', 'revision'])('自動保存中の%s切替後は旧確認から紙を出さない', async change => {
    let finish!: () => void; const saving = new Promise<void>(resolve => { finish = resolve; });
    await confirmedNewReceipt(true, saving);
    expect(slipCreate).toHaveBeenCalledTimes(1); expect(agent.request).not.toHaveBeenCalled();
    act(() => {
      if (change === 'customer') store().updateTabFields(tabId, { customerId: B.id, customerName: B.name });
      else if (change === 'reset') store().resetTabToNew(tabId, '次の担当');
      else store().updateTabItem(tabId, 0, { unitPrice: '200' });
    });
    await act(async () => { finish(); await saving; });
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
  });
  /* 🔴 本番 65444（2026-11-25）: 署名が届いた同じ瞬間に「自動収下」と「自動保存」が並んで走る。保存側の読み直しが
     収下の確定より先だと、保存の門が「資料の受け取りを待っています」で止め、同じ版は二度と試さない
     （収下は 25ms 後に済んだのに、客が確認しても紙が出なかった。前日 20:52 から 5 件）。 */
  describe('🔴 署名後の自動印刷: 収下がまだ途中でも、収下を待ってから保存・印刷する（65444）', () => {
    let finishCollect!: () => void;
    /** 後端が収下の後に作る「登録どおり」の控え */
    const defaultChoice = { choiceRev: 'c1', accountSelectionVersion: 'a1', identityVersion: 'i1', vehicleVersion: 'v1',
      name: { source: 'REGISTERED', value: A.name }, address: { source: 'REGISTERED', value: '合成住所' },
      chosenByOperatorId: 1, chosenAt: '2026-11-25T15:00:00', generatedBy: 'UNCHANGED_DEFAULT' };
    function profileOf(session: CounterSession) {
      const collected = !!session.collectedAt;
      return { sessionId: session.id, pcTabKey: tabId, accountId: A.id, accountSelectionVersion: 'a1', identityVersion: 'i1', vehicleVersion: 'v1',
        choiceRev: collected ? 'c1' : null, transactionProfileChoice: collected ? defaultChoice : null, ready: collected, signed: true, collected, canReselect: collected,
        reason: collected ? null : 'WAITING_COLLECTION',
        registered: { name: A.name, address: '合成住所' }, confirmed: { name: A.name, address: '合成住所' },
        vehicle: { plateNo: '1234', plateRegion: '', plateClass: '', plateKana: '' } };
    }
    /** 署名だけ済み（明細は未確認）・SIGNED 档・収下の応答は finishCollect() まで返さない */
    async function signedWhileCollecting(collectFails = 0) {
      store().updateTabFields(tabId, { customerId: A.id, customerName: A.name });
      values.set(AUTO_PRINT_ENABLED_KEY, 'on');
      liveCounter.session = { id: 'live-new', pcTabKey: tabId, customerId: A.id, plateNo: '1234', status: 'IN_PROGRESS', step: 'PROFILE', printTrigger: 'SIGNED' } as CounterSession;
      liveCounter.list.mockResolvedValue([liveCounter.session]);
      agent.receipt.mockResolvedValue(null);
      const held = new Promise<void>(resolve => { finishCollect = resolve; });
      let failures = collectFails;
      liveCounter.collect.mockImplementation(async () => {
        await held;
        if (failures-- > 0) throw new Error('synthetic collect failure');
        liveCounter.session = { ...liveCounter.session!, collectedAt: 'collected' }; return liveCounter.session;
      });
      profileApi.get.mockImplementation(async () => profileOf(liveCounter.session!));
      slipCreate.mockImplementation(async payload => ({ data: { ...savedResponse(77, payload).data, version: 1, totalNetWeight: 3 } }));
      worksheet(); await act(async () => {});
      const rev = counterDetailsSnapshot(current(), { segments: [], segmentAmounts: [] }).detailsRev;
      liveCounter.session = { ...liveCounter.session, step: 'DETAILS', signedAt: 'signed', profileConfirmedAt: 'confirmed',
        identityResolution: JSON.stringify({ outcome: 'ONE', customerId: A.id }),
        submittedJson: JSON.stringify({ declared: { party: 'INDIVIDUAL', name: A.name, phone: '0000000000' } }),
        details: { rev, total: current().totalAmount } } as CounterSession;
      await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
      return rev;
    }
    it('収下の応答を待っている間は保存しない・止めた扱いにもしない。返ったら保存・署名結び付け・代理出紙を各一度', async () => {
      await signedWhileCollecting();
      expect(liveCounter.collect).toHaveBeenCalledTimes(1);
      expect(slipCreate).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(liveCounter.collect).toHaveBeenCalledTimes(1);
      expect(slipCreate).toHaveBeenCalledTimes(1);
      expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null, false, tabId);
      expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    });
    it('収下に失敗した回は止まったまま繰り返さない。収下が済んだ後にもう一度だけ試して紙を出す', async () => {
      await signedWhileCollecting(1);
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(liveCounter.collect).toHaveBeenCalledTimes(1);
      expect(slipCreate).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
      // 受付の輪詢が 10 秒おいて収下をやり直す
      await act(async () => { await vi.advanceTimersByTimeAsync(16000); });
      expect(liveCounter.collect).toHaveBeenCalledTimes(2);
      // 画面の反映（effect）は act の終わりに流れるので、保存と出紙はその次の一拍で
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(liveCounter.collect).toHaveBeenCalledTimes(2);
      expect(slipCreate).toHaveBeenCalledTimes(1);
      expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null, false, tabId);
      expect(agent.request).toHaveBeenCalledTimes(1);
    });
    it('収下の後のやり直しも 1 回だけ（保存が別の理由で失敗しても繰り返さない）', async () => {
      await signedWhileCollecting(1);
      slipCreate.mockRejectedValue(new Error('synthetic save failure'));
      await act(async () => { finishCollect(); });
      for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
      expect(liveCounter.collect).toHaveBeenCalledTimes(2);
      expect(slipCreate).toHaveBeenCalledTimes(1); expect(agent.request).not.toHaveBeenCalled();
    });
    it.each(['タブを空にした', '別の客に替えた'])('収下の応答を待つ間に操作員が%sら、保存も紙も出さない', async change => {
      await signedWhileCollecting();
      act(() => {
        if (change === 'タブを空にした') store().resetTabToNew(tabId, '次の担当');
        else store().updateTabFields(tabId, { customerId: B.id, customerName: B.name });
      });
      await act(async () => { finishCollect(); });
      for (let i = 0; i < 3; i++) await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(slipCreate).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    });
    /* 🔴 A 審査 2026-11-25: 住所が空の受付（主檔に住所がある老客）は、署名・収下が済んでも後端が
       ready=false・WAITING_SIGNATURE を返し続ける。収下済みなのに「待ち」を登録し直すと、間を置かずに永遠に回る */
    it('🔴 収下が済んでも後端が「待ち」を返し続ける受付（住所が空）で、準備を繰り返さない', async () => {
      await signedWhileCollecting();
      profileApi.get.mockReset().mockImplementation(async () => {
        if (profileApi.get.mock.calls.length > 60) return await new Promise<never>(() => {});   // 回り続けたら打ち切る（試験を固めない）
        return { ...profileOf(liveCounter.session!), ready: false, signed: false, canReselect: false, reason: 'WAITING_SIGNATURE' };
      });
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      const settled = profileApi.get.mock.calls.length;
      for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
      expect(settled).toBeGreaterThan(0); expect(settled).toBeLessThan(10);
      // 受付の輪詢の読みは続いてよいが、保存の準備を伴う連打にはならない
      expect(profileApi.get.mock.calls.length).toBeLessThan(20);
      expect(liveCounter.collect).toHaveBeenCalledTimes(1);
      expect(slipCreate).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
    });
    it('🔴 収下は済んだが氏名・住所の読み直しだけ落ち続けたら、読めないまま保存せず繰り返さない。手の保存で出られる', async () => {
      await signedWhileCollecting();
      const ok = profileApi.get.getMockImplementation()!;
      let failing = true;
      profileApi.get.mockReset().mockImplementation(async (...args: unknown[]) => {
        if (failing && liveCounter.session?.collectedAt) throw new Error('synthetic profile read failure');
        return ok(...args);
      });
      await act(async () => { finishCollect(); });
      for (let i = 0; i < 3; i++) await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(profileApi.get.mock.calls.length).toBeLessThan(12);
      expect(slipCreate).not.toHaveBeenCalled(); expect(agent.request).not.toHaveBeenCalled();
      expect(current().errorMessage ?? '').toContain('iPad の受付を確認できませんでした');
      failing = false;
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(slipCreate).toHaveBeenCalledTimes(1);
      expect(slipCreate.mock.calls[0][0].transactionAddress).toBe('合成住所');
    });
    it('手の保存で、収下の後の読み直しが落ちたら「待っています」ではなく、もう一度保存するよう言う', async () => {
      await signedWhileCollecting();
      values.delete(AUTO_PRINT_ENABLED_KEY);
      const ok = profileApi.get.getMockImplementation()!;
      profileApi.get.mockReset().mockImplementation(async (...args: unknown[]) => {
        if (liveCounter.session?.collectedAt) throw new Error('synthetic profile read failure');
        return ok(...args);
      });
      await act(async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); });
      const seen: string[] = [];
      const unsubscribe = useSlipTabStore.subscribe(() => { const m = current()?.errorMessage; if (m && m !== seen.at(-1)) seen.push(m); });
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      unsubscribe();
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.join()).not.toContain('受け取りを待っています'); expect(seen.join()).toContain('iPad の受付を確認できませんでした');
      expect(slipCreate).not.toHaveBeenCalled();
    });
    it('🔴 収下の後の読み直しが一度だけ落ちたら、自動でもう一度だけ試して紙を出す', async () => {
      await signedWhileCollecting();
      const ok = profileApi.get.getMockImplementation()!;
      let failures = 0; let failing = true;
      profileApi.get.mockReset().mockImplementation(async (...args: unknown[]) => {
        if (failing && liveCounter.session?.collectedAt) { failures += 1; throw new Error('synthetic profile read failure'); }
        return ok(...args);
      });
      // 収下の確定と同じ一拍の読みだけ落とす
      await act(async () => { finishCollect(); for (let i = 0; i < 40 && failures === 0; i++) await Promise.resolve(); failing = false; });
      expect(failures).toBeGreaterThan(0);
      for (let i = 0; i < 3; i++) await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(slipCreate).toHaveBeenCalledTimes(1); expect(agent.request).toHaveBeenCalledTimes(1);
    });
    it('収下の後処理（氏名・住所の控えをタブへ写す）が済んでから保存する', async () => {
      await signedWhileCollecting();
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(slipCreate).toHaveBeenCalledTimes(1);
      expect(slipCreate.mock.calls[0][0]).toMatchObject({ customerName: A.name, transactionAddress: '合成住所' });
      expect(profileApi.choose).not.toHaveBeenCalled();
    });
    it('控えがまだ無い受付は、収下の後に読み直した資料で一組を決めてから保存する', async () => {
      await signedWhileCollecting();
      let chosen = false;
      profileApi.get.mockReset().mockImplementation(async () => {
        const p = profileOf(liveCounter.session!);
        return chosen ? p : { ...p, choiceRev: null, transactionProfileChoice: null };
      });
      profileApi.choose.mockReset().mockImplementation(async () => { chosen = true; return defaultChoice; });
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(profileApi.choose).toHaveBeenCalledTimes(1);
      expect(slipCreate).toHaveBeenCalledTimes(1);
      expect(slipCreate.mock.calls[0][0]).toMatchObject({ transactionAddress: '合成住所' });
      expect(profileApi.choose.mock.invocationCallOrder[0]).toBeLessThan(slipCreate.mock.invocationCallOrder[0]);
    });
    it.each(['start', 'done'] as const)('🔴 収下の応答を待つ間に操作員が受付を取り消したら（%s）、保存も署名の結び付けも紙も出さない（104037 と同じ形）', async phase => {
      await signedWhileCollecting();
      expect(stripCancel.fn).not.toBeNull();
      act(() => { stripCancel.fn!('live-new', 'start'); if (phase === 'done') stripCancel.fn!('live-new', 'done'); });
      await act(async () => { finishCollect(); });
      for (let i = 0; i < 3; i++) await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(slipCreate).not.toHaveBeenCalled(); expect(liveCounter.attach).not.toHaveBeenCalled();
      expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    });
    it('手で保存（Ctrl+S）しても、収下を待ってから保存できる（止めない）', async () => {
      await signedWhileCollecting();
      values.delete(AUTO_PRINT_ENABLED_KEY);
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      await act(async () => { finishCollect(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(slipCreate).toHaveBeenCalledTimes(1);
      expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null, false, tabId);
    });
  });
  it('自動準備の掛接失敗は予約・代理・PDFへ進まず同じ版を繰り返さない', async () => {
    liveCounter.attach.mockRejectedValue(new Error('synthetic attachment failure'));
    await confirmedNewReceipt(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect([...values.keys()].filter(key => key.startsWith('counter_auto_print_attempt_v1:'))).toEqual([]);
    expect(toast.error).toHaveBeenCalled();
    const attempts = liveCounter.attach.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(liveCounter.attach).toHaveBeenCalledTimes(attempts);
  });
  it('manual first print saves an unpersisted customer and order before capturing the print destination', async () => {
    api.create.mockResolvedValue({ data: { ...A, name: '入力客' } });
    slipCreate.mockResolvedValue({ data: { id: 77, slipNo: 77, version: 1, status: 'SAVED', customerId: A.id,
      customerName: '入力客', plateNo: '1234', totalAmount: 300, taxAmount: 27, items: [{ id: 1, productName: 'タイヤ', grossWeight: 3, emptyWeight: 0, dustRate: 0, weightDeduction: 0, dustDeduction: 0, netWeight: 3, unitPrice: 100, amount: 300 }] } });
    agent.receipt.mockResolvedValue(null);
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(api.create).toHaveBeenCalledTimes(1); expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(current().customerId).toBe(A.id); expect(current().savedSlipId).toBe(77);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
  });

  it('🔴 未保存で「印刷・記入」: 通知は受付の結び付け（テスト伝票の印もここで付く）が終わってから送る・紙はそれを待たない', async () => {
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: true, doLine: true,
      doSlack: false, doLedger: false, doSaleRecord: false });
    await confirmedNewReceipt(false);
    let finishAttach!: () => void;
    liveCounter.attach.mockImplementation((_session, slipId) => new Promise(resolve => { finishAttach = () => {
      liveCounter.session = { ...liveCounter.session!, slipId }; resolve({ attempted: true, handedOver: true }); }; }));
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(liveCounter.attach).toHaveBeenCalled();
    expect(executeActions, '結び付けの前に通知を送った').not.toHaveBeenCalled();
    await act(async () => { finishAttach(); await vi.advanceTimersByTimeAsync(300); });
    expect(executeActions).toHaveBeenCalledExactlyOnceWith(77, { print: false, email: true, line: true, slack: false, ledger: false });
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
  });
  it('🔴 結び付けが返らなくても、通知は上限まで待ってから送る（営業を止めない）', async () => {
    useSlipActionStore.getState().setAll({ doPrint: true, doEmail: true, doLine: false,
      doSlack: false, doLedger: false, doSaleRecord: false });
    await confirmedNewReceipt(false);
    liveCounter.attach.mockImplementation(() => new Promise(() => {}));
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(executeActions).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(executeActions).toHaveBeenCalledTimes(1);
  });
  it('新客の電話補完が終わる前に伝票保存・印刷を並行送信しない', async () => {
    api.create.mockResolvedValue({ data: { ...A, name: '入力客' } });
    let finishFill!: (result: object) => void;
    api.fillDeclaredFields.mockImplementationOnce(() => new Promise(resolve => { finishFill = resolve; }));
    await confirmedNewReceipt(false, undefined, true);
    expect(liveCounter.collect).toHaveBeenCalledTimes(1);
    expect(api.fillDeclaredFields).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await act(async () => {});
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.fillDeclaredFields).toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
    await act(async () => { finishFill({ data: { filled: ['phone'], kept: [], customer: A } }); });
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(liveCounter.attach).toHaveBeenCalledExactlyOnceWith('live-new', 77, null);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('電話補完の待機中に客を替えたら旧客の伝票を保存・印刷しない', async () => {
    api.create.mockResolvedValue({ data: { ...A, name: '入力客' } });
    let finishFill!: (result: object) => void;
    api.fillDeclaredFields.mockImplementationOnce(() => new Promise(resolve => { finishFill = resolve; }));
    await confirmedNewReceipt(false, undefined, true);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await act(async () => {});
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(slipCreate).not.toHaveBeenCalled();
    act(() => store().updateTabFields(tabId, { customerId: B.id, customerName: B.name }));
    await act(async () => { finishFill({ data: { filled: ['phone'], kept: [], customer: A } }); });
    expect(current().customerId).toBe(B.id);
    expect(slipCreate).not.toHaveBeenCalled();
    expect(liveCounter.attach).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
  });

  it('ACCEPTED recovery survives a fresh component/module mount without another physical post', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    cleanup(); resetAutoPrintAttemptsForTest(); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    const recovery = [...values].filter(([key]) => key.startsWith('slip_agent_print_job_v1:'));
    expect(recovery).toHaveLength(1); expect(JSON.stringify(recovery)).not.toContain(A.name);
    expect(JSON.stringify(recovery)).not.toContain(confirmedReceipt().details.rev);
  });
  it('an unknown poll result can be read again without reposting the stored pending job', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'pending', status: 'CLAIMED', slipIds: [77], expiresAt: new Date(Date.now() + 180000).toISOString() } });
    agent.read.mockRejectedValueOnce(new Error('lost response'));
    worksheet(); await act(async () => {}); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    // ③ 結果が読めない: 自動では刷り直さず、紙を見て選ぶ画面を出す（2026-10-13）
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' }).textContent).toContain('紙が出たか確認できません');
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    cleanup(); resetAutoPrintAttemptsForTest(); worksheet(); await act(async () => {});
    agent.read.mockResolvedValue({ data: { jobId: 'pending', status: 'ACCEPTED', slipIds: [77] } });
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
  });
  it('裁定 206: 紙が出たか言い切れないときの Enter は印刷成功にせず、釦を押せば成功になる', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'pending', status: 'CLAIMED', slipIds: [77], expiresAt: new Date(Date.now() + 180000).toISOString() } });
    agent.read.mockRejectedValueOnce(new Error('lost response'));
    worksheet(); await act(async () => {}); await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    const dialog = screen.getByRole('dialog', { name: '印刷結果の確認' });
    expect(dialog.textContent).toContain('紙が出たか確認できません');
    expect(document.activeElement).toBe(dialog);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' }); await act(async () => {});
    expect(agent.printResult).not.toHaveBeenCalled(); expect(agent.markPrinted).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '印刷成功' })); await act(async () => {});
    expect(agent.printResult).toHaveBeenCalledWith(77, { result: 'SUCCESS', printType: 'FIRST' });
  });
  it('裁定 206: 代理が受け付けた普段の確認は Enter 1 回で印刷成功のまま', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' }).textContent).not.toContain('紙が出たか確認できません');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '印刷成功' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' }); await act(async () => {});
    expect(agent.printResult).toHaveBeenCalledWith(77, { result: 'SUCCESS', printType: 'FIRST' });
  });
  it('customer changes after ACCEPTED cannot finalize old paper against the new customer', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    const success = screen.getByRole('button', { name: '印刷成功' });
    act(() => store().updateTabFields(tabId, { customerId: B.id, customerName: B.name }));
    fireEvent.click(success); await act(async () => {});
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    expect(agent.markPrinted).not.toHaveBeenCalled(); expect(agent.printResult).not.toHaveBeenCalled();
  });
  it('HTTP409 PRINT_AGENT_NOT_READY render falls back once and labels the browser route', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockRejectedValue({ response: { status: 409, data: { code: 'PRINT_AGENT_NOT_READY' } } });
    worksheet(); await act(async () => {});
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('ブラウザ'), expect.anything());
  });

  it('numeric server job IDs survive an actual form unmount/remount and reopen without a post', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 209, status: 'ACCEPTED', slipIds: [77] } });
    worksheet(); await act(async () => {}); cleanup(); resetAutoPrintAttemptsForTest();
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(agent.read).toHaveBeenCalledWith(77, 209);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
  });
  it('a same-name same-plate existing B selected during C creation cannot receive C saved print context', async () => {
    let finish!: (response: object) => void;
    api.create.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    slipCreate.mockResolvedValue({ data: { id: 77, slipNo: 77, version: 1, status: 'SAVED', customerId: A.id,
      customerName: '入力客', plateNo: '1234', totalAmount: 300, taxAmount: 27, items: [{ id: 1, productName: 'タイヤ', grossWeight: 3, emptyWeight: 0, dustRate: 0, weightDeduction: 0, dustDeduction: 0, netWeight: 3, unitPrice: 100, amount: 300 }] } });
    agent.receipt.mockResolvedValue(null); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    fireEvent.click(screen.getAllByRole('button', { name: '選択 同名既存B' })[0]); await act(async () => {});
    await act(async () => finish({ data: { ...A, name: '入力客' } }));
    expect(current().customerId).toBe(B.id); expect(current().savedSlipId).toBeNull();
    expect(agent.request).not.toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled();
    expect(current().saving).toBe(false); expect(current().clientRequestKey).toBeUndefined();
    const originalKey = slipCreate.mock.calls[0][0].clientRequestKey;
    slipCreate.mockResolvedValue({ data: { id: 78, slipNo: 78, version: 1, status: 'SAVED', customerId: B.id,
      customerName: '入力客', plateNo: '1234', totalAmount: 300, taxAmount: 27, items: [{ id: 1, productName: 'タイヤ', grossWeight: 3, emptyWeight: 0, dustRate: 0, weightDeduction: 0, dustDeduction: 0, netWeight: 3, unitPrice: 100, amount: 300 }] } });
    printPdf.mockResolvedValue([78]);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(slipCreate).toHaveBeenCalledTimes(2);
    expect(slipCreate.mock.calls[1][0].clientRequestKey).not.toBe(originalKey);
    expect(current().saving).toBe(false); expect(current().savedSlipId).toBe(78);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(78, { reprint: false });
  });
  it('invalidating an old accepted confirmation releases UI busy so the next confirmed order can print', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    act(() => store().updateTabFields(tabId, { customerId: B.id, customerName: B.name, savedSlipId: 78,
      savedSlipNo: 78, counterResetAt: Date.now(), isDirty: false }));
    agent.request.mockResolvedValue({ data: { jobId: 210, status: 'ACCEPTED', slipIds: [78] } });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(agent.request).toHaveBeenCalledTimes(2);
    expect(agent.request.mock.calls[1][0]).toBe(78);
  });

});

/**
 * 🔴 代理打印を止めた（大王 2026-10-10「打印代理…根本不生效，我就用 chrome 的打印功能得了…取消生效，
 * 不要然总有一个代理打印失败的消息弹出来」・本番は代理への出紙 0 件、心跳は 09-04 の家庭試験機が最後）。
 * この PC に「自動印刷 ON」が残っていても読まず、印刷はいつも Chrome。毎回の案内 toast も出さない。
 * 「印刷結果の確認」を「印刷せずに閉じる」で閉じたときの「備考に残して」の toast も出さない（記録 SKIPPED は残す）。
 */
describe('代理打印を開け直した後の兜底（2026-10-13 大王「现在全面打开」・総司令 ①〜④）', () => {
  const dialog = () => screen.getByRole('dialog', { name: '印刷結果の確認' });
  it('① 代理の状態が読めなければ依頼を作らず Chrome で 1 回だけ刷り、ブラウザーへ落ちたと一言いう', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); agent.status.mockRejectedValue(new Error('network'));
    worksheet(); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled();
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('ブラウザ'), expect.anything());
    expect(dialog().textContent).not.toContain('紙が出たか確認できません');
  });
  it('② 確かに出ていない（SLIP_PRINT_NOT_SENT）なら自動で Chrome へ切り替えて 1 回だけ刷る', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'ns', status: 'FAILED', printError: 'SLIP_PRINT_NOT_SENT', slipIds: [77] } });
    worksheet(); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('ブラウザ'), expect.anything());
  });
  it('③ 出たか分からない（FAILED）は自動で刷り直さず、「もう一度印刷／ブラウザーで印刷」を人に選ばせる', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'f', status: 'FAILED', printError: 'IPP_TIMEOUT', slipIds: [77] } });
    worksheet(); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain('紙が出たか確認できません');
    expect(dialog().textContent).toContain('IPP_TIMEOUT');
    expect(within(dialog()).getByRole('button', { name: 'もう一度印刷' })).toBeTruthy();
    expect(within(dialog()).getByRole('button', { name: 'ブラウザーで印刷' })).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
    expect(agent.markPrinted).not.toHaveBeenCalled(); expect(agent.printResult).not.toHaveBeenCalled();
  });
  it('③ 「ブラウザーで印刷」は代理へ送らず Chrome で 1 回だけ刷り、普段の確認へ戻る', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'f', status: 'FAILED', slipIds: [77] } });
    worksheet(); await act(async () => {});
    vi.mocked(toast.info).mockClear();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'ブラウザーで印刷' })); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: true });
    expect(dialog().textContent).not.toContain('紙が出たか確認できません');
    // 人が選んだ Chrome なので「代理が離線…」とは言わない
    expect(toast.info).not.toHaveBeenCalledWith(expect.stringContaining('離線'), expect.anything());
  });
  it('③ 「もう一度印刷」は人が押したときだけ、新しい依頼キーで代理へ 1 回送る（再印刷として）', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValueOnce({ data: { jobId: 'f', status: 'FAILED', slipIds: [77] } });
    worksheet(); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog()).getByRole('button', { name: 'もう一度印刷' })); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(2);
    expect(agent.request.mock.calls[1][1]).toMatchObject({ reprint: true });
    expect(agent.request.mock.calls[1][1].requestKey).not.toBe(agent.request.mock.calls[0][1].requestKey);
    expect(printPdf).not.toHaveBeenCalled();
    expect(dialog().textContent).not.toContain('紙が出たか確認できません');
  });
  it('③ もう一度も出たか分からなければ、また選ばせる（自動で 3 回目を送らない）', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'f', status: 'FAILED', slipIds: [77] } });
    worksheet(); await act(async () => {});
    fireEvent.click(within(dialog()).getByRole('button', { name: 'もう一度印刷' })); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(2); expect(printPdf).not.toHaveBeenCalled();
    expect(dialog().textContent).toContain('紙が出たか確認できません');
  });
  it('④ 同じ伝票・同じ版は、画面を開き直しても代理へ二度送らない', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    agent.request.mockResolvedValue({ data: { jobId: 'f', status: 'FAILED', slipIds: [77] } });
    worksheet(); await act(async () => {});
    cleanup(); worksheet(); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(agent.request).toHaveBeenCalledTimes(1); expect(printPdf).not.toHaveBeenCalled();
  });
});

describe('代理打印を止めた後（10-10）', () => {
  beforeEach(() => { agentSwitch.available = false; });
  afterEach(() => { agentSwitch.available = true; });
  const infoKeys = () => vi.mocked(toast.info).mock.calls.map(c => String(c[0]));

  it('この PC に ON が残っていても代理へ送らず Chrome で刷り、案内の toast を出さない', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(agent.request).not.toHaveBeenCalled(); expect(agent.status).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();   // 自動出紙もしない
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(agent.request).not.toHaveBeenCalled();
    expect(infoKeys()).toEqual([]);
    expect(screen.getByRole('dialog', { name: '印刷結果の確認' })).toBeTruthy();
  });

  it('止める前に送りかけた代理の控えが残っていても読まず、Chrome で刷る', async () => {
    agentSwitch.available = true;   // 止める前: この PC は自動印刷 ON で、代理へ送った控えが残っている
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on'); worksheet(); await act(async () => {});
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect([...values.keys()].some(key => key.startsWith('slip_agent_print_job_v1:'))).toBe(true);
    cleanup(); resetAutoPrintAttemptsForTest(); vi.clearAllMocks();
    agentSwitch.available = false;   // 止めた後に頁を開き直して手で刷る
    worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(agent.request).not.toHaveBeenCalled(); expect(agent.read).not.toHaveBeenCalled();
    expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false });
    expect(infoKeys()).toEqual([]);
  });

  it('「印刷せずに閉じる」は SKIPPED を記録するだけで toast を出さない', async () => {
    savedOrder(); worksheet(); await act(async () => {});
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await act(async () => {});
    expect(printPdf).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '印刷せずに閉じる' })); await act(async () => {});
    expect(agent.printResult).toHaveBeenCalledWith(77, { result: 'SKIPPED', printType: 'FIRST' });
    expect(infoKeys()).toEqual([]);
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
  });
});


describe('確認後の印刷の合図（大王 2026-10-13 方案 B・RULINGS 92 ④）', () => {
  const unconfirmed = () => { const r = confirmedReceipt(); return { ...r, status: 'IN_PROGRESS', detailsConfirmedAt: null,
    details: { rev: r.details.rev, total: r.details.total } }; };
  const line = () => screen.getByTestId('print-cue-line');
  const settlement = () => document.querySelector('.entry-form__settlement')!;
  /** 印刷釦の塊の静かな青い輪（押すまで残る） */
  const executeRing = () => document.querySelector('.entry-form__execute')!.getAttribute('data-print-cue');
  beforeEach(() => { usePrintCueStore.setState({ byTab: {}, chimed: new Set() }); printReadyChime.mockClear(); });

  it('🔴 未確認を見た後に確認へ変わった瞬間: 結算条が青くなり、1 行が「印刷してください」、手が出て、一度だけ鳴る', async () => {
    savedOrder();
    let receipt: object = unconfirmed();
    agent.receipt.mockImplementation(() => Promise.resolve(receipt));
    worksheet(); await act(async () => {});
    expect(line().getAttribute('data-print-cue')).toBeNull();
    expect(line().textContent).toContain('実行オプション');
    expect(settlement().getAttribute('data-print-cue')).toBeNull();

    receipt = confirmedReceipt();
    await act(async () => { await vi.advanceTimersByTimeAsync(2600); });
    expect(line().getAttribute('data-print-cue')).toBe('waiting');
    expect(line().textContent).toContain('お客様が明細を確認・署名しました → 印刷してください');
    expect(settlement().getAttribute('data-print-cue')).toBe('waiting');
    expect(executeRing()).toBe('waiting');
    expect(screen.getByTestId('print-cue-hand').hasAttribute('data-replay')).toBe(false);
    expect(usePrintCueStore.getState().byTab[tabId]).toBe('waiting');
    expect(printReadyChime).toHaveBeenCalledTimes(1);

    // 読み直しが続いても二度は鳴らない。30 秒押されなければ手をもう一度だけ（鳴らさない）
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(printReadyChime).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('print-cue-hand').hasAttribute('data-replay')).toBe(true);
  });

  it('頁を開いた時点で既に確認済み → 合図は出すが鳴らさない（読み直すたびに鳴らさない）', async () => {
    savedOrder();
    worksheet(); await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(line().getAttribute('data-print-cue')).toBe('waiting');
    expect(printReadyChime).not.toHaveBeenCalled();
  });

  it('🔴 確認の後に明細を直した → 青・手・「印刷待ち」は即座に外し、橙で「もう一度送る」へ', async () => {
    savedOrder();
    worksheet(); await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(line().getAttribute('data-print-cue')).toBe('waiting');
    act(() => store().updateTabItem(tabId, 0, { unitPrice: '120' }));
    await act(async () => {});
    expect(line().getAttribute('data-print-cue')).toBe('revoked');
    expect(line().textContent).toContain('「もう一度送る」');
    expect(settlement().getAttribute('data-print-cue')).toBeNull();
    expect(executeRing()).toBeNull();
    expect(screen.queryByTestId('print-cue-hand')).toBeNull();
    expect(usePrintCueStore.getState().byTab[tabId]).toBeUndefined();
  });

  it('🔴 販売で先に印刷し、後から客が確認した → 鳴らさない・動かさない・青くしない。緑の 1 行と「確認済」だけ', async () => {
    savedOrder(); store().updateTabFields(tabId, { slipType: 'SALE', taxRate: 10, slipStatus: 'PRINTED', isDirty: false });
    let receipt: object = unconfirmed();
    agent.receipt.mockImplementation(() => Promise.resolve(receipt));
    worksheet(); await act(async () => {});
    receipt = confirmedReceipt();
    await act(async () => { await vi.advanceTimersByTimeAsync(2600); });
    expect(line().getAttribute('data-print-cue')).toBe('printedConfirmed');
    expect(line().textContent).toContain('印刷済み・操作は不要');
    expect(settlement().getAttribute('data-print-cue')).toBeNull();
    expect(screen.queryByTestId('print-cue-hand')).toBeNull();
    expect(printReadyChime).not.toHaveBeenCalled();
    expect(usePrintCueStore.getState().byTab[tabId]).toBe('printedConfirmed');
  });

  it('🔴 自動印刷の PC: 青くして「自動で印刷しています」と言うが、細線手は出さない（押させない）', async () => {
    savedOrder(); values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    worksheet(); await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(agent.request).toHaveBeenCalledTimes(1);
    expect(line().getAttribute('data-print-cue')).toBe('waiting');
    expect(line().textContent).toContain('自動で印刷しています');
    expect(executeRing()).toBe('auto'); // 押させないので輪（'waiting' の様式）は付けない
    expect(screen.queryByTestId('print-cue-hand')).toBeNull();
  });

  it('🔴 印刷済みの伝票を刷り直している間も、実行の上の 1 行は消さず「受付を確認し…準備しています」を出す', async () => {
    savedOrder(); agent.receipt.mockResolvedValue(null);
    store().updateTabFields(tabId, { slipStatus: 'PRINTED', isDirty: false });
    printPdf.mockImplementation(() => new Promise(() => {}));
    worksheet(); await act(async () => {});
    // 最高指示 111: 行の席は常に在る（空）。刷り直しで行が差し込まれて釦が下がらない
    expect(line().textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '印刷' })); await act(async () => {});
    expect(line().getAttribute('data-print-cue')).toBe('preparing');
    expect(line().textContent).toContain('受付を確認し、伝票と署名を準備しています');
  });
});
