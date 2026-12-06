// @vitest-environment jsdom
//
// 売鉄記録の入金: sessionStorage が読むのも書くのも投げる環境（閲覧制限・容量 0 など）でも、
// 画面はいつもどおり入金でき、鍵は頁の記憶で持つ（補強より前と同じ動き）。営業を止めない。
// 置き場（utils/salePayment）は「使えない」と分かったら頁の記憶へ切り替えたままにするので、
// この場面は別の文件に分けてある（同じ文件の他の試験へ持ち越さない）。名前は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/slips', () => ({ slipApi: { confirmSaleRecord: vi.fn(), auditLogs: vi.fn() } }));
vi.mock('../../api/products', () => ({ productApi: products }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: () => Promise.resolve(null), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import SalesInspectionSheet, { resetProductsCacheForTest } from './SalesInspectionSheet';

const item: InspectionItem = {
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605,
  unit: 'kg', splitOfLineNo: null,
};
const recv = { shipmentId: 501, shipmentNo: 'SH-1', total: 122766, paid: 0, dueDate: '2026-12-10', status: 'awaiting_payment', invoiced: false, payments: [] };
const BUYERS = [{ customerId: 7, closingDay: 20, paymentDay: 10 }];
const rows = (): InspectionSlip[] => [{
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-04T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: '2026-11-05T09:00:00', checkedBy: '架空担当', baselineJson: null, items: [item], receivable: recv,
} as InspectionSlip];
const buyerRecord = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
const submit = () => screen.getByTestId('ledger-buyer-pay-submit') as HTMLButtonElement;

beforeEach(() => {
  vi.resetAllMocks();
  // 投げるのは sessionStorage だけ（localStorage は画面の好み・言語の store が使うので本物のまま）
  for (const name of ['getItem', 'setItem', 'removeItem'] as const) {
    const real = Storage.prototype[name] as (...args: string[]) => unknown;
    vi.spyOn(Storage.prototype, name).mockImplementation(function (this: Storage, ...args: string[]) {
      if (this === window.sessionStorage) throw new Error('SecurityError: The operation is insecure.');
      return real.apply(this, args) as never;
    });
  }
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.sheet.mockResolvedValue({ data: { slips: rows(), statements: [], ledgerStart: '2026-11-01', buyers: BUYERS } });
  api.receivables.mockResolvedValue({ data: { receivables: { '1': recv }, locks: {}, buyers: BUYERS } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  resetProductsCacheForTest();
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断' }] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('売鉄記録の入金 — sessionStorage が使えなくても止めない', () => {
  it('Ⓓ 読むのも書くのも投げる環境で: 表は出る・入金は送れる・返事が無ければ同じ鍵で確かめ、次は新しい鍵（頁の記憶で持つ）', async () => {
    api.recordPayment.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    // 鍵の置き場が投げても、入金の釦は押せる
    expect(buyerRecord().disabled).toBe(false);
    fireEvent.click(buyerRecord());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    const first = api.recordPayment.mock.calls[0][0].requestKey as string;
    expect(first).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    // 返事が無かった → 頁の記憶に残した同じ鍵で後端に確かめる
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledWith(first));
    await act(async () => {});
    await waitFor(() => expect(submit().disabled).toBe(false));
    // 確かめ終わったら鍵は捨てる → 次の入金は新しい鍵で通る
    fireEvent.click(submit());
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(2));
    expect(api.recordPayment.mock.calls[1][0].requestKey).not.toBe(first);
    await waitFor(() => expect(buyerRecord().dataset.sync).toBeUndefined());
    expect(api.settlePaymentRequest).toHaveBeenCalledTimes(1);
  });
});
