// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipActionStore } from '../stores/useSlipActionStore';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import type { Customer, Slip } from '../types';
import { forgetClosedCounterTab } from '../utils/counterTabClose';

// 2026-09-19 の負荷試験では断言エラーではなく 5 秒の timeout だけが観察され、
// 当時のファイル単位予算を 15 秒にした。これはその時点の観察で、別の競争を否定しない。
// 2026-09-29: 印刷前の WebCrypto 摘要を制御して、空 act 後の断言が早い RED を確認。
// 本例は摘要完了後の実際の print 呼出を待つ。既存予算や全量の並行度は変えない。
vi.setConfig({ testTimeout: 15000 });

const api = vi.hoisted(() => ({ getById: vi.fn(), searchByPlateExact: vi.fn(), search: vi.fn(),
  delete: vi.fn(), create: vi.fn(), update: vi.fn(), updatePlateDetails: vi.fn(), listSalesPartners: vi.fn(), listContacts: vi.fn(),
  findByInvoiceRegistration: vi.fn(), findSameName: vi.fn(), recentPlates: vi.fn() }));
const slipCreate = vi.hoisted(() => vi.fn());
const slipUpdate = vi.hoisted(() => vi.fn());
const printPdf = vi.hoisted(() => vi.fn());
const executeActions = vi.hoisted(() => vi.fn());
const getSideImage = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: api }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, update: slipUpdate, executeActions,
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/printPdf', () => ({ printSlipGroup: printPdf }));
vi.mock('../api/idDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('../api/idDocuments')>(),
  idDocumentApi: { ...(await importOriginal<typeof import('../api/idDocuments')>()).idDocumentApi, getSideImage },
  scannerAgentApi: { status: vi.fn().mockResolvedValue({ data: { online: false } }) },
}));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
// These identity scenarios have no reception. Supply its successful empty read explicitly;
// a real failed HTTP request must keep the production tab guarded as UNKNOWN.
vi.mock('../api/counter', async importOriginal => ({
  ...await importOriginal<typeof import('../api/counter')>(),
  listCounterSessionsByTab: vi.fn().mockResolvedValue([]),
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
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: ({ onPick, onClear }: { onPick: (number: string, meta: object) => void; onClear?: () => void }) =>
  <><button onClick={() => onPick('T1234567890123', {})}>Pick registration</button>{onClear && <button onClick={onClear}>Clear registration</button>}</> }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
// toast() 本体も呼ばれる（車号欄で档案と違う車号の客を選んだときの「登録を変える」通知・10-26）ので関数にする
const { toastMock } = vi.hoisted(() => ({ toastMock: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: toastMock }));
import SlipForm from './SlipForm';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;
const current = () => store().tabs.find(tab => tab.id === tabId)!;
const customer = (id: number, name: string): Customer => ({ id, name, plateNo: '1234', region: '', features: '', invoiceRegistration: '' });
const A = customer(1, '候補Ａ'); const B = customer(2, '履歴Ｂ');
function deferred() {
  let resolve!: (data: { data: Customer }) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<{ data: Customer }>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function worksheet() { return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />); }
/** 発票の札は法人・個人事業主にだけ出る（大王 2026-10-26）。札の時序を見る試験はその客を法人にする */
const corporate = (customerId: number) => ({ customerKindChoice: { kind: 'CORPORATE' as const, customerId, resetAt: current().counterResetAt } });
async function openCandidates() {
  // 焦点だけでは検索しない（再読込でブラウザが戻した焦点で候補が開かないため）。実ブラウザの
  // クリックは focus → click の順なので、その順で叩く
  const plate = document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!;
  fireEvent.focus(plate);
  fireEvent.click(plate);
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
}
async function chooseFirst() {
  const plate = document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!;
  fireEvent.keyDown(plate, { key: 'ArrowDown' });
  fireEvent.keyDown(plate, { key: 'Enter' });
  await act(async () => {});
}
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  slipUpdate.mockReset().mockResolvedValue({ data: { id: 77, slipNo: 77, version: 2, customerId: A.id, slipType: 'PURCHASE', paymentMethod: 'CASH', items: [], totalAmount: 300, taxAmount: 27 } });
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 20, y: 20, left: 20, top: 20, right: 820, bottom: 620, width: 800, height: 600, toJSON() {} });
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipActionStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
  useSlipActionStore.getState().setAll({ doPrint: true, doEmail: false, doLine: false, doSlack: false, doLedger: false, doSaleRecord: false });
  // Test isolation must not rely on the guarded production close operation releasing unknown sessions.
  store().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  store().closeAllTabs(); tabId = store().activeTabId;
  store().updateTabFields(tabId, { customerName: '入力客', plateNo: '1234', operatorName: '担当' });
  store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
  api.getById.mockImplementation(id => Promise.resolve({ data: id === 1 ? A : B }));
  api.searchByPlateExact.mockResolvedValue({ data: [A, B] });
  api.search.mockResolvedValue({ data: {data: [A, B], totalCount: 2} });
  api.delete.mockResolvedValue({});
  api.listSalesPartners.mockResolvedValue({ data: [] });
  api.listContacts.mockResolvedValue({ data: [] });
  api.findSameName.mockResolvedValue({ data: [] });   // 既定: 同名の売り先・法人はいない
  api.findByInvoiceRegistration.mockResolvedValue({ data: [] });   // 既定: 同じ登録番号の既存客はいない（BOARD #98 ⑤）
  getSideImage.mockResolvedValue({ data: { mime: 'image/png', imageBase64: 'AQ==' } });
  api.update.mockResolvedValue({ data: A });
  api.updatePlateDetails.mockResolvedValue({ data: A });
  printPdf.mockResolvedValue(undefined);
  executeActions.mockResolvedValue({ data: {} });
  slipUpdate.mockReset();
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('既存伝票の更新が409なら古いsavedSlipIdでPDFを出さない', async () => {
  store().updateTabFields(tabId, { customerId: A.id, customerName: A.name, customerNameKana: 'かな',
    customerInvoiceRegistration: '', savedSlipId: 77, savedSlipNo: 77, savedSlipVersion: 1, slipStatus: 'SAVED', isDirty: true });
  slipUpdate.mockRejectedValue({ response: { status: 409, data: { message: '他の端末で更新されています' } } });
  worksheet();
  fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
  await act(async () => {});
  expect(slipUpdate).toHaveBeenCalled(); expect(printPdf).not.toHaveBeenCalled(); expect(executeActions).not.toHaveBeenCalled();
});

