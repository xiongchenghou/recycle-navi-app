// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { forgetClosedCounterTab } from '../utils/counterTabClose';
import { defaultPayLaterDueDate } from '../utils/payLater';
import { jstToday } from '../utils/transitionalDeduction';
vi.setConfig({ testTimeout: 20000 });

/*
 * 🔴 裁定 92「どんな校验でも印刷を止めない」: 赤い釦を押しても同じ検査で止まる／釦が出ない経路が 3 つ残っていた
 * （審計 rulings-audit-20261105 の 92）。後日払いの予定日が範囲外・新客の登録番号の形違い・車牌詳細の入力途中。
 */
const slipCreate = vi.hoisted(() => vi.fn());
const customerCreate = vi.hoisted(() => vi.fn());
const printPdf = vi.hoisted(() => vi.fn());
vi.mock('../utils/printPdf', () => ({ printSlipGroup: printPdf }));
vi.mock('../api/counter', async (orig) => {
  const real = await orig<typeof import('../api/counter')>();
  return { ...real,
    getCounterTransactionProfile: vi.fn().mockRejectedValue({ response: { status: 404 } }),
    listCounterSessionsByTab: vi.fn(async () => []),
    getCounterSession: vi.fn().mockResolvedValue(null),
    releaseCounterSessionFromTab: vi.fn().mockResolvedValue(undefined),
    attachCounterSlip: vi.fn().mockResolvedValue({ attempted: false }),
    getCounterDeviceState: vi.fn().mockResolvedValue({ readiness: 'READY' }),
  };
});
vi.mock('../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('../api/customers', () => ({ customerApi: { create: customerCreate,
  fillDeclaredFields: vi.fn().mockResolvedValue({ data: { filled: [], kept: [], customer: {} } }),
  createContact: vi.fn(), updateContact: vi.fn(), listContacts: vi.fn().mockResolvedValue({ data: [] }),
  getById: vi.fn().mockResolvedValue({ data: { id: 31, name: '合成 太郎', customerKind: 'INDIVIDUAL', plateNo: '1234' } }),
  searchByPlateExact: vi.fn().mockResolvedValue({ data: [] }), search: vi.fn().mockResolvedValue({ data: [] }),
  findByInvoiceRegistration: vi.fn().mockResolvedValue({ data: [] }), listSalesPartners: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slips', () => ({ slipApi: { create: slipCreate, idIntake: vi.fn().mockResolvedValue({ status: 204, data: '' }),
  photoThumbs: vi.fn().mockResolvedValue({ data: [] }), salePriceReferences: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/slipDrafts', async (orig) => {
  const real = await orig<typeof import('../api/slipDrafts')>();
  return { ...real, slipDraftApi: { ...real.slipDraftApi,
    create: vi.fn().mockResolvedValue({ data: { id: 501, version: 1 } }),
    update: vi.fn().mockResolvedValue({ data: { id: 501, version: 2 } }) } };
});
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
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));
import SlipForm from './SlipForm';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';

// この試験は元の配置（底部条）の振る舞いを見る。既定は新しい配置（大王 2026-11-29）なので明示する
beforeEach(() => { useOrderLayoutStore.setState({ layout: 'classic' }); });

const store = () => useSlipTabStore.getState();
let tabId: string;

beforeEach(() => {
  store().tabs.forEach(tab => forgetClosedCounterTab(tab.id));
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: vi.fn((key: string) => storage.get(key) ?? null), setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }), removeItem: vi.fn((key: string) => { storage.delete(key); }), clear: vi.fn() });
  useCounterDeviceStore.setState({ dispatch: null, state: null });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 1 });
  store().addTab();
  tabId = store().activeTabId;
  store().updateTabFields(tabId, { plateNo: '1234', customerName: '合成 太郎', customerId: 31, isDirty: true });
  store().updateTabItem(tabId, 0, { productName: '鉄くず', grossWeight: '1000', emptyWeight: '100', unitPrice: '40' });
  slipCreate.mockReset().mockResolvedValue({ data: { id: 77, version: 1, status: 'SAVED', slipNo: 900001, items: [] } });
  printPdf.mockReset().mockResolvedValue([77]);
  customerCreate.mockReset().mockResolvedValue({ data: { id: 40, name: '合成 太郎' } });
  vi.mocked(toast.warning).mockClear();
  vi.mocked(toast.error).mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const save = () => fireEvent.keyDown(window, { key: 's', ctrlKey: true });

async function forcePrintFrom(testid: string) {
  fireEvent.click(await screen.findByTestId(testid, {}, { timeout: 8000 }));
  const confirm = await screen.findByTestId('force-print-confirm');
  const buttons = within(confirm).getAllByRole('button');
  fireEvent.click(buttons[buttons.length - 1]);
}

