import type { MockSeed } from '../api/cashDailyMock';
import type { CashReconcile, CashReconcileLedgerRow, CashReconcileRow, CashSpentRows } from '../types/cashDaily';

/**
 * 現金日結（新）の見本データ（全部架空）。後端がつながるまで、モック API の初期値として使う。
 * 画面は「見本データの試作」と必ず書いて出す（本物と取り違えないため）。
 */
export function cashDailySampleSeed(): MockSeed {
  const spent: CashSpentRows = {
    date: '2026-10-07', total: 87_720, stampDeductionTotal: 200,
    rows: [
      { ledgerId: 9001, slipId: 5001, slipNo: 100034, time: '14:05', customerName: '山田 太郎', customerId: 7001, itemsSummary: '銅線・真鍮', operatorName: '田中', paymentMethod: 'CASH', ledgerAmount: 68_420, stampDeduction: 200, amount: 68_220, bundle: { headSlipId: 5001, size: 1, bundleTotal: 68_420 } },
      { ledgerId: 9002, slipId: 5002, slipNo: 100035, time: '15:20', customerName: '佐藤商店', customerId: 7002, itemsSummary: '鉄くず', operatorName: '田中', paymentMethod: 'CASH', ledgerAmount: 11_500, stampDeduction: 0, amount: 11_500 },
      { ledgerId: 9003, slipId: 5003, slipNo: 100036, time: '16:10', customerName: '鈴木 花子', customerId: 7003, itemsSummary: 'アルミ缶', operatorName: '佐々木', paymentMethod: 'CASH', ledgerAmount: 8_000, stampDeduction: 0, amount: 8_000 },
    ],
  };
  const slipRow = (slipId: number, slipNo: number, customerName: string, slipAmount: number, ledgerId?: number, ledgerAmount?: number, note = '', stampDeduction = 0): CashReconcileRow =>
    ({ slipId, slipNo, customerName, slipAmount, stampDeduction, paidAmount: slipAmount - stampDeduction, paymentMethod: 'CASH', status: 'PRINTED',
      slipDate: '2026-10-07', ledgerId, ledgerAmount, entryDate: ledgerId ? '2026-10-07' : undefined, note });
  const slipRows = [
    slipRow(5001, 100034, '山田 太郎', 68_420, 9001, 68_420, '', 200),
    slipRow(5002, 100035, '佐藤商店', 11_500, 9002, 11_000, '金額が違います'),
    slipRow(5003, 100036, '鈴木 花子', 8_000, undefined, undefined, '出納帳に無い'),
  ];
  const ledgerRows: CashReconcileLedgerRow[] = [
    { ledgerId: 9001, slipId: 5001, slipNo: 100034, customerName: '山田 太郎', amount: 68_420, entryDate: '2026-10-07', paymentMethod: 'CASH', edited: false, version: 1, stampDeduction: 200 },
    { ledgerId: 9002, slipId: 5002, slipNo: 100035, customerName: '佐藤商店', amount: 11_000, entryDate: '2026-10-07', paymentMethod: 'CASH', edited: false, version: 1 },
    { ledgerId: 9004, slipId: null, slipNo: 100037, customerName: '', amount: 2_000, entryDate: '2026-10-07', paymentMethod: 'CASH', edited: false, version: 1 },
  ];
  const reconcile: CashReconcile = {
    date: '2026-10-07',
    ledgerSide: { count: 3, amount: 81_420, cashAmount: 81_420 },
    slipSide: { count: 3, amount: 87_720 },
    missing: [slipRows[2]], extra: [slipRow(0, 100037, '', 2_000, 9004, 2_000, '対応する取引なし')],
    mismatch: [slipRows[1]], edited: [], crossDay: [], slipRows, ledgerRows,
    outsideRows: [
      { kind: 'SALE', ledgerId: 9101, slipId: 5101, slipNo: 200012, customerName: '高橋 次郎', items: '銅', amount: 2_500, paymentMethod: 'CASH', at: '2026-10-07T16:20:00', operatorName: '田中' },
      { kind: 'EXPENSE', expenseId: 31, customerName: '事務用品', items: 'コピー用紙', amount: 1_200, paymentMethod: 'CASH', at: '2026-10-07T13:50:00', operatorName: '佐々木' },
    ],
  };
  return {
    spent, reconcile,
    opening: { counts: [20, 10, 45, 6, 40, 3, 5, 0, 0] },
    replenish: { counts: [0, 6, 20, 0, 0, 0, 0, 0, 0] },
    draftCounted: [20, 10, 8, 8, 20, 9, 3, 0, 0],
  };
}
