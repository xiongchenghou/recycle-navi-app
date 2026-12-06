// @vitest-environment jsdom
//
// 売鉄記録「配分を直す」（線主 11-16・大王 11-16 問答卡）の画面。
// Ⓐ 同じ買主の挂け違い: 組は選ばない状態で開き、前 → 後を見せ、2 度押して初めて送る
// Ⓑ 買主違い: 取り消して、額・日・方法を正しい買主の入金欄へ持っていく（組は選ばせる）
// Ⓒ 今の充て先を読めなかった時は「0 件」と言わず、読み直させる
// 名前・車番は全部架空。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip, ReallocInfo } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn(), reallocation: vi.fn(), reallocate: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/slips', () => ({ slipApi: { confirmSaleRecord: vi.fn(), auditLogs: vi.fn() } }));
vi.mock('../../api/products', () => ({ productApi: products }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: () => Promise.resolve(null), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import SalesInspectionSheet, { resetProductsCacheForTest } from './SalesInspectionSheet';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const PAY = { paymentId: 55, paymentDate: '2026-11-10', method: 'BANK_TRANSFER', allocated: 122766, amount: 122766, operatorName: null, notes: null };
const recv = (shipmentId: number, o: Record<string, unknown> = {}) => ({ shipmentId, shipmentNo: `SH-${shipmentId}`, total: 122766, paid: 0, dueDate: '2026-12-10',
  status: 'awaiting_payment', invoiced: false, payments: [], ...o });
const START = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: 20, paymentDay: 10 }, { customerId: 8, closingDay: 20, paymentDay: 10 }] };
const slip = (slipId: number, day: string, customerId: number, name: string, receivable: ReturnType<typeof recv>): InspectionSlip => ({
  slipId, slipNo: 91200 + slipId, transactionDate: `2026-11-${day}T10:00:00`, customerId, customerName: name,
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: '2026-11-05T09:00:00', checkedBy: '架空担当', baselineJson: null, items: [item({ id: slipId })], receivable,
} as InspectionSlip);
/** 買主 7: 11-04 に入金 55 が挂かっている（本当は 11-05 の分）／11-05 は入金待ち。買主 8: 11-06 が入金待ち */
const rows = (): InspectionSlip[] => [
  slip(1, '04', 7, '架空メタル商会', recv(501, { paid: 122766, status: 'paid', payments: [PAY] })),
  slip(2, '05', 7, '架空メタル商会', recv(502)),
  slip(3, '06', 8, '架空鉄鋼', recv(503)),
];
const INFO: ReallocInfo = { paymentId: 55, customerId: 7, amount: 122766, paymentDate: '2026-11-10', method: 'BANK_TRANSFER',
  current: [{ slipId: 1, slipNo: 91201, date: '2026-11-04', shipmentId: 501, amount: 122766 }], token: 'tk-1', blocked: null };

function mount() {
  api.sheet.mockResolvedValue({ data: { slips: rows(), statements: [], ...START } });
  render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} />);
}
const openRealloc = async () => {
  fireEvent.click(await screen.findByRole('button', { name: '2026-11-04 架空メタル商会 を開く' }));
  const drawer = screen.getByTestId('sales-ledger-drawer');
  fireEvent.click(within(drawer).getByTestId('ledger-pay-realloc'));
  return screen.findByTestId('ledger-realloc');
};

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.receivables.mockResolvedValue({ data: { receivables: {}, locks: {}, buyers: START.buyers } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  api.reallocation.mockResolvedValue({ data: INFO });
  api.reallocate.mockResolvedValue({ data: { paymentId: 55, changed: true, after: [] } });
  api.voidPayment.mockResolvedValue({ data: { paymentId: 55, slipIds: [1] } });
  resetProductsCacheForTest();
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断' }] });
});
afterEach(() => { cleanup(); });