describe('裁定 92: 強制印刷の出口が効かなかった 3 つの経路', () => {
  it('後日払いの予定日が範囲外: 普段は止める。赤い釦なら既定（翌日）にして伝票にする', async () => {
    store().updateTabFields(tabId, { paymentMethod: 'PAY_LATER', payLaterDueDate: '2099-01-01' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    save();
    await screen.findByTestId('force-print-banner', {}, { timeout: 8000 });
    expect(slipCreate).not.toHaveBeenCalled();
    await forcePrintFrom('force-print-banner');
    await waitFor(() => expect(slipCreate).toHaveBeenCalled(), { timeout: 8000 });
    // 🔴 翌日を明示して送る: 送らないと編集中の伝票では後端が既存の買掛の日を残す（keepDue）
    const nextDay = defaultPayLaterDueDate(jstToday());
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ forcePrint: true, paymentMethod: 'PAY_LATER', payLaterDueDate: nextDay });
    expect(store().getTab(tabId)?.payLaterDueDate).toBe(nextDay);
    expect(toast.warning).toHaveBeenCalledWith('お支払予定日が範囲外のため、翌日にして印刷します', expect.anything());
    await waitFor(() => expect(printPdf).toHaveBeenCalled(), { timeout: 8000 });
  });

  it('後日払いの予定日が範囲内なら強制でもその日を送る', async () => {
    const due = new Date(Date.now() + 2 * 86400000 + 9 * 3600000).toISOString().slice(0, 10);
    store().updateTabFields(tabId, { paymentMethod: 'PAY_LATER', payLaterDueDate: due, hasError: true });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await forcePrintFrom('force-print-banner');
    await waitFor(() => expect(slipCreate).toHaveBeenCalled(), { timeout: 8000 });
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ forcePrint: true, payLaterDueDate: due });
  });

  it('新客の登録番号の形違い: 普段は止めて赤い釦を出す。押すと番号なしで客を作り伝票にする', async () => {
    store().updateTabFields(tabId, { customerId: undefined, pendingInvoiceRegistration: 'T123' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('「T」+13桁の数字で入力してください'), { timeout: 8000 });
    expect(slipCreate).not.toHaveBeenCalled();
    await forcePrintFrom('force-print-bar');
    await waitFor(() => expect(slipCreate).toHaveBeenCalled(), { timeout: 8000 });
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ forcePrint: true });
    expect(customerCreate.mock.calls[0][0]).not.toHaveProperty('invoiceRegistration');
    expect(toast.warning).toHaveBeenCalledWith('登録番号の形が違うため、番号を付けずに顧客を登録します', expect.anything());
    await waitFor(() => expect(printPdf).toHaveBeenCalled(), { timeout: 8000 });
  });

  it('車牌詳細の入力途中: 普段は止めて赤い釦を出す。押すと止めずに伝票にする', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    act(() => { store().setPlateEditorValidity(tabId, 'plate-detail', false); });
    save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('車牌詳細の入力内容を確認してください'), { timeout: 8000 });
    expect(slipCreate).not.toHaveBeenCalled();
    await forcePrintFrom('force-print-bar');
    await waitFor(() => expect(slipCreate).toHaveBeenCalled(), { timeout: 8000 });
    expect(slipCreate.mock.calls[0][0]).toMatchObject({ forcePrint: true });
    expect(toast.warning).toHaveBeenCalledWith('車牌詳細の入力中の内容は反映せずに印刷します', expect.anything());
    await waitFor(() => expect(printPdf).toHaveBeenCalled(), { timeout: 8000 }); // 保存の後の handlePrint でも止めない
  });

  it('🔴 上限超え: 押しても刷れないので赤い釦を出さない。赤帯が直す場所を言う。直すと同じ枠で戻る（裁定 92 の続き）', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    act(() => { store().setPlateEditorValidity(tabId, 'plate-detail', false); });
    save();
    await screen.findByTestId('force-print-bar', {}, { timeout: 8000 });
    act(() => { store().setPlateEditorValidity(tabId, 'plate-detail', true); store().updateTabItem(tabId, 0, { grossWeight: '99500', unitPrice: '30' }); });
    // 出ていた釦は消えるが、同じ幅の枠が残る（左の釦を動かさない・裁定 111）
    await waitFor(() => expect(screen.queryByTestId('force-print-bar-slot')).not.toBeNull());
    expect(within(screen.getByTestId('force-print-bar-slot')).queryByRole('button')).toBeNull();
    save();
    await screen.findByText(/明細の総重量・皮重の桁を直してください/, {}, { timeout: 8000 });
    expect(screen.queryByTestId('force-print-banner')).toBeNull();
    expect(screen.queryByTestId('force-print-bar')).toBeNull();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('force-print-bar-slot')).not.toBeNull();
  });

  it('品名の無い調整行: 赤い釦を出さず、何行目のどの欄かを赤帯が言う', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    act(() => { store().updateTabItem(tabId, 1, { amount: '-3000' }); });
    save();
    await screen.findByText(/2行目の品名欄に、何の金額かを入れてください/, {}, { timeout: 8000 });
    expect(screen.queryByTestId('force-print-banner')).toBeNull();
    expect(screen.queryByTestId('force-print-bar')).toBeNull();
    expect(slipCreate).not.toHaveBeenCalled();
    // 下書きへ退避した後も赤帯を残す（上限超えと同じ）
    await waitFor(() => expect(toast.warning).toHaveBeenCalled(), { timeout: 8000 });
    expect(screen.getByText(/2行目の品名欄に、何の金額かを入れてください/)).toBeTruthy();
  });

  it('上限超えで初めて止まったときは枠も作らない（右下は 1px も動かない）', async () => {
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    act(() => { store().updateTabItem(tabId, 0, { grossWeight: '99500', unitPrice: '30' }); });
    save();
    await screen.findByText(/明細の総重量・皮重の桁を直してください/, {}, { timeout: 8000 });
    expect(screen.queryByTestId('force-print-bar-slot')).toBeNull();
    expect(screen.queryByTestId('force-print-bar')).toBeNull();
    expect(screen.queryByTestId('force-print-needs-input')).toBeNull();
    // 🔴 下書きへ退避した後も赤帯を残す（退避の成功が error を消し、直す場所の説明が一瞬で消えていた・1920 実測）
    await waitFor(() => expect(toast.warning).toHaveBeenCalled(), { timeout: 8000 });
    expect(screen.getByText(/明細の総重量・皮重の桁を直してください/)).toBeTruthy();
  });
});