describe('identity safety in the actual order form and candidate dropdown', () => {
  // 🔴 大王 2026-10-24 問答卡「点哪里都选客」: 写しは hover で拡大（焦点を奪わず一覧も畳まない）、押せば客を選ぶ
  it('hovering a driver card face previews the copy without blurring the plate input; pressing the card selects the company', async () => {
    const company = { ...A, corporate: true, counterEvidence: { requiresContact: true } };
    api.searchByPlateExact.mockResolvedValue({ data: [company] });
    api.listContacts.mockResolvedValue({ data: [{ id: 71, customerId: A.id, name: '合成司机Ａ', phone: null,
      counterEvidence: { hasFrontImage: true, hasBackImage: false, frontMaterialLive: true } }] });
    worksheet(); await openCandidates();
    const plate = document.querySelector<HTMLInputElement>('input[data-tour="plate-no"]')!;
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    act(() => plate.focus());
    // 裁定 175〔仮番〕: 旧い「保存資料を見る」の選択欄は無くなり、司機は帯のカードで出る
    expect(screen.queryByRole('combobox', { name: '担当者の保存資料を見る' })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const image = screen.getByAltText('合成司机Ａ の証明書写し');
    fireEvent.load(image);
    fireEvent.mouseEnter(screen.getByTestId('driver-face-71'));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByTestId('candidate-hover-preview')).toBeTruthy();
    expect(document.activeElement).toBe(plate);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current().customerId).toBeUndefined();
    const card = screen.getByTestId('candidate-driver-pick-71');
    fireEvent.mouseDown(card);
    expect(document.activeElement, 'カードを押しても車号の欄から焦点を奪わない').toBe(plate);
    fireEvent.click(card);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(current().customerId).toBe(A.id);
  });

  it('narrows same-number candidates using the actual plate editor and restores them after explicit clear', async () => {
    const sagami = { ...A, name: '合成相模客', plateNo: '8888', corporate: false, plateRegion: '相模', plateClass: '222', plateKana: 'あ' };
    const shonan = { ...B, name: '合成湘南客', plateNo: '8888', corporate: false, plateRegion: '湘南', plateClass: '333', plateKana: 'い' };
    api.searchByPlateExact.mockResolvedValue({ data: [sagami, shonan] });
    store().updateTabFields(tabId, { customerName: '', plateNo: '8888' });
    worksheet(); await openCandidates();
    expect(screen.getByText(sagami.name)).toBeTruthy();
    expect(screen.getByText(shonan.name)).toBeTruthy();
    expect(current().customerId).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: '地域・分類・かな' }));
    fireEvent.change(screen.getByRole('textbox', { name: '地域' }), { target: { value: '相模' } });
    fireEvent.change(screen.getByRole('textbox', { name: '分類番号' }), { target: { value: '222' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'かな' }), { target: { value: 'あ' } });
    await openCandidates();
    expect(screen.getByText(sagami.name)).toBeTruthy();
    expect(screen.queryByText(shonan.name)).toBeNull();
    expect(current()).toMatchObject({ plateNo: '8888', pendingPlateRegion: '相模', pendingPlateClass: '222', pendingPlateKana: 'あ' });
    expect(current().customerId).toBeUndefined();
    expect(api.update).not.toHaveBeenCalled();
    expect(api.updatePlateDetails).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: '地域' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('textbox', { name: '分類番号' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'かな' }), { target: { value: '' } });
    expect(screen.getByText(shonan.name)).toBeTruthy();
    expect(current().customerId).toBeUndefined();
  });

  it('applies current plate details to a late response and leaves ambiguous historical customers for human selection', async () => {
    let release!: (value: { data: Customer[] }) => void;
    api.searchByPlateExact.mockReturnValue(new Promise(resolve => { release = resolve; }));
    store().updateTabFields(tabId, { customerName: '', plateNo: '8888' });
    worksheet(); await openCandidates();
    fireEvent.click(screen.getByRole('button', { name: '地域・分類・かな' }));
    fireEvent.change(screen.getByRole('textbox', { name: '地域' }), { target: { value: '相模' } });
    const sagami = { ...A, name: '同牌合成甲', plateNo: '8888', plateRegion: '相模' };
    const twin = { ...B, id: 3, name: '同牌合成乙', plateNo: '8888', plateRegion: '相模' };
    const missing = { ...B, id: 4, name: '詳細不明合成客', plateNo: '8888', region: '湘南', plateRegion: undefined };
    const wrong = { ...B, name: '別地域合成客', plateNo: '8888', plateRegion: '湘南' };
    await act(async () => release({ data: [sagami, twin, missing, wrong] }));
    await openCandidates();
    [sagami, twin, missing].forEach(c => expect(screen.getByText(c.name)).toBeTruthy());
    expect(screen.queryByText(wrong.name)).toBeNull();
    expect(current().customerId).toBeUndefined();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('blocks printing a clean saved order with an invalid plate draft and recovers after correcting it', async () => {
    // 車牌訂正は今回の伝票に保存する。応答もその明細を計算済みの形で返す。
    slipUpdate.mockImplementation(async (_id, payload) => ({data:{...payload,id:77,slipNo:77,version:2,status:'SAVED',
      totalAmount:300,taxAmount:27,items:payload.items.map((row:Record<string,number>,index:number) => ({...row,id:100+index,
        dustDeduction:0,netWeight:row.grossWeight-row.emptyWeight-row.weightDeduction,
        amount:Math.floor((row.grossWeight-row.emptyWeight-row.weightDeduction)*row.unitPrice)}))}}));
    const originalCrypto = globalThis.crypto;
    let releaseDigest!: (bytes: ArrayBuffer) => void;
    const digestGate = new Promise<ArrayBuffer>(resolve => { releaseDigest = resolve; });
    // 手動予約と job 回復鍵が別々に摘要しても、同じ制御門を解放する。
    const digest = vi.fn(() => digestGate);
    vi.stubGlobal('crypto', { randomUUID: () => originalCrypto.randomUUID(), subtle: { digest } });
    store().updateTabFields(tabId, { customerId: A.id, customerName: A.name, customerNameKana: 'かな',
      customerInvoiceRegistration: '', savedSlipId: 77, savedSlipNo: 77, slipStatus: 'SAVED', isDirty: false });
    worksheet();
    fireEvent.click(screen.getByRole('button', { name: '地域・分類・かな' }));
    fireEvent.change(screen.getByRole('textbox', { name: '地域' }), { target: { value: '未確定地域' } });
    expect(current().isDirty).toBe(false);
    expect(store().hasInvalidPlateEditor(tabId)).toBe(true);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await act(async () => {});
    expect(printPdf).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: '地域' }), { target: { value: '相模' } });
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    await act(async () => {});
    expect(store().hasInvalidPlateEditor(tabId)).toBe(false);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    await act(async () => {});
    // 空の act は WebCrypto の完了を保証しない。制御した摘要待ちで旧断言の競争を固定する。
    expect(slipUpdate).toHaveBeenCalledTimes(1);
    expect(current()).toMatchObject({ isDirty: false, hasError: false });
    await vi.waitFor(() => expect(digest).toHaveBeenCalledTimes(1));
    expect(printPdf).not.toHaveBeenCalled();
    await act(async () => releaseDigest(new Uint8Array(32).buffer));
    // 検証対象はブラウザ出力の呼出。任意の時間や shell の表示ではなく、その実際の行動を待つ。
    await vi.waitFor(() => expect(printPdf).toHaveBeenCalledExactlyOnceWith(77, { reprint: false }));
  });

  it('does not print the old saved version when new-customer plate validation rejects saving', async () => {
    store().updateTabFields(tabId, { savedSlipId: 78, savedSlipNo: 78, slipStatus: 'SAVED', isDirty: true });
    api.searchByPlateExact.mockResolvedValue({ data: [] });
    worksheet(); await openCandidates();
    fireEvent.click(screen.getByRole('button', { name: /新規顧客を登録/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'かな' }), { target: { value: 'お' } });
    expect(store().hasInvalidPlateEditor(tabId)).toBe(true);
    fireEvent.click(document.querySelector('[data-tour="btn-execute"]')!);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => {});
    expect(printPdf).not.toHaveBeenCalled();
    expect(executeActions).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();

    act(() => store().setPlateEditorValidity(tabId, 'another-editor', false));
    fireEvent.click(screen.getByTitle('閉じる'));
    expect(store().plateEditorValidity[tabId]).toEqual({ 'another-editor': false });
    act(() => store().clearPlateEditorValidity(tabId, 'another-editor'));
    expect(store().hasInvalidPlateEditor(tabId)).toBe(false);
  });

  it('removes an unmounted new-customer editor guard when the plate number is cleared', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [] });
    worksheet(); await openCandidates();
    fireEvent.click(screen.getByRole('button', { name: /新規顧客を登録/ }));
    fireEvent.change(screen.getByRole('textbox', { name: '地域' }), { target: { value: '未確定地域' } });
    expect(store().hasInvalidPlateEditor(tabId)).toBe(true);
    fireEvent.change(document.querySelector('input[data-tour="plate-no"]')!, { target: { value: '' } });
    expect(screen.queryByRole('textbox', { name: '地域' })).toBeNull();
    expect(store().hasInvalidPlateEditor(tabId)).toBe(false);
  });

  it('leaves the previous new-customer flow when the plate number changes', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [] });
    worksheet(); await openCandidates();
    fireEvent.click(screen.getByRole('button', { name: /新規顧客を登録/ }));
    expect(screen.getByText('新規顧客')).toBeTruthy();
    fireEvent.change(document.querySelector('input[data-tour="plate-no"]')!, { target: { value: '9876' } });
    expect(screen.queryByText('新規顧客')).toBeNull();
    expect(screen.queryByRole('textbox', { name: '地域' })).toBeNull();
  });

  it('opens an empty search result without inserting a registration link below the plate input', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [] });
    worksheet(); await openCandidates();
    const plate = document.querySelector('input[data-tour="plate-no"]')!;
    const action = screen.getByRole('button', { name: /新規顧客を登録/ });
    expect(plate.closest('.entry-form__plate')?.contains(action)).toBe(false);
    fireEvent.keyDown(plate, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(action);
    fireEvent.click(action);
    expect(current().plateNo).toBe('1234');
    expect(api.update).not.toHaveBeenCalled();
  });

  it('does not mark a failed search as an unregistered customer', async () => {
    api.searchByPlateExact.mockRejectedValue(new Error('offline'));
    worksheet(); await openCandidates();
    expect(screen.getByText('顧客を検索できませんでした')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /新規顧客を登録/ })).toBeNull();
    api.searchByPlateExact.mockResolvedValue({ data: [A] });
    fireEvent.click(screen.getByRole('button', { name: /再検索/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.queryByText('顧客を検索できませんでした')).toBeNull();
    expect(screen.getAllByText(A.name).length).toBeGreaterThan(0);
  });

  // 2026-10-07 Q-20261007-27 で反転: 09-30 は「会社の車 1 台の主档は書き換えない」だったが、弹窗の「保存到：{name}」を本当にする裁定になった。
  // 主档に値が有っても更新する・上書き確認は出さない（大王「这个客户的数据应该被更新」・会社は最近使った車が残る）。
  it('車牌詳細は「完了」で選んだ客（会社を含む）の主档へ最新値として更新する', async () => {
    store().updateTabFields(tabId, { customerId: A.id, customerName: A.name });
    worksheet();
    fireEvent.click(screen.getByRole('button', { name: '地域・分類・かな' }));
    fireEvent.click(screen.getByRole('button', { name: '相模' }));
    fireEvent.click(screen.getByRole('button', { name: '300' }));
    fireEvent.click(screen.getByRole('button', { name: 'あ' }));
    fireEvent.click(screen.getByRole('presentation'));
    await act(async () => {});
    expect(current()).toMatchObject({ plateNo: '1234', pendingPlateRegion: '相模', pendingPlateClass: '300', pendingPlateKana: 'あ' });
    expect(api.updatePlateDetails).toHaveBeenCalledTimes(1);
    expect(api.updatePlateDetails).toHaveBeenCalledWith(A.id, expect.objectContaining({ plateRegion: '相模', plateClass: '300', plateKana: 'あ' }));
    expect(screen.queryByRole('button', { name: '完了' })).toBeNull();
  });

  it('会社候補の旧車号で本来店の車号と詳細を置換しない', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [{ ...A, plateNo: '7777', plateRegion: '旧地域', plateClass: '777', plateKana: 'い' }] });
    store().updateTabFields(tabId, { pendingPlateRegion: '横浜', pendingPlateClass: '400', pendingPlateKana: 'あ' });
    worksheet(); await openCandidates(); await chooseFirst();
    expect(current()).toMatchObject({ customerId: A.id, plateNo: '1234', pendingPlateRegion: '横浜', pendingPlateClass: '400', pendingPlateKana: 'あ' });
    expect(api.updatePlateDetails).not.toHaveBeenCalled();
    // 車号欄でも打った車号を候補へ渡す（10-26）→ 顧客名欄と同じく「この伝票は 1234 で記録・登録は 7777 のまま」＋「登録を変える」
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(String(toastMock.mock.calls[0][0])).toMatch(/1234[\s\S]*7777/);
    expect(toastMock.mock.calls[0][1]).toMatchObject({ action: { label: expect.stringContaining('1234') } });
  });

  it('🔴 車号欄で档案と違う車号の客を選ぶと、この車号で切った伝票の地名・分類番号・かなで埋める（大王 2026-10-26）', async () => {
    api.searchByPlateExact.mockResolvedValue({ data: [{ ...A, plateNo: '5347', plateRegion: '相模', plateClass: '400', plateKana: 'と',
      slipPlateLastUsedAt: '2026-10-24', slipPlateRegion: '横浜', slipPlateClass: '500', slipPlateKana: 'さ' }] });
    worksheet(); await openCandidates(); await chooseFirst();
    // 档案の車（5347・相模）の詳細ではなく、この車号（1234）の伝票の詳細。車号は打ったまま
    expect(current()).toMatchObject({ customerId: A.id, plateNo: '1234', pendingPlateRegion: '横浜', pendingPlateClass: '500', pendingPlateKana: 'さ' });
    expect(toastMock).not.toHaveBeenCalled();
  });

  describe('候補で車を押す（裁定 192〔仮番〕・大王 2026-11-04 問答卡）', () => {
    const withCars = { ...A, plateNo: '4298', plateRegion: '横浜', plateClass: '100', plateKana: 'あ', plateHistoryTotal: 2, plateHistory: [
      { plateNo: '4298', plateRegion: '横浜', plateClass: '100', plateKana: 'あ', lastUsedAt: '2026-11-03', useCount: 2, registered: true },
      { plateNo: '2026', plateRegion: '品川', plateClass: '300', plateKana: 'さ', lastUsedAt: '2026-11-02', useCount: 1 },
    ] };

    it('🔴 本単の車は押した車に入れ替わり、档案は書かない（前の車号と詳細を残さない）', async () => {
      api.searchByPlateExact.mockResolvedValue({ data: [withCars] });
      store().updateTabFields(tabId, { pendingPlateRegion: '手入力', pendingPlateClass: '999', pendingPlateKana: 'ん' });
      worksheet(); await openCandidates();
      fireEvent.click(screen.getAllByTestId('candidate-car').find(car => car.textContent?.includes('品川'))!);
      await act(async () => {});
      expect(current()).toMatchObject({ customerId: A.id, plateNo: '2026', pendingPlateRegion: '品川', pendingPlateClass: '300', pendingPlateKana: 'さ' });
      expect(api.update).not.toHaveBeenCalled();
      expect(api.updatePlateDetails).not.toHaveBeenCalled();
    });

    it('🔴 車号だけの車を押すと詳細は空（前の車の詳細も档案の詳細も入れない）', async () => {
      api.searchByPlateExact.mockResolvedValue({ data: [{ ...withCars, plateHistory: [withCars.plateHistory[0],
        { plateNo: '7777', plateRegion: '', plateClass: '', plateKana: '', lastUsedAt: '2026-11-01', useCount: 1 }] }] });
      store().updateTabFields(tabId, { pendingPlateRegion: '手入力', pendingPlateClass: '999', pendingPlateKana: 'ん' });
      worksheet(); await openCandidates();
      fireEvent.click(screen.getAllByTestId('candidate-car').find(car => car.textContent?.includes('詳細なし'))!);
      await act(async () => {});
      expect(current()).toMatchObject({ customerId: A.id, plateNo: '7777', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
      expect(api.update).not.toHaveBeenCalled();
      expect(api.updatePlateDetails).not.toHaveBeenCalled();
    });
  });

  it.each([false, true])('late candidate master refresh preserves the current vehicle and explicit clears (different customer: %s)', async differentCustomer => {
    const registered = { ...A, corporate: false, plateRegion: '登録地域', plateClass: '300', plateKana: 'あ' };
    api.searchByPlateExact.mockResolvedValue({ data: [registered] });
    const saving = deferred(); api.update.mockReturnValue(saving.promise);
    store().updateTabFields(tabId, { customerId: A.id, customerName: A.name });
    worksheet(); await openCandidates();
    fireEvent.mouseDown(screen.getByTitle('顧客情報を編集（名前・車号・特徴・写真）'));
    fireEvent.change(screen.getByPlaceholderText('例： 赤い帽子、白いトラック'), { target: { value: '今回のメモ' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(api.update).toHaveBeenCalledWith(A.id, { features: '今回のメモ' });
    act(() => store().updateTabFields(tabId, { customerId: differentCustomer ? B.id : A.id,
      customerName: differentCustomer ? B.name : A.name, plateNo: '1234',
      pendingPlateRegion: '手入力地域', pendingPlateClass: '500', pendingPlateKana: '',
      visitPlateDetailEdits: { region: true, class: true, kana: true } }));
    await act(async () => { saving.resolve({ data: registered }); });
    expect(current()).toMatchObject({ customerId: differentCustomer ? B.id : A.id,
      customerName: differentCustomer ? B.name : A.name, plateNo: '1234',
      pendingPlateRegion: '手入力地域', pendingPlateClass: '500', pendingPlateKana: '' });
  });

  it('ends failed invoice loading and retries from the badge without dirtying the order', async () => {
    const failed = deferred(); const retry = deferred();
    // The real payment reminder also reads this customer. Fail the initial network
    // phase for both consumers instead of assigning responses by effect order.
    api.getById.mockReturnValue(failed.promise);
    store().updateTabFields(tabId, { ...corporate(1), customerId: 1, customerName: A.name, customerNameKana: 'かな', customerInvoiceRegistration: undefined, isDirty: false });
    worksheet();
    expect(screen.getByRole('button', { name: 'インボイス 確認中…' })).toBeTruthy();
    const initialReads = api.getById.mock.calls.length;
    await act(async () => failed.reject(new Error('offline')));
    expect(screen.queryByRole('button', { name: 'インボイス 確認中…' })).toBeNull();
    expect(current()).toMatchObject({ customerInvoiceRegistration: undefined, isDirty: false });
    expect(api.getById).toHaveBeenCalledTimes(initialReads);
    api.getById.mockReturnValue(retry.promise);
    fireEvent.click(screen.getByRole('button', { name: 'インボイス 未取得' }));
    expect(screen.getByRole('button', { name: 'インボイス 確認中…' })).toBeTruthy();
    expect(api.getById).toHaveBeenCalledTimes(initialReads + 1);
    expect(api.getById).toHaveBeenLastCalledWith(1);
    await act(async () => retry.resolve({ data: { ...A, invoiceRegistration: 'T1111111111111' } }));
    // 番号は札から降ろして説明（title）へ移した（大王裁定 2026-09-20）。
    // 札の文言は客に依らず同じなので、<b>どの客の番号を掴んだか</b>は title で見る。
    const invA = screen.getByRole('button', { name: 'インボイス 申告・未確認' });
    expect(invA.getAttribute('title')).toContain('T1111111111111');
    expect(current()).toMatchObject({ customerInvoiceRegistration: 'T1111111111111', isDirty: false });
  });

  it('does not let a failed A request finish the loading state of customer B', async () => {
    const old = deferred(); const next = deferred();
    api.getById.mockImplementation(id => id === 1 ? old.promise : next.promise);
    store().updateTabFields(tabId, { ...corporate(1), customerId: 1, customerName: A.name, customerNameKana: 'えー', customerInvoiceRegistration: undefined, isDirty: false });
    worksheet();
    act(() => store().updateTabFields(tabId, { ...corporate(2), customerId: 2, customerName: B.name, customerNameKana: 'びー', customerInvoiceRegistration: undefined, isDirty: false }));
    await act(async () => old.reject(new Error('old request failed')));
    expect(screen.getByRole('button', { name: 'インボイス 確認中…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'インボイス 未取得' })).toBeNull();
    await act(async () => next.resolve({ data: { ...B, invoiceRegistration: 'T2222222222222' } }));
    // 🔴 ここは「A の失敗が B を汚さない」を見る試験。札の文言は A でも B でも
    //    'インボイス 申告・未確認' で<b>同じ</b>なので、文言だけ見ると断言が空転する。
    //    番号は title に在るので、B が在ること<b>と</b> A が居ないことを対で見る。
    const invB = screen.getByRole('button', { name: 'インボイス 申告・未確認' });
    expect(invB.getAttribute('title')).toContain('T2222222222222');
    expect(invB.getAttribute('title')).not.toContain('T1111111111111');
    expect(current()).toMatchObject({ customerId: 2, customerInvoiceRegistration: 'T2222222222222', isDirty: false });
  });

  it('retains the historical customer B when same-plate candidate A is first and Enter has no selection', async () => {
    store().addTabFromSlipCopy({ customerId: 2, customerName: B.name, plateNo: B.plateNo,
      slipType: 'PURCHASE', paymentMethod: 'CASH', items: [] } as unknown as Slip);
    tabId = store().activeTabId;
    worksheet(); await openCandidates();
    expect(screen.getAllByText(A.name).length).toBeGreaterThan(0);
    fireEvent.keyDown(document.querySelector('input[data-tour="plate-no"]')!, { key: 'Enter' });
    expect(current()).toMatchObject({ customerId: 2, customerName: B.name });
    expect(api.update).not.toHaveBeenCalled();
  });

  it('does not apply delayed A kana or invoice to B and does not dirty B during metadata hydration', async () => {
    const old = deferred(); const next = deferred();
    api.getById.mockImplementation(id => id === 1 ? old.promise : next.promise);
    store().updateTabFields(tabId, { customerId: 1, customerName: A.name, customerNameKana: '', customerInvoiceRegistration: undefined, isDirty: false });
    worksheet();
    act(() => store().updateTabFields(tabId, { customerId: 2, customerName: B.name, customerNameKana: '', customerInvoiceRegistration: undefined, isDirty: false }));
    await act(async () => old.resolve({ data: { ...A, nameKana: 'えー', invoiceRegistration: 'T1111111111111' } }));
    expect(current()).toMatchObject({ customerId: 2, customerNameKana: '', customerInvoiceRegistration: undefined, isDirty: false });
    await act(async () => next.resolve({ data: { ...B, nameKana: 'びー', invoiceRegistration: 'T2222222222222' } }));
    expect(current()).toMatchObject({ customerNameKana: 'びー', customerInvoiceRegistration: 'T2222222222222', isDirty: false });
  });

  it('does not replace a newer invoice or kana edit for the same customer', async () => {
    const pending = deferred(); api.getById.mockReturnValue(pending.promise);
    store().updateTabFields(tabId, { customerId: 1, customerNameKana: '', customerInvoiceRegistration: undefined });
    worksheet();
    act(() => store().updateTabFields(tabId, { customerNameKana: '手直し', customerInvoiceRegistration: 'T2222222222222' }));
    await act(async () => pending.resolve({ data: { ...A, nameKana: '古い読み', invoiceRegistration: 'T1111111111111' } }));
    expect(current()).toMatchObject({ customerNameKana: '手直し', customerInvoiceRegistration: 'T2222222222222', isDirty: true });
  });

  it('preserves pending invoice input on default cancel, then adopts an explicitly confirmed customer without master writes', async () => {
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    worksheet(); await openCandidates(); await chooseFirst();
    const keep = screen.getByRole('button', { name: '現在の入力を保つ' });
    expect(document.activeElement).toBe(keep);
    expect(screen.getByRole('dialog').textContent).toContain('T1234567890123');
    expect(screen.getByRole('dialog').textContent).toContain(A.name);
    fireEvent.click(keep);
    expect(current()).toMatchObject({ customerId: undefined, customerName: '入力客', pendingInvoiceRegistration: 'T1234567890123' });
    await openCandidates(); await chooseFirst();
    fireEvent.click(screen.getByRole('button', { name: '選択した顧客を採用' }));
    await act(async () => {});
    expect(current()).toMatchObject({ customerId: 1, customerName: A.name, pendingInvoiceRegistration: '' });
    expect(api.update).not.toHaveBeenCalled();
  });

  it('avoids another confirmation for matching full identity and invoice', async () => {
    store().updateTabFields(tabId, { customerName: A.name, pendingInvoiceRegistration: 'T1234567890123' });
    api.getById.mockResolvedValue({ data: { ...A, invoiceRegistration: 'T1234567890123' } });
    worksheet(); await openCandidates(); await chooseFirst();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(current()).toMatchObject({ customerId: 1, customerInvoiceRegistration: 'T1234567890123', pendingInvoiceRegistration: '' });
    expect(api.update).not.toHaveBeenCalled();
  });

  it('lets the most recent explicit candidate selection own the pending confirmation', async () => {
    const first = deferred(); const second = deferred();
    api.getById.mockImplementation(id => id === 1 ? first.promise : second.promise);
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    worksheet(); await openCandidates();
    fireEvent.mouseDown(screen.getByText(A.name));
    fireEvent.mouseDown(screen.getByText(B.name));
    await act(async () => first.resolve({ data: A }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => second.resolve({ data: B }));
    expect(screen.getByRole('dialog').textContent).toContain(B.name);
    expect(current().customerId).toBeUndefined();
  });

  /* 大王 2026-09-27 00:2x 問答卡「点谁就选谁」: 09-26 の「お名前を伺って一致しました」は撤去。
     取り違えは G6（証件の人 ≠ 選んだ顧客なら保存を断る）が止める */
  it('車号の候補から選ぶと、確認を挟まずにその客が入る', async () => {
    worksheet(); await openCandidates(); await chooseFirst();
    expect(screen.queryByText('お名前を伺って一致しました')).toBeNull();
    expect(current()).toMatchObject({ customerId: A.id, customerName: A.name });
  });

  it('顧客名で検索して選んでも、確認を挟まずにその客が入る', async () => {
    api.search.mockResolvedValue({ data: { data: [A], totalCount: 1 } });
    worksheet();
    const name = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: '候補' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.mouseDown(screen.getByText(A.name));
    await act(async () => {});
    expect(screen.queryByText('お名前を伺って一致しました')).toBeNull();
    expect(current()).toMatchObject({ customerId: 1, customerName: A.name });
  });

  /** 🔴 Q-29: 名前で選んだ客で、車号の枠が空のとき（100791 田村 弘己: 档案の車号が空）。確認は出さない */
  async function pickByName(c: Customer, boxPlate = '') {
    store().updateTabFields(tabId, { plateNo: boxPlate });
    api.search.mockResolvedValue({ data: { data: [c], totalCount: 1 } });
    worksheet();
    const name = document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: c.name.slice(0, 2) } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.mouseDown(screen.getByText(c.name));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
  }
  it('🔴 名前で選ぶと、车号の枠が空なら档案の車号が入る', async () => {
    await pickByName({ ...customer(5, '田村あ'), plateNo: '247' });
    expect(current()).toMatchObject({ customerId: 5, plateNo: '247' });
    expect(api.recentPlates).not.toHaveBeenCalled();
  });
  it('🔴 档案の車号が空で、最近の伝票の車号が 1 つなら、それが自動で入る（確認なし）', async () => {
    api.recentPlates.mockResolvedValue({ data: ['247'] });
    await pickByName({ ...customer(6, '田村い'), plateNo: '' });
    expect(api.recentPlates).toHaveBeenCalledWith(6);
    expect(current()).toMatchObject({ customerId: 6, plateNo: '247' });
    expect(screen.queryByTestId('plate-no-choices')).toBeNull();
  });
  it('🔴 最近の伝票の車号が複数なら並べて選ばせる。選ぶと入り、選択肢は消える', async () => {
    api.recentPlates.mockResolvedValue({ data: ['247', '1111'] });
    await pickByName({ ...customer(7, '田村う'), plateNo: '' });
    expect(current().plateNo).toBe('');
    expect(screen.getByTestId('plate-no-choices')).toBeTruthy();
    fireEvent.click(screen.getByTestId('plate-no-choice-1111'));
    await act(async () => {});
    expect(current()).toMatchObject({ customerId: 7, plateNo: '1111' });
    expect(screen.queryByTestId('plate-no-choices')).toBeNull();
  });
  it('🔴 車号の枠が 0 なら、档案の車号も最近の伝票の車号も入れない（大王 2026-11-06「0 不换，空才补」・東光金属が黙って 600 に化けた）', async () => {
    api.recentPlates.mockResolvedValue({ data: ['600'] });
    await pickByName({ ...customer(9, '田村お'), plateNo: '0' }, '0');
    expect(current()).toMatchObject({ customerId: 9, plateNo: '0' });
    expect(api.recentPlates).not.toHaveBeenCalled();
    await pickByName({ ...customer(10, '田村か'), plateNo: '8801' }, '0');
    expect(current()).toMatchObject({ customerId: 10, plateNo: '0' });
  });
  it('車号の枠にすでに車号が入っていれば、補完しない（上書きしない）', async () => {
    api.recentPlates.mockResolvedValue({ data: ['247'] });
    await pickByName({ ...customer(8, '田村え'), plateNo: '' }, '9999');
    expect(current().plateNo).toBe('9999');
    expect(api.recentPlates).not.toHaveBeenCalled();
  });
  it('法人も同じく確認を挟まずに入る', async () => {
    const corp = { ...customer(3, '株式会社サンプル'), corporate: true };
    api.searchByPlateExact.mockResolvedValue({ data: [corp] });
    api.getById.mockResolvedValue({ data: corp });
    worksheet(); await openCandidates(); await chooseFirst();
    expect(screen.queryByText('お名前を確かめてください')).toBeNull();
    expect(current()).toMatchObject({ customerId: 3, customerName: '株式会社サンプル' });
  });

  it('🔴 空白の新しい伝票は出す・明確に個人（押した）で番号が無ければ隠す・法人なら出す・個人でも番号が在れば出す（大王 2026-10-26）', async () => {
    const view = worksheet(); await act(async () => {});
    expect(screen.getByRole('button', { name: /インボイス/ })).toBeTruthy();
    view.unmount();
    store().updateTabFields(tabId, { customerId: 1, customerName: A.name, customerInvoiceRegistration: '',
      customerKindChoice: { kind: 'INDIVIDUAL', customerId: 1, resetAt: current().counterResetAt } });
    const view2 = worksheet(); await act(async () => {});
    expect(screen.queryByRole('button', { name: /インボイス/ })).toBeNull();
    act(() => store().updateTabFields(tabId, corporate(1)));
    expect(screen.getByRole('button', { name: 'インボイス 未入力' })).toBeTruthy();
    view2.unmount();
    store().updateTabFields(tabId, { customerKindChoice: { kind: 'INDIVIDUAL', customerId: 1, resetAt: current().counterResetAt },
      customerInvoiceRegistration: 'T1234567890123' });
    worksheet(); await act(async () => {});
    expect(screen.getByRole('button', { name: /インボイス/ }).getAttribute('title')).toContain('T1234567890123');
  });

  it('does not send a picked invoice to B if the lookup was opened for A', async () => {
    store().updateTabFields(tabId, { ...corporate(1), customerId: 1, customerName: A.name, customerInvoiceRegistration: '' });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /インボイス/ }));
    act(() => store().updateTabFields(tabId, { ...corporate(2), customerId: 2, customerName: B.name, customerInvoiceRegistration: '' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick registration' }));
    expect(api.update).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ customerId: 2, customerInvoiceRegistration: '' });
  });

  it('🔴 登録番号を消す: 確認なしで customer を空文字で更新し、タブの番号・確認状態も空へ戻る（伝票は変更ありにしない）', async () => {
    api.update.mockResolvedValue({ data: { ...A, invoiceRegistration: '' } });
    store().updateTabFields(tabId, { customerId: 1, customerName: A.name, customerInvoiceRegistration: 'T1234567890123',
      customerInvoiceRegistrationStatus: 'VERIFIED_NOT_FOUND', isDirty: false });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /インボイス/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear registration' }));
    expect(api.update).toHaveBeenCalledWith(1, { invoiceRegistration: '' });
    await act(async () => {});
    expect(current()).toMatchObject({ customerId: 1, customerInvoiceRegistration: '', customerInvoiceRegistrationStatus: 'UNVERIFIED', isDirty: false });
  });
  it('保存前の新規客で番号を消す: 預かっている番号を空にするだけ（API は呼ばない）', async () => {
    store().updateTabFields(tabId, { customerId: undefined, pendingInvoiceRegistration: 'T1234567890123' });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /インボイス/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear registration' }));
    expect(api.update).not.toHaveBeenCalled();
    expect(current().pendingInvoiceRegistration).toBe('');
  });
  it('番号を消す応答が来る前に別の客を選んだら、その客のタブへは反映しない', async () => {
    const saving = deferred(); api.update.mockReturnValue(saving.promise);
    store().updateTabFields(tabId, { customerId: 1, customerName: A.name, customerInvoiceRegistration: 'T1234567890123' });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /インボイス/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear registration' }));
    act(() => store().updateTabFields(tabId, { customerId: 2, customerName: B.name, customerInvoiceRegistration: 'T9999999999999' }));
    await act(async () => saving.resolve({ data: A }));
    expect(current()).toMatchObject({ customerId: 2, customerInvoiceRegistration: 'T9999999999999' });
  });

  it('ignores an invoice-save response after selecting another customer', async () => {
    const saving = deferred(); api.update.mockReturnValue(saving.promise);
    store().updateTabFields(tabId, { ...corporate(1), customerId: 1, customerName: A.name, customerInvoiceRegistration: '' });
    worksheet(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /インボイス/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick registration' }));
    expect(api.update).toHaveBeenCalledWith(1, { invoiceRegistration: 'T1234567890123' });
    act(() => store().updateTabFields(tabId, { ...corporate(2), customerId: 2, customerName: B.name, customerInvoiceRegistration: '' }));
    await act(async () => saving.resolve({ data: A }));
    expect(current()).toMatchObject({ customerId: 2, customerName: B.name, customerInvoiceRegistration: '' });
  });

  it('ordinary save stops on unresolved customer without dropping the pending invoice', async () => {
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    api.create.mockRejectedValue(new Error('conflict')); api.searchByPlateExact.mockResolvedValue({ data: [] });
    worksheet(); fireEvent.keyDown(window, { key: 's', ctrlKey: true }); await act(async () => {});
    expect(api.create).toHaveBeenCalledOnce(); expect(slipCreate).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ customerId: undefined, pendingInvoiceRegistration: 'T1234567890123', isDirty: true, hasError: true, saving: false });
  });

  it('gives every mounted tab a unique plate input id so labels do not multiply its accessible name', () => {
    const firstId = tabId;
    store().addTab();
    const secondId = store().activeTabId;
    render(<>
      <SlipForm tabId={firstId} products={[]} operators={[]} isActive={false} />
      <SlipForm tabId={secondId} products={[]} operators={[]} isActive />
    </>);

    const plates = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-tour="plate-no"]'));
    expect(plates).toHaveLength(2);
    expect(new Set(plates.map(input => input.id)).size).toBe(2);
    const labels = Array.from(document.querySelectorAll<HTMLLabelElement>('label'));
    for (const input of plates) {
      expect(labels.some(label => label.htmlFor === input.id)).toBe(true);
    }
  });
});

/* ② 手選び ≠ 証件の人 → 証件の人へ自動で替える（大王 2026-09-27 00:4x・PR #357。A 審査の非阻断①: 字面の守衛だけでは
   `if (false && customer)` の変異で 0 例赤だった —— 挙動で固定する） */
describe('手選び ≠ 証明書の人 → 証明書の人へ自動で替える', () => {
  const g6 = { response: { status: 409, data: { code: 'COUNTER_IDENTITY_MISMATCH', verifiedCustomerId: B.id } } };

  it('保存を G6 が断ったら、証明書の人へ替えて青い一行を出す（赤帯は残さない）', async () => {
    store().updateTabFields(tabId, { customerId: A.id, customerName: A.name, customerNameKana: 'かな',
      customerInvoiceRegistration: '' });
    slipCreate.mockRejectedValue(g6);
    worksheet();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });

    expect(current().customerId).toBe(B.id);
    expect(screen.getByTestId('verified-switch-notice').textContent).toContain('証明書の方に替えました');
    expect(screen.getByTestId('verified-switch-notice').textContent).toContain(B.name);
    expect(current().hasError).toBeFalsy();
  });

  it('証明書の人の顧客が引けなければ替えずに赤帯で止まる（G6 の保険・出口あり）', async () => {
    store().updateTabFields(tabId, { customerId: A.id, customerName: A.name, customerNameKana: 'かな',
      customerInvoiceRegistration: '' });
    api.getById.mockImplementation(id => id === B.id ? Promise.reject(new Error('gone')) : Promise.resolve({ data: A }));
    slipCreate.mockRejectedValue(g6);
    worksheet();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });

    expect(current().customerId).toBe(A.id);
    expect(current().hasError).toBe(true);
    expect(screen.queryByTestId('verified-switch-notice')).toBeNull();
  });
});


