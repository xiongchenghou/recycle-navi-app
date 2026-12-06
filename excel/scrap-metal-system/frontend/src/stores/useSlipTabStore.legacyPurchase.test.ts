import { describe, expect, it } from 'vitest';
import { segmentTotals } from './useSlipTabStore';
import { emptySlipFormItem } from '../types';

/**
 * 旧内税（legacySaleInternalTax）の印は「販売」のときだけ効く（#1709 A 審査 任意指摘・2026-11-18）。
 * 印の付いた販売伝票を仕入へ切り替えると印は残る。仕入なのに旧内税の枝へ入ると 5 円取整が飛び、
 * 1,009 円がそのまま払われる。slipType==='SALE' の条件を外しても他の試験は緑のままだった。
 */
const items = [{ ...emptySlipFormItem(), amount: '1009', priceTaxMode: 'EXCL' as const }];
const tab = {
  slipType: 'PURCHASE' as const, taxRate: undefined, legacySaleInternalTax: true,
  customerName: '見本', customerIsSalesPartner: false, customerInvoiceRegistration: null, customerAddress: null,
  transactionDate: '2026-11-18', applyTransitionalDeduction: false, deductionAmount: null, deductionRate: null,
  infoProvisionStatus: undefined, deductionLockedAt: null, items,
} as unknown as Parameters<typeof segmentTotals>[0];

describe('合計: 旧内税の印が残った仕入', () => {
  it('🔴 仕入は印があっても 5 円取整のあと内税で逆算する（1,009 → 1,005・税 91）', () => {
    const t = segmentTotals(tab, items);
    expect([t.totalAmount, t.taxAmount]).toEqual([1005, 91]);
  });
});