describe('売鉄記録 — 配分を直す', () => {
  it('Ⓐ 組は選ばずに開き、選ぶと前 → 後が出て、2 度押して初めて送る（日・額・方法は送らない）', async () => {
    mount();
    const dlg = await openRealloc();
    await waitFor(() => expect(within(dlg).getByTestId('ledger-realloc-payment').textContent).toContain('2026-11-10'));
    expect(api.reallocation).toHaveBeenCalledWith(55);
    const groups = within(dlg).getAllByTestId('ledger-realloc-group');
    expect(groups).toHaveLength(2);                                   // ほかの買主（8）の組は出さない
    expect(groups.every(g => g.getAttribute('aria-pressed') === 'false')).toBe(true);  // 最初は選ばない
    const submit = within(dlg).getByTestId('ledger-realloc-submit') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(within(dlg).getByTestId('ledger-realloc-before').textContent).toContain('2026-11-04');

    fireEvent.click(groups[1]);                                       // 11-05 を選ぶ
    expect(within(dlg).getByTestId('ledger-realloc-after').textContent).toContain('2026-11-05');
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(api.reallocate).not.toHaveBeenCalled();                    // 1 度目は「もう一度押すと直す」
    expect(submit.textContent).toBe('もう一度押すと直す');
    fireEvent.click(submit);
    await waitFor(() => expect(api.reallocate).toHaveBeenCalledWith(55, { slipIds: [2], token: 'tk-1' }));
    await waitFor(() => expect(screen.queryByTestId('ledger-realloc')).toBeNull());
  });

  it('Ⓐ 今と同じ組だけを選んだら押せない（同じ充て方）', async () => {
    mount();
    const dlg = await openRealloc();
    await waitFor(() => expect(within(dlg).getAllByTestId('ledger-realloc-group')).toHaveLength(2));
    fireEvent.click(within(dlg).getAllByTestId('ledger-realloc-group')[0]);
    expect((within(dlg).getByTestId('ledger-realloc-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(within(dlg).getByTestId('ledger-realloc-status').textContent).toContain('今と同じ充て方です');
  });

  it('Ⓑ 買主違い: 2 度押しで取り消し、正しい買主の入金窓に額・日・方法が入っている（組は選ばない）', async () => {
    mount();
    const dlg = await openRealloc();
    await waitFor(() => expect(within(dlg).getByTestId('ledger-realloc-payment').textContent).toContain('2026-11-10'));
    const wrong = within(dlg).getByTestId('ledger-realloc-wrong');
    fireEvent.click(wrong);
    await waitFor(() => expect(wrong.textContent).toBe('もう一度で取り消す'));
    expect(within(dlg).getByTestId('ledger-realloc-status').textContent).toContain('この入金を取り消します');
    await new Promise(r => setTimeout(r, 0));                         // 送るなら此処までに送っている
    expect(api.voidPayment).not.toHaveBeenCalled();
    expect(screen.getByTestId('ledger-realloc')).toBeTruthy();
    fireEvent.click(wrong);
    await waitFor(() => expect(api.voidPayment).toHaveBeenCalledWith(55));
    await waitFor(() => expect(screen.queryByTestId('ledger-realloc')).toBeNull());
    const drawer = screen.getByTestId('sales-ledger-drawer');
    fireEvent.click(within(drawer).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const card = (await screen.findByRole('region', { name: '架空鉄鋼' }));
    fireEvent.click(within(card).getByTestId('ledger-buyer-record'));
    expect((screen.getByTestId('ledger-buyer-pay-amount') as HTMLInputElement).value).toBe('122766');
    expect(screen.getByTestId('ledger-buyer-pay-help').textContent).toContain('2026-11-10');
    const picks = within(screen.getByTestId('ledger-buyer-rows')).getAllByRole('checkbox') as HTMLInputElement[];
    expect(picks.every(c => !c.checked)).toBe(true);
  });

  it('Ⓒ 今の充て先を読めなければ「0 件」と言わず、読み直す釦を出す', async () => {
    api.reallocation.mockRejectedValueOnce(new Error('network'));
    mount();
    const dlg = await openRealloc();
    await waitFor(() => expect(within(dlg).getByTestId('ledger-realloc-status').textContent).toContain('0 件ではありません'));
    expect((within(dlg).getByTestId('ledger-realloc-submit') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole('button', { name: 'もう一度読む' }));
    await waitFor(() => expect(api.reallocation).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(dlg).getAllByTestId('ledger-realloc-group')).toHaveLength(2));
  });
});
