import { describe, expect, it } from 'vitest';
import type { CashSpentRow } from '../types/cashDaily';
import { summarizeSpent } from './cashSpentSummary';

const row = (p: Partial<CashSpentRow>): CashSpentRow => ({
  ledgerId: 1, slipId: 1, slipNo: 1, time: '09:00', customerName: 'A', itemsSummary: '', operatorName: '甲',
  paymentMethod: 'CASH', ledgerAmount: 0, stampDeduction: 0, amount: 0, ...p,
});

describe('summarizeSpent', () => {
  it('伝票合計・印紙・実付・担当者ごとを数える', () => {
    const s = summarizeSpent([
      row({ ledgerId: 1, ledgerAmount: 60000, stampDeduction: 200, amount: 59800, operatorName: '甲' }),
      row({ ledgerId: 2, ledgerAmount: 1000, amount: 1000, operatorName: '乙', customerName: 'B' }),
      row({ ledgerId: 3, ledgerAmount: 2000, amount: 2000, operatorName: '甲' }),
    ]);
    expect(s).toMatchObject({ count: 3, customers: 2, gross: 63000, stampCount: 1, stampTotal: 200, net: 62800 });
    expect(s.byOperator).toEqual([{ name: '甲', count: 2, gross: 62000 }, { name: '乙', count: 1, gross: 1000 }]);
    expect(s.suspects).toEqual([]);
  });

  it('疑似同一取引は客ごとに 1 件。束数と合計はサーバの値（本伝票を含む）、印紙は引いた回数', () => {
    const mark = { bundles: 3, total: 90000 };
    const s = summarizeSpent([
      row({ ledgerId: 1, customerName: 'X', ledgerAmount: 55000, stampDeduction: 200, amount: 54800, suspectedSameTransaction: mark }),
      row({ ledgerId: 2, customerName: 'X', ledgerAmount: 52000, stampDeduction: 200, amount: 51800, suspectedSameTransaction: mark }),
      row({ ledgerId: 3, customerName: 'X', ledgerAmount: 3000, amount: 3000, suspectedSameTransaction: mark }),
      row({ ledgerId: 4, customerName: 'Y', ledgerAmount: 100, amount: 100 }),
    ]);
    expect(s.suspects).toEqual([{ customerName: 'X', bundles: 3, total: 90000, stampTimes: 2 }]);
  });

  it('同名の別人（customerId が違う）は別の客として数え、疑似同一取引も別々に出す（印紙の回数を足さない）', () => {
    const mark = { bundles: 2, total: 110000 };
    const s = summarizeSpent([
      row({ ledgerId: 1, customerName: '山田 太郎', customerId: 11, ledgerAmount: 55000, stampDeduction: 200, amount: 54800, suspectedSameTransaction: mark }),
      row({ ledgerId: 2, customerName: '山田 太郎', customerId: 11, ledgerAmount: 55000, stampDeduction: 200, amount: 54800, suspectedSameTransaction: mark }),
      row({ ledgerId: 3, customerName: '山田 太郎', customerId: 12, ledgerAmount: 52000, stampDeduction: 200, amount: 51800, suspectedSameTransaction: { bundles: 2, total: 60000 } }),
      row({ ledgerId: 4, customerName: '山田 太郎', customerId: 12, ledgerAmount: 8000, amount: 8000, suspectedSameTransaction: { bundles: 2, total: 60000 } }),
    ]);
    expect(s.customers).toBe(2);
    expect(s.suspects).toEqual([
      { customerName: '山田 太郎', bundles: 2, total: 110000, stampTimes: 2 },
      { customerName: '山田 太郎', bundles: 2, total: 60000, stampTimes: 1 },
    ]);
  });

  it('customerId が無い行（旧サーバ・未登録の客）は名前でまとめる', () => {
    const mark = { bundles: 2, total: 107000 };
    const s = summarizeSpent([
      row({ ledgerId: 1, customerName: 'X', ledgerAmount: 55000, stampDeduction: 200, amount: 54800, suspectedSameTransaction: mark }),
      row({ ledgerId: 2, customerName: 'X', customerId: null, ledgerAmount: 52000, stampDeduction: 200, amount: 51800, suspectedSameTransaction: mark }),
      row({ ledgerId: 3, customerName: 'Y', ledgerAmount: 100, amount: 100 }),
    ]);
    expect(s.customers).toBe(2);
    expect(s.suspects).toEqual([{ customerName: 'X', bundles: 2, total: 107000, stampTimes: 2 }]);
  });

  it('空の日は全部 0', () => {
    expect(summarizeSpent([])).toMatchObject({ count: 0, gross: 0, net: 0, byOperator: [], suspects: [] });
  });
});
