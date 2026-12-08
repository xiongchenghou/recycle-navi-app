// Web の utils を丸ごと読む照合テスト（tsc からは外してある: tsconfig の exclude）
import { describe, expect, it } from 'vitest';
import { cashHandOverFace } from '@cash';
import { handOver } from './printConfirm';

describe('面板の「渡す現金」＝ Web の cashHandOverFace（印紙の境目を動かしたら両方）', () => {
  it('0〜20 万円・5 円刻みの境目まわりで一致', () => {
    const totals = [0, 5, 3855, 49995, 49999, 50000, 50005, 99995, 100000, 200000];
    for (const t of totals) {
      const w = cashHandOverFace({ totalAmount: t, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'CASH' })!;
      const m = handOver({ slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: t });
      expect({ amount: m.amount, stamp: m.stamp, total: m.total }).toEqual({ amount: w.pay, stamp: w.stamp, total: w.total });
    }
  });
  it('月結・振込・販売は Web も現金の顔を出さない', () => {
    expect(cashHandOverFace({ totalAmount: 80000, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'MONTHLY' })).toBeNull();
    expect(cashHandOverFace({ totalAmount: 80000, slipType: 'SALE', slipStatus: 'SAVED', paymentMethod: 'CASH' })).toBeNull();
  });
});
