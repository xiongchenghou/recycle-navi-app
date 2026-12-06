// @vitest-environment jsdom
//
// 売鉄記録の入金「2 本目を立てない」の補強（上線後の小 PR・A #1549 意見 ③／#1550 意見 ②／#1551 意見 ①）。
// Ⓐ 頁を読み直しても請求の鍵が残り、載せ直した表がその買主を塞いで後端に確かめる（鍵が頁の記憶だけだと F5 で消える）
// Ⓑ 抽屉の入金は、残を読み直し終わるまで欄を開けない（onDone を待つ）
// Ⓒ 買主の入金窓は、返事の無かった入金を確かめている間は送れない
// 名前・車番は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/slips', () => ({ slipApi: { confirmSaleRecord: vi.fn(), auditLogs: vi.fn() } }));
vi.mock('../../api/products', () => ({ productApi: products }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: () => Promise.resolve(null), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import { toast } from 'sonner';
import SalesInspectionSheet, { resetProductsCacheForTest } from './SalesInspectionSheet';

const STORAGE_KEY = 'sale-ledger-pay-keys-v1';
const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const recv = (o: Record<string, unknown> = {}) => ({ shipmentId: 501, shipmentNo: 'SH-1', total: 122766, paid: 0, dueDate: '2026-12-10',
  status: 'awaiting_payment', invoiced: false, payments: [], ...o });
const START = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: 20, paymentDay: 10 }] };
/** 確定して入金待ちの 1 組（買主 7・残 ¥122,766） */
const rows = (): InspectionSlip[] => [{
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-04T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: '2026-11-05T09:00:00', checkedBy: '架空担当', baselineJson: null, items: [item()], receivable: recv(),
} as InspectionSlip];

function mount() {
  api.sheet.mockResolvedValue({ data: { slips: rows(), statements: [], ...START } });
  const onChanged = vi.fn();
  render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={onChanged} />);
  return { onChanged };
}
const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const storedKeys = () => JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, string>;
const buyerRecord = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
/** 少なく入った時だけ「残りは未収で残す」を選ぶ（裁定 261③ より前の一部入金と同じ扱い・この試験の主題ではない） */
const keepRestUnpaid = (root: HTMLElement) => { const b = within(root).queryByTestId('ledger-pay-short-keep'); if (b) fireEvent.click(b); };
const openDrawer = async () => {
  fireEvent.click(await screen.findByRole('button', { name: '2026-11-04 架空メタル商会 を開く' }));
  return screen.getByTestId('sales-ledger-drawer');
};

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.receivables.mockResolvedValue({ data: { receivables: { '1': recv() }, locks: {}, buyers: START.buyers } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  // 抽屉は開くと経緯と原本を読む。モックに無いと timer の中で TypeError になり、試験は通るのに vitest が「Errors 1」で落ちる
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  resetProductsCacheForTest();
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断' }] });
});
afterEach(() => { cleanup(); });

describe('売鉄記録の入金 — 2 本目を立てない（補強）', () => {
  it('Ⓐ 頁を読み直した後に鍵が残っていれば、打たせる前にその買主を塞いで後端に確かめる。立っていたら知らせて鍵を捨てる', async () => {
    // F5 の直前に送った入金の鍵が、同じタブの sessionStorage に残っている
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ 7: 'key-before-reload-01' }));
    const settle = deferred<{ data: { recorded: boolean; paymentId?: number } }>();
    api.settlePaymentRequest.mockReturnValue(settle.promise);
    const { onChanged } = mount();
    await screen.findByTestId('sales-ledger-list');
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledWith('key-before-reload-01'));
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    // 確かめている間は押せない（古い残のまま 2 本目を打たせない）
    expect(buyerRecord().dataset.sync).toBe('syncing');
    expect(buyerRecord().disabled).toBe(true);
    expect(api.recordPayment).not.toHaveBeenCalled();
    await act(async () => { settle.resolve({ data: { recorded: true, paymentId: 9 } }); });
    await waitFor(() => expect(buyerRecord().dataset.sync).toBeUndefined());
    expect(toast.success).toHaveBeenCalledWith('返事の届かなかった入金は記録されていました（残を読み直します）', expect.anything());
    expect(onChanged).toHaveBeenCalled();
    expect(api.receivables).toHaveBeenCalledWith([1]);
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('Ⓐ 送った時点で鍵は sessionStorage に在る（返事を待っている最中に F5 を押しても残る）。載せ直した表は同じ鍵で確かめる', async () => {
    api.recordPayment.mockReturnValue(new Promise(() => {}));  // 返事が来ない
    mount();
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    fireEvent.click(buyerRecord());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    const sent = api.recordPayment.mock.calls[0][0].requestKey as string;
    expect(storedKeys()).toEqual({ 7: sent });
    expect(api.settlePaymentRequest).not.toHaveBeenCalled();
    // F5: 表は作り直し。鍵は sessionStorage から読む
    cleanup();
    mount();
    await screen.findByTestId('sales-ledger-list');
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledWith(sent));
    // 立っていなかった（後端が席を閉じた）→ 鍵を捨てて、次の入金は新しい鍵
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    await waitFor(() => expect(buyerRecord().dataset.sync).toBeUndefined());
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('Ⓐ 通った入金の鍵は残さない（読み直しのたびに確かめに行かない）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount();
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    fireEvent.click(buyerRecord());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(buyerRecord().dataset.sync).toBeUndefined());
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(api.settlePaymentRequest).not.toHaveBeenCalled();
  });

  it('Ⓑ 抽屉で入金が通った後、残を読み直し終わるまで入金の欄は開けない（onDone を待つ・A #1549 意見 ③）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount();
    const drawer = await openDrawer();
    const amount = () => within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement;
    const reread = deferred<{ data: unknown }>();
    api.receivables.mockReturnValue(reread.promise);
    fireEvent.change(amount(), { target: { value: '1,000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.receivables).toHaveBeenCalledWith([1]));
    await act(async () => {});
    // 残が古いままの間: 額の欄は閉じたまま（待たずに開けると、古い残を見て次の額を打てる）
    expect(amount().disabled).toBe(true);
    await act(async () => { reread.resolve({ data: { receivables: { '1': recv({ paid: 1000, status: 'partial_paid' }) }, locks: { '1': 'RECEIVED' }, buyers: START.buyers } }); });
    await waitFor(() => expect(within(drawer).getByTestId('ledger-pay-section').textContent).toContain('¥121,766'));
    expect(amount().disabled).toBe(false);
    expect(amount().value).toBe('121766');
  });

  it('Ⓒ 買主の入金窓: 返事の無かった入金を確かめている間は釦が押せず、押しても送らない。確かめ終われば新しい鍵で送れる（A #1550 意見 ②）', async () => {
    api.recordPayment.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    const settle = deferred<{ data: { recorded: boolean } }>();
    api.settlePaymentRequest.mockReturnValueOnce(settle.promise);
    mount();
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    fireEvent.click(buyerRecord());
    const submit = () => screen.getByTestId('ledger-buyer-pay-submit') as HTMLButtonElement;
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(1));
    await act(async () => {});
    // 窓は開いたまま・額も残っている。確かめている間は送れない
    expect(submit().disabled).toBe(true);
    fireEvent.click(submit());
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
    await act(async () => { settle.resolve({ data: { recorded: false } }); });
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(2));
    expect(api.recordPayment.mock.calls[1][0].requestKey).not.toBe(api.recordPayment.mock.calls[0][0].requestKey);
  });
});