describe('delete completion detaches only the originating tab current customer', () => {
  function bindA() {
    store().updateTabFields(tabId, {customerId:A.id,customerName:A.name,customerNameKana:'かなＡ',
      customerAddress:'合成住所Ａ',customerInvoiceRegistration:'T1234567890123',
      pendingPlateRegion:'湘南',pendingPlateClass:'502',pendingPlateKana:'か',paymentMethod:'CASH'});
  }
  async function openDeletion(id:number, entry='plate') {
    if (entry==='plate') await openCandidates();
    else {
      const name=document.querySelector<HTMLInputElement>('input[data-tour="customer-name"]')!;
      fireEvent.focus(name);fireEvent.click(name);
      await act(async()=>{await vi.advanceTimersByTimeAsync(300);});
    }
    const row=screen.getByRole('button',{name:`${id===A.id?A.name:B.name}を選択`});
    fireEvent.mouseDown(within(row).getByTitle('顧客を削除'));
    fireEvent.click(screen.getByRole('button',{name:'削除する'}));
    await act(async()=>{});
  }
  it.each([true,false])('successful delete rejects the pending unbound A lookup (matching invoice=%s)',async matching=>{
    const lookup=deferred();api.getById.mockReturnValue(lookup.promise);
    store().updateTabFields(tabId,{customerName:matching?A.name:'入力客',pendingInvoiceRegistration:'T1234567890123',pendingPlateRegion:'湘南',pendingPlateClass:'502',pendingPlateKana:'か'});
    const before={...current(),items:current().items.map(x=>({...x}))};worksheet();await openCandidates();await chooseFirst();
    expect(api.getById).toHaveBeenCalledWith(A.id);expect(current().customerId).toBeUndefined();
    await openDeletion(A.id);
    await act(async()=>lookup.resolve({data:{...A,invoiceRegistration:matching?'T1234567890123':''}}));
    expect(current().customerId).toBeUndefined();expect(current()).toMatchObject({customerName:before.customerName,pendingInvoiceRegistration:'T1234567890123',plateNo:before.plateNo,pendingPlateRegion:'湘南',pendingPlateClass:'502',pendingPlateKana:'か'});
    expect(current().items).toEqual(before.items);expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('deleted pending A cannot cancel a later pending B selection',async()=>{
    const first=deferred(),second=deferred();api.getById.mockImplementation(id=>id===A.id?first.promise:second.promise);
    store().updateTabFields(tabId,{pendingInvoiceRegistration:'T1234567890123'});worksheet();await openCandidates();await chooseFirst();await openDeletion(A.id);
    await openCandidates();fireEvent.mouseDown(screen.getByText(B.name));await act(async()=>{});
    await act(async()=>first.resolve({data:A}));expect(screen.queryByRole('dialog')).toBeNull();
    await act(async()=>second.resolve({data:B}));expect(screen.getByRole('dialog').textContent).toContain(B.name);
    fireEvent.click(screen.getByRole('button',{name:'選択した顧客を採用'}));await act(async()=>{});expect(current()).toMatchObject({customerId:B.id,customerName:B.name});
  });
  it('failed delete keeps the pending A selection valid',async()=>{
    const lookup=deferred();api.getById.mockReturnValue(lookup.promise);api.delete.mockRejectedValue(new Error('synthetic delete failed'));
    store().updateTabFields(tabId,{customerName:A.name,pendingInvoiceRegistration:'T1234567890123'});worksheet();await openCandidates();await chooseFirst();await openDeletion(A.id);
    await act(async()=>lookup.resolve({data:{...A,invoiceRegistration:'T1234567890123'}}));
    expect(current()).toMatchObject({customerId:A.id,customerName:A.name,pendingInvoiceRegistration:''});
  });
  it.each(['plate','name'])('%s dropdown success clears deleted customer identity and preserves current vehicle/items',async entry=>{
    bindA();const before={...current(),items:current().items.map(x=>({...x}))};
    worksheet();await openDeletion(A.id,entry);
    expect(api.delete).toHaveBeenCalledExactlyOnceWith(A.id);
    expect(current().customerId).toBeUndefined();
    expect(current().customerName).toBe('');expect(current().customerNameKana).toBe('');
    expect(current().customerAddress).toBeUndefined();expect(current().customerInvoiceRegistration).toBeUndefined();
    expect(current()).toMatchObject({plateNo:before.plateNo,pendingPlateRegion:'湘南',pendingPlateClass:'502',pendingPlateKana:'か',paymentMethod:'CASH'});
    expect(current().items).toEqual(before.items);
  });
  it('late completion does not detach a newly selected customer in the same tab',async()=>{
    let finish!:()=>void;api.delete.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
    bindA();worksheet();await openDeletion(A.id);
    act(()=>store().updateTabFields(tabId,{customerId:B.id,customerName:B.name,customerNameKana:'かなＢ',customerAddress:'合成住所Ｂ',customerInvoiceRegistration:''}));
    await act(async()=>{finish();});
    expect(current()).toMatchObject({customerId:B.id,customerName:B.name,customerNameKana:'かなＢ',customerAddress:'合成住所Ｂ'});
    expect(current().items[0].productName).toBe('タイヤ');
  });
  it('late completion after a tab switch detaches only the old matching tab',async()=>{
    let finish!:()=>void;api.delete.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
    bindA();const first=tabId;const view=worksheet();await openDeletion(A.id);
    let second='';act(()=>{store().addTab();second=store().activeTabId;store().updateTabFields(second,{customerId:B.id,customerName:B.name,customerNameKana:'かなＢ',plateNo:'9999'});});
    view.rerender(<SlipForm tabId={second} products={[]} operators={[]} isActive />);
    await act(async()=>{finish();});
    expect(store().getTab(first)?.customerId).toBeUndefined();
    expect(store().getTab(second)).toMatchObject({customerId:B.id,customerName:B.name,plateNo:'9999'});
    expect(store().getTab(first)?.items[0].productName).toBe('タイヤ');
  });
  it('deleting a different candidate does not detach the selected customer',async()=>{
    bindA();worksheet();await openDeletion(B.id);
    expect(current()).toMatchObject({customerId:A.id,customerName:A.name,plateNo:'1234'});
  });
  it('failed deletion retains the current binding and its entered vehicle/items',async()=>{
    api.delete.mockRejectedValue(new Error('delete failed'));bindA();worksheet();await openDeletion(A.id);
    expect(current()).toMatchObject({customerId:A.id,customerName:A.name,pendingPlateClass:'502',pendingPlateKana:'か'});
    expect(current().items[0].productName).toBe('タイヤ');
  });
});

/**
 * 🔴 BOARD #98 ⑤（大王 2026-09-26「同じ登録番号の Cools が 11 条」）: 新しい会社を作る前に、同じ登録番号の既存客を探し、
 * あれば候補を全部見せて操作員が選ぶ。探すだけ —— 自動で選び替えない・合併しない。今回の車号は保つ。
 */
describe('登録番号の重複確認 —— 新しい会社を作る前に既存の会社を選ばせる', () => {
  const existing: Customer = { ...customer(9, '架空工業 株式会社'), plateNo: '9999', invoiceRegistration: 'T1234567890123' };
  const created = { ...customer(50, '入力客'), invoiceRegistration: 'T1234567890123' };
  const save = async () => {
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  };
  beforeEach(() => {
    api.findByInvoiceRegistration.mockResolvedValue({ data: [existing] });
    api.create.mockResolvedValue({ data: created });
    api.getById.mockResolvedValue({ data: existing });
    slipCreate.mockResolvedValue({ data: { id: 77, slipNo: 77, version: 1, customerId: 50, slipType: 'PURCHASE',
      paymentMethod: 'CASH', items: [], totalAmount: 300, taxAmount: 27 } });
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    worksheet();
  });

  it('🔴 同じ登録番号の既存客がいれば、新規作成せずに候補を見せる（保存は止まる）', async () => {
    await save();
    expect(api.findByInvoiceRegistration).toHaveBeenCalledWith('T1234567890123');
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId('registration-duplicate-list').textContent).toContain('架空工業 株式会社');
  });

  it('「それでも新しい会社として登録…」は二次確認の後で、探し直さずに作成まで進む（一度では作らない）', async () => {
    await save();
    fireEvent.click(screen.getByTestId('registration-duplicate-create-new'));
    await act(async () => {});
    expect(api.create).not.toHaveBeenCalled();                         // 確認カードで止まる
    fireEvent.click(screen.getByTestId('registration-duplicate-confirm-create'));
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.findByInvoiceRegistration).toHaveBeenCalledTimes(1);
  });

  it('🔴 「この会社を使う」: 作成せず、その会社を選ぶ。今回の車号（1234）は残し、会社の登録車号（9999）で上書きしない', async () => {
    await save();
    fireEvent.click(within(screen.getAllByTestId('registration-duplicate-candidate')[0]).getByTestId('registration-duplicate-use'));
    await act(async () => {});
    // 登録番号が同じでも名前・車号が違えば、既存の確認（採用してよいか）が挟まる
    fireEvent.click(screen.getByRole('button', { name: '選択した顧客を採用' }));
    await act(async () => {});
    expect(api.create).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ customerId: 9, customerName: '架空工業 株式会社', plateNo: '1234' });
  });

  it('「戻る」なら何も作らず、入力もそのまま', async () => {
    await save();
    fireEvent.click(screen.getByTestId('registration-duplicate-back'));
    await act(async () => {});
    expect(api.create).not.toHaveBeenCalled();
    expect(screen.queryByTestId('registration-duplicate')).toBeNull();
    expect(current()).toMatchObject({ customerId: undefined, customerName: '入力客', plateNo: '1234' });
  });

  it('登録番号が無い新規作成は探さず、今までどおり作る（保存を遅らせない）', async () => {
    cleanup();
    store().updateTabFields(tabId, { pendingInvoiceRegistration: '' });
    worksheet();
    await save();
    expect(api.findByInvoiceRegistration).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('🔴 探せなかった（通信失敗）ときも保存を止めない（重複確認のために保存できなくしない）', async () => {
    api.findByInvoiceRegistration.mockRejectedValue(new Error('network'));
    await save();
    expect(api.create).toHaveBeenCalledTimes(1);
  });
});

