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
const slipCreate = vi.hoisted(() => vi.fn());
const scaleLink = vi.hoisted(() => vi.fn());
/* 大秤は既定で「無い」（404・秤台条を出さない）。末尾の M3/M4 だけ繋がった大秤を返す */
const scaleFeed = vi.hoisted(() => ({ status: vi.fn(), wait: vi.fn() }));
vi.mock('../api/scale', async importOriginal => {
  const real = await importOriginal<typeof import('../api/scale')>();
  return { ...real, scaleApi: { ...real.scaleApi, linkSlip: scaleLink, status: scaleFeed.status, wait: scaleFeed.wait } };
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
  getCounterTransactionProfile: vi.fn().mockRejectedValue({response:{status:404}}),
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
import { resetAutoPrintAttemptsForTest } from '../utils/slipAutoPrint';
import { toast } from 'sonner';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import { useScaleStore } from '../hooks/useScaleLive';
import type { ScaleOne } from '../api/scale';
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
  scaleFeed.status.mockReset().mockRejectedValue({ response: { status: 404 } });
  scaleFeed.wait.mockReset().mockReturnValue(new Promise(() => {}));
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); useScaleStore.getState().set(null); });

/*
 * /evolve 段 1（2026-11-12）: 開単の印刷の「失敗の道」。上の土台（mock・beforeEach）は SlipForm.agentPrint.render.test.tsx の写し。
 *  A4 —「印刷成功」の後に印刷済みの記録（mark-printed）だけ届かない: 前は窓が閉じて toast だけ、残る「印刷」でもう 1 枚出た。
 *  A1 — 受付を読む段で落ちる: 前は toast だけで赤い強制印刷が出なかった（裁定 92）。
 */
async function printAndOpenConfirm() {
  savedOrder(); worksheet(); await act(async () => {});
  await act(async () => { fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await vi.advanceTimersByTimeAsync(100); });
  expect(printPdf).toHaveBeenCalledTimes(1);
  return screen.getByRole('dialog', { name: '印刷結果の確認' });
}

