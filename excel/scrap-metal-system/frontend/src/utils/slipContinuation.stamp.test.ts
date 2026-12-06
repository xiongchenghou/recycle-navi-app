import { describe, expect, it } from 'vitest';
import { stampBasisTotal } from './slipContinuation';
import { shouldRemindRevenueStamp } from './slipNoteRow';
import { actualPayment, stampDutyDeductible } from './slipCashAdjustments';

/** 大王 2026-09-27 01:4x 問答卡: 続き伝票の印紙代は「按整组合计」 */
describe('印紙代は続き伝票の束の合計で見る', () => {
  const slip = { slipType: 'PURCHASE', slipStatus: 'PRINTED', paymentMethod: 'CASH' };

  it('🔴 4 万＋4 万＝8 万の束は案内を出し、実際のお支払額は束の合計 − ¥200', () => {
    const total = stampBasisTotal(40000, [40000, 40000]);
    expect(total).toBe(80000);
    expect(shouldRemindRevenueStamp({ ...slip, totalAmount: total })).toBe(true);
    const deductible = stampDutyDeductible({ ...slip, totalAmount: total });
    expect(deductible).toBe(true);
    expect(actualPayment(total ?? 0, { stamp: deductible })).toBe(79800);
  });

  it('対照: 同じ 4 万円を 1 枚ずつ見ると案内は出ない（＝束で見ないと消える）', () => {
    expect(shouldRemindRevenueStamp({ ...slip, totalAmount: 40000 })).toBe(false);
  });

  it('1 枚だけの伝票・束が引けないときはその伝票の額', () => {
    expect(stampBasisTotal(60000, [60000])).toBe(60000);
    expect(stampBasisTotal(60000, null)).toBe(60000);
    expect(stampBasisTotal(null, [])).toBeNull();
  });
});
