// @vitest-environment jsdom
//
// 売鉄記録 第 4 便③: 「買主ごと」の札の上の入口から支払条件の一表を開く。守るのは:
// ① 入口は条件の有無に関わらず常に 1 本在り、押すと一表が開いて一覧を 1 回読む
// ② 一表で保存して閉じたら、その買主の伝票の残（入金予定日）を読み直す。何も保存しなければ読み直さない
// 名前・車番は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), buyerTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn() }));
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
const recv = { shipmentId: 501, shipmentNo: 'SH-1', total: 122766, paid: 0, dueDate: null, status: 'awaiting_payment', invoiced: false, payments: [] };
const START = { ledgerStart: '2026-11-01', buyers: [] };
const slips = (): InspectionSlip[] => [{
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-04T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: '2026-11-05T09:00:00', checkedBy: '架空担当', baselineJson: null, items: [item()], receivable: recv,
} as InspectionSlip];
const buyerRow = { customerId: 7, customerName: '架空メタル商会', closingDay: null, paymentDay: null, salesPartner: true, lastSaleDate: '2026-11-04', saleSlips: 1, redrawCount: 1, redrawTotal: 122766 };

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.sheet.mockResolvedValue({ data: { slips: slips(), statements: [], ...START } });
  api.receivables.mockResolvedValue({ data: { receivables: { '1': recv }, locks: {}, buyers: [] } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  api.buyerTerms.mockResolvedValue({ data: { buyers: [buyerRow] } });
  api.putTerms.mockResolvedValue({ data: { closingDay: 20, paymentDay: 10, redrawn: 1 } });
  resetProductsCacheForTest();
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断' }] });
});
afterEach(cleanup);

async function openTable() {
  render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByTestId('sales-ledger-list');
  fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
  fireEvent.click(screen.getByTestId('sales-ledger-terms-table-open'));
  await screen.findByTestId('terms-table-row-7');
}

describe('売鉄記録 — 支払条件の一表の入口', () => {
  it('① 入口から一表が開き、一覧を 1 回読む', async () => {
    await openTable();
    expect(screen.getByTestId('buyer-terms-table')).toBeTruthy();
    expect(api.buyerTerms).toHaveBeenCalledTimes(1);
  });

  it('② 保存して閉じたら、その買主の伝票の残を読み直す', async () => {
    await openTable();
    const before = api.receivables.mock.calls.length;
    fireEvent.change(screen.getByTestId('terms-table-closing-7'), { target: { value: '20' } });
    fireEvent.change(screen.getByTestId('terms-table-payment-7'), { target: { value: '10' } });
    await act(async () => { fireEvent.click(screen.getByTestId('terms-table-save-7')); });
    expect(api.putTerms).toHaveBeenCalledWith(7, { closingDay: 20, paymentDay: 10 });
    fireEvent.click(screen.getByTestId('terms-table-close'));
    await waitFor(() => expect(screen.queryByTestId('buyer-terms-table')).toBeNull());
    await waitFor(() => expect(api.receivables.mock.calls.length).toBeGreaterThan(before));
    expect(api.receivables.mock.calls.at(-1)?.[0]).toEqual([1]);
  });

  it('② 何も保存しなければ閉じても読み直さない', async () => {
    await openTable();
    const before = api.receivables.mock.calls.length;
    fireEvent.click(screen.getByTestId('terms-table-close'));
    await waitFor(() => expect(screen.queryByTestId('buyer-terms-table')).toBeNull());
    expect(api.receivables.mock.calls.length).toBe(before);
  });
});