describe('/evolve 段 1 A4: 印刷済みの記録だけ届かなかった', () => {
  it('🔴 窓を「記録を送り直す」で開き直し、押すと記録だけ送る（紙・SUCCESS・印刷回数を二度足さない）', async () => {
    const dialog = await printAndOpenConfirm();
    agent.markPrinted.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503, data: { message: '一時的に使えません' } } });
    fireEvent.click(within(dialog).getByRole('button', { name: '印刷成功' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(agent.markPrinted).toHaveBeenCalledTimes(1);
    expect(current().slipStatus).toBe('SAVED');
    const printsAfterFirst = current().actionsDone?.print;
    // 同じ窓が「記録を送り直す」で戻る（理由つき）
    const again = screen.getByRole('dialog', { name: '印刷結果の確認' });
    expect(again.textContent).toContain('「印刷済み」の記録が届きませんでした');
    fireEvent.click(within(again).getByRole('button', { name: '記録を送り直す' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(agent.markPrinted).toHaveBeenCalledTimes(2);
    expect(agent.markPrinted.mock.calls[1][0]).toBe(77);
    expect(current().slipStatus).toBe('PRINTED');
    expect(printPdf).toHaveBeenCalledTimes(1); // 紙はもう出ない
    expect(agent.printResult.mock.calls.filter(c => c[1]?.result === 'SUCCESS')).toHaveLength(1);
    expect(current().actionsDone?.print).toBe(printsAfterFirst); // 印刷回数は 1 回目の分だけ
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
  });

  it('🔴 送り直しの窓から刷り直しを選んでも、実行で切った「出納帳へ記入」を開かない（Codex P2 #1604）', async () => {
    // beforeEach で doLedger: false —— 実行の時点で「出納帳へは記入しない」と決めてある
    const dialog = await printAndOpenConfirm();
    agent.markPrinted.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503, data: {} } });
    fireEvent.click(within(dialog).getByRole('button', { name: '印刷成功' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const again = screen.getByRole('dialog', { name: '印刷結果の確認' });
    fireEvent.click(within(again).getByTestId('print-result-retry'));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const third = screen.getByRole('dialog', { name: '印刷結果の確認' });
    fireEvent.click(within(third).getByRole('button', { name: '印刷成功' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(current().slipStatus).toBe('PRINTED');
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('出納帳へは記入していません'));
    expect(screen.queryByRole('dialog', { name: /出納帳/ })).toBeNull();
  });

  it('送り直しの窓を閉じたら SKIPPED を重ねず、伝票が保存済のままだと言う', async () => {
    const dialog = await printAndOpenConfirm();
    agent.markPrinted.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503, data: {} } });
    fireEvent.click(within(dialog).getByRole('button', { name: '印刷成功' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const again = screen.getByRole('dialog', { name: '印刷結果の確認' });
    fireEvent.click(within(again).getByRole('button', { name: '印刷せずに閉じる' }));
    await act(async () => {});
    expect(agent.printResult.mock.calls.filter(c => c[1]?.result === 'SKIPPED')).toHaveLength(0);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('「保存済」のまま'), expect.anything());
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
  });
});

describe('/evolve 段 1 A5: PDF・印刷画面の失敗を「PDF生成に失敗しました」で呑まない', () => {
  it('🔴 印刷画面が開かないときはそう言い、強制印刷は出さない（同じ PDF を通るので救えない）', async () => {
    const { PrintWindowError } = await import('../utils/printWindowError');
    printPdf.mockRejectedValueOnce(new PrintWindowError('windowBlocked'));
    savedOrder(); worksheet(); await act(async () => {});
    await act(async () => { fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!); await vi.advanceTimersByTimeAsync(100); });
    expect(toast.error).toHaveBeenCalledWith('印刷画面を開けず、紙は出ていません。もう一度「印刷」を押してください', expect.anything());
    expect(toast.error).not.toHaveBeenCalledWith('PDF生成に失敗しました');
    expect(document.querySelector('[data-testid="force-print-bar"]')).toBeNull();
  });
});

/* 取数が終わって灰に退いた大秤（元の配置の秤台条）は、紙が出なかったら戻る（11-19「取数结束后退场」叫び戻し・A 査読 #1757 M3/M4）。
   「印刷できましたか」が開いている間は灰。「印刷せずに閉じる」・刷り直しの失敗で実時の秤台条へ戻す */
describe('大秤の秤台条: 紙が出なかったら灰から戻る', () => {
  const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
  const truck: ScaleOne = { enabled: true, connected: true, value: 5620, stable: true, seq: 7, taken: false, ageMs: 100, step: 10 };
  beforeEach(() => { scaleFeed.status.mockResolvedValue({ token: 'b:1', small: off, truck }); });

  it('🔴 M3: 「印刷せずに閉じる」で実時の秤台条に戻る（保存済・未変更のままでも）', async () => {
    const dialog = await printAndOpenConfirm();
    expect(screen.getByTestId('scale-band-rest').dataset.mode).toBe('rest');
    expect(screen.queryByTestId('scale-band')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '印刷せずに閉じる' }));
    await act(async () => {});
    expect(current().isDirty).toBe(false);
    expect(screen.queryByTestId('scale-band-rest')).toBeNull();
    expect(screen.getByTestId('scale-band').textContent).toContain('5,620');
  });

  it('🔴 M4: 刷り直しが失敗したら実時の秤台条に戻る', async () => {
    const dialog = await printAndOpenConfirm();
    expect(screen.getByTestId('scale-band-rest').dataset.mode).toBe('rest');
    // 刷り直しが通ると「印刷できましたか」がまた開いて灰に戻るので、刷り直しを失敗させる
    printPdf.mockRejectedValueOnce(new Error('synthetic print failure'));
    fireEvent.click(within(dialog).getByTestId('print-result-retry'));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(screen.queryByRole('dialog', { name: '印刷結果の確認' })).toBeNull();
    expect(screen.queryByTestId('scale-band-rest')).toBeNull();
    expect(screen.getByTestId('scale-band')).toBeTruthy();
  });
});
