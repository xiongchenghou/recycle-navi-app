import { describe, expect, it } from 'vitest';
import { segmentTotals } from './useSlipTabStore';
import { emptySlipFormItem } from '../types';

/** 金額・税の核の変異検証で、どの試験にも守られていなかった合計の枝（2026-11-18） */
const row = (amount: string, priceTaxMode: 'EXCL' | 'INCL' = 'EXCL') => ({ ...emptySlipFormItem(), amount, priceTaxMode });
const base = {
  slipType: 'PURCHASE' as const, taxRate: undefined, legacySaleInternalTax: false,
  customerName: '見本', customerIsSalesPartner: false, customerInvoiceRegistration: null, customerAddress: null,
  transactionDate: '2026-11-18', applyTransitionalDeduction: false, deductionAmount: null, deductionRate: null,
  infoProvisionStatus: undefined, deductionLockedAt: null,
};
const totals = (over: Partial<typeof base> | Record<string, unknown>, items = [row('100000')]) =>
  segmentTotals({ ...base, ...over, items } as unknown as Parameters<typeof segmentTotals>[0], items);

describe('合計: 差し引きが固まった伝票（裁定 61-2・焼かれた額をそのまま使う）', () => {
  it('🔴 固まった差し引き額を合計から引き、税は引いた後の額から内税で逆算する', () => {
    const t = totals({ deductionLockedAt: '2026-11-18 10:00:00', deductionAmount: 2000, deductionRate: 2 });
    expect(t.totalBeforeDeduction).toBe(100000);
    expect(t.deductionAmount).toBe(2000);
    expect(t.totalAmount).toBe(98000);
    expect(t.taxAmount).toBe(8909); // round(98000×10/110)
    expect(t.deductionRate).toBe(2);
  });

  it('固まった差し引きが 0 なら税は差し引き前の額のまま（販売 8% の外税 80 を内税 98 に化けさせない）', () => {
    const t = totals({ slipType: 'SALE', taxRate: 8, deductionLockedAt: '2026-11-18 10:00:00', deductionAmount: 0 }, [row('1000')]);
    expect(t.totalAmount).toBe(1080);
    expect(t.taxAmount).toBe(80);
  });
});

describe('合計: 旧内税の販売と判定するのは税率が未定のときだけ', () => {
  it('legacy の印があっても税率が決まっていれば外税で計算する', () => {
    const t = totals({ slipType: 'SALE', legacySaleInternalTax: true, taxRate: 10 }, [row('1000')]);
    expect([t.totalAmount, t.taxAmount]).toEqual([1100, 100]);
  });
  it('税率が未定なら旧内税（合計は明細の和・税は逆算）', () => {
    const t = totals({ slipType: 'SALE', legacySaleInternalTax: true, taxRate: undefined }, [row('1000')]);
    expect([t.totalAmount, t.taxAmount]).toEqual([1000, 91]);
  });
});