/**
 * 🔴 裁定 227〔仮番〕（D 草稿 MQAsajdHNMLUEojvup61BF）: 新しい客を作る前に同名の売り先・法人を見せる。
 * 出口は 3 つで全部 1 押し。探せないときは止めない。
 */
describe('同名の確認 —— 保存で新しい客を作る前', () => {
  const existing: Customer = { ...customer(9, '(株)入力客'), plateNo: '9999', isSalesPartner: true };
  const created = customer(50, '入力客');
  const settle = async () => {
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  };
  const save = async () => { fireEvent.keyDown(window, { key: 's', ctrlKey: true }); await settle(); };
  beforeEach(() => {
    api.findSameName.mockResolvedValue({ data: [existing] });
    api.create.mockResolvedValue({ data: created });
    api.getById.mockResolvedValue({ data: existing });
    slipCreate.mockResolvedValue({ data: { id: 77, slipNo: 77, version: 1, customerId: 50, slipType: 'PURCHASE',
      paymentMethod: 'CASH', items: [], totalAmount: 300, taxAmount: 27 } });
    worksheet();
  });

  it('🔴 同名がいれば作らず・保存せず窓を出す', async () => {
    await save();
    expect(api.findSameName).toHaveBeenCalledWith('入力客');
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId('same-name-list').textContent).toContain('(株)入力客');
  });

  it('同名がいなければ窓なしでそのまま保存', async () => {
    api.findSameName.mockResolvedValue({ data: [] });
    await save();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(slipCreate).toHaveBeenCalledTimes(1);
  });

  it('🔴 「新しいお客様」は 1 押しで作って保存まで走る', async () => {
    await save();
    fireEvent.click(screen.getByTestId('same-name-create-new'));
    await settle();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(api.findSameName).toHaveBeenCalledTimes(1);
  });

  it('🔴 行を押すと作らずその客で保存する。今回の車号は残し、客の登録車号は書き換えない', async () => {
    const company = { ...existing, isSalesPartner: false };
    api.findSameName.mockResolvedValue({ data: [company] });
    api.getById.mockResolvedValue({ data: company });
    await save();
    fireEvent.click(screen.getByTestId('same-name-candidate'));
    await settle();
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).toHaveBeenCalledTimes(1);
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ customerId: 9, plateNo: '1234' });
    expect(api.update).not.toHaveBeenCalled();
    expect(api.updatePlateDetails).not.toHaveBeenCalled();
  });

  it('🔴 仕入の伝票で売り先を選ぶと、既存の「仕入のまま保存しますか」を通す（黙って仕入で保存しない）', async () => {
    await save();
    fireEvent.click(screen.getByTestId('same-name-candidate'));
    await settle();
    expect(current().customerId).toBe(9);
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').textContent).toContain('「仕入」のまま保存しますか');
  });

  it('🔴 戻る・Esc は作らず保存せず入力もそのまま。次の保存でまた聞く', async () => {
    await save();
    fireEvent.click(screen.getByTestId('same-name-back'));
    await settle();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(current()).toMatchObject({ customerName: '入力客', plateNo: '1234' });
    expect(current().customerId).toBeFalsy();

    await save();
    expect(screen.getByTestId('same-name')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await settle();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('🔴 探せないときは止めない（知らせて新規で保存）', async () => {
    api.findSameName.mockRejectedValue(new Error('timeout'));
    await save();
    expect(screen.queryByTestId('same-name')).toBeNull();
    expect(toastMock.warning).toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(slipCreate).toHaveBeenCalledTimes(1);
  });

  // A 意見①（#1467 N4）: 同名を探している間に別の標签へ移ると窓は見えない。黙って止まらず標签に「要確認」と右上の一言。自動では選ばない
  it('🔴 同名を探す間に裏の標签になったら、窓は開いたまま標签に「要確認」と言う（作らず保存せず・印刷失敗とは言わない）', async () => {
    usePrintCueStore.setState({ background: {} });
    let answer!: (value: { data: Customer[] }) => void;
    api.findSameName.mockReturnValue(new Promise<{ data: Customer[] }>(resolve => { answer = resolve; }));
    fireEvent.keyDown(window, { key: 's', ctrlKey: true }); await act(async () => {});
    expect(api.findSameName).toHaveBeenCalledWith('入力客');
    act(() => { store().addTab(); }); expect(store().activeTabId).not.toBe(tabId);
    await act(async () => { answer({ data: [existing] }); }); await settle();
    expect(usePrintCueStore.getState().background[tabId]).toBe('attention');
    expect(toastMock.warning).toHaveBeenCalledWith(expect.stringContaining('確認の窓が開いています'), expect.anything());
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled(); expect(slipCreate).not.toHaveBeenCalled();
  });

  it('表の標签で同名の窓が開くときは「要確認」を付けない（窓が見えている）', async () => {
    usePrintCueStore.setState({ background: {} });
    await save();
    expect(screen.getByTestId('same-name')).toBeTruthy();
    expect(usePrintCueStore.getState().background[tabId]).toBeUndefined();
    expect(toastMock.warning).not.toHaveBeenCalled();
  });

  it('窓が開いている間の再度の保存で窓を重ねず、探し直さない', async () => {
    await save();
    await save();
    expect(api.findSameName).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('same-name')).toHaveLength(1);
  });

  it('1 回の保存で聞くのは 1 つ: 登録番号の窓が先で、そこで新規と答えたら同名は聞かない', async () => {
    api.findByInvoiceRegistration.mockResolvedValue({ data: [existing] });
    store().updateTabFields(tabId, { pendingInvoiceRegistration: 'T1234567890123' });
    await settle();
    await save();
    expect(screen.getByTestId('registration-duplicate')).toBeTruthy();
    expect(api.findSameName).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('registration-duplicate-create-new'));
    await act(async () => {});
    fireEvent.click(screen.getByTestId('registration-duplicate-confirm-create'));
    await settle();
    expect(api.findSameName).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  describe('「新しいお客様」と答えた名前を覚えている間', () => {
    const answerNew = async () => {
      await save();
      fireEvent.click(screen.getByTestId('same-name-create-new'));
      await settle();
    };

    it('🔴 客を作れず保存が止まったら、押し直しで聞き直さない', async () => {
      api.create.mockRejectedValue({ response: { status: 400 } });
      await answerNew();
      expect(api.create).toHaveBeenCalledTimes(1);
      expect(current().customerId).toBeFalsy();
      await save();
      expect(api.findSameName).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('same-name')).toBeNull();
      expect(api.create).toHaveBeenCalledTimes(2);
    });

    it('名前を変えたら聞き直す', async () => {
      api.create.mockRejectedValue({ response: { status: 400 } });
      await answerNew();
      store().updateTabFields(tabId, { customerName: '別の客' });
      await settle();
      await save();
      expect(api.findSameName).toHaveBeenLastCalledWith('別の客');
      expect(screen.getByTestId('same-name')).toBeTruthy();
    });

    it('🔴 新しい伝票にしたら同じ名前でも聞き直す', async () => {
      await answerNew();
      expect(current().customerId).toBe(50);
      act(() => store().resetTabToNew(tabId));
      await settle();
      store().updateTabFields(tabId, { customerName: '入力客', plateNo: '1234', operatorName: '担当' });
      store().updateTabItem(tabId, 0, { productName: 'タイヤ', grossWeight: '3', unitPrice: '100' });
      await settle();
      await save();
      expect(api.findSameName).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('same-name')).toBeTruthy();
    });

    it('🔴 作った客を外して同じ名前を打ち直したら聞き直す（答えは 1 人作った時点で使い終わり）', async () => {
      await answerNew();
      expect(current().customerId).toBe(50);
      store().updateTabFields(tabId, { customerId: undefined, savedSlipId: undefined, savedSlipNo: undefined,
        savedSlipVersion: undefined, slipStatus: undefined, isDirty: true });
      await settle();
      await save();
      expect(api.findSameName).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('same-name')).toBeTruthy();
      expect(api.create).toHaveBeenCalledTimes(1);
    });
  });

  it('客を選んである伝票は探さない', async () => {
    store().updateTabFields(tabId, { customerId: 1 });
    await settle();
    await save();
    expect(api.findSameName).not.toHaveBeenCalled();
  });
});
