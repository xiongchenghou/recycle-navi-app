import { describe, expect, it } from 'vitest';
import { counterStampLine } from './counterStampLine';

const buy = (total: number, extra: Partial<Parameters<typeof counterStampLine>[0]> = {}) =>
  counterStampLine({ totalAmount: total, segmentAmounts: null, slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod: 'CASH', ...extra });

describe('counterStampLine — iPad の明細に出す印紙代の一行（大王 2026-09-27 朝・最優先）', () => {
  it('🔴 現金の仕入 126,200 円 → 印紙代 ¥200 を引いて ¥126,000', () => {
    expect(buy(126200)).toEqual({ stampDuty: '¥200', actualPayment: '¥126,000' });
  });
  it('5 万円ちょうどから出す（PC・紙と同じ境目）。49,999 円は出さない', () => {
    expect(buy(50000)).toEqual({ stampDuty: '¥200', actualPayment: '¥49,800' });
    expect(buy(49999)).toBeUndefined();
  });
  it('販売伝票・月結・振込・作廃には出さない', () => {
    expect(buy(126200, { slipType: 'SALE' })).toBeUndefined();
    expect(buy(126200, { paymentMethod: 'MONTHLY' })).toBeUndefined();
    expect(buy(126200, { paymentMethod: 'TRANSFER' })).toBeUndefined();
    expect(buy(126200, { slipStatus: 'VOID' })).toBeUndefined();
  });
  it('続き伝票は束の合計で見る（4 万＋4 万でも出す・大王 09-27「按整组合计」）', () => {
    expect(buy(40000, { segmentAmounts: [40000, 40000] })).toEqual({ stampDuty: '¥200', actualPayment: '¥79,800' });
  });
});

import { counterDetailsRevision } from './counterTablet';

describe('送った後に支払方法を変えたら「送り直し」になる（A の査読 #370 ①）', () => {
  it('🔴 印紙代の一行が変われば明細の印（revision）も変わる —— 現金で送ってから振込へ直すと再送を促す', () => {
    const items = [{ productName: '上銅', netWeight: '100', unitPrice: '1262', amount: 126200, unit: 'kg' }];
    const cash = counterDetailsRevision(items, 126200, '', buy(126200));
    const transfer = counterDetailsRevision(items, 126200, '', buy(126200, { paymentMethod: 'TRANSFER' }));
    expect(cash).not.toBe(transfer);
    expect(counterDetailsRevision(items, 126200, '', buy(126200))).toBe(cash);
  });
});