/**
 * 🔴 例外（総司令 2026-11-06）: 外場戻し中で取り消しが届かないときは、行き止まりでも赤い釦を残す。
 * 実行欄が隠れているので、消すと右下に印刷の出口が無くなる。押しても刷れず、赤帯が直す場所を言う。
 * 3 類のうち拆単だけは外場の伝票で作れないので、この形にならない（最後の試験）。
 */
describe('外場戻し中で取り消しが届かない赤い釦（行き止まりの例外）', () => {
  const stuckFieldTab = (name: string) => {
    tabId = store().openFieldWorkTab({ workId: `force-${name}`, shiftId: 's1', plate: { number: '8', region: null, class: null, kana: null } }).tabId;
    store().setActiveTab(tabId);
    store().updateTabFields(tabId, { customerName: '合成 太郎', customerId: 31, plateNo: '8', isDirty: true });
    store().updateTabItem(tabId, 0, { productName: '鉄くず', grossWeight: '1000', emptyWeight: '100', unitPrice: '40' });
    store().patchFieldWork(tabId, { returnedAt: Date.now(), cancelReturnFailed: { at: Date.now(), ended: false } });
  };
  const cases: [string, () => void, RegExp][] = [
    ['上限超え', () => store().updateTabItem(tabId, 0, { grossWeight: '99500', unitPrice: '30' }), /明細の総重量・皮重の桁を直してください/],
    ['品名の無い調整行', () => store().updateTabItem(tabId, 1, { amount: '-3000' }), /2行目の品名欄に、何の金額かを入れてください/],
  ];

  it.each(cases)('%s: 釦は残り、押しても刷らず、赤帯が直す場所を言う', async (name, breakIt, banner) => {
    stuckFieldTab(name);
    breakIt();
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    const bar = () => container.querySelector<HTMLButtonElement>('[data-field-force-print="bar"]')!;
    expect(bar()).toBeTruthy();
    expect(bar().disabled).toBe(false);
    fireEvent.click(bar());
    fireEvent.click(await waitFor(() => document.querySelector<HTMLButtonElement>('[data-field-force-print-go]')!));
    await screen.findByText(banner, {}, { timeout: 8000 });
    await waitFor(() => expect(toast.warning).toHaveBeenCalled(), { timeout: 8000 });
    expect(screen.getByText(banner)).toBeTruthy();
    expect(slipCreate).not.toHaveBeenCalled();
    expect(printPdf).not.toHaveBeenCalled();
    expect(bar()).toBeTruthy();
  });

  it('拆単は外場の伝票で作れない（行き止まりの 3 類目はここへ来ない）', () => {
    stuckFieldTab('split');
    const moves = store().getTab(tabId)!.items.map((_, i) => (i === 0 ? [600, 600] : [0, 0]));
    expect(store().applyTabSplit(tabId, { parties: ['SAME', 'SAME', 'SAME'], moves } as never)).toBe(0);
    expect(store().getTab(tabId)!.split).toBeUndefined();
  });
});
