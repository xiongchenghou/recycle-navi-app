import { describe, expect, it } from 'vitest';
import { bankReconciliationToCsv } from './bankReconciliation';

describe('bankReconciliationToCsv', () => {
  it('keeps payment and latest audit facts in a Japanese Excel-safe CSV', () => {
    const csv = bankReconciliationToCsv([{
      paymentId: 5,
      customerId: 7,
      customerName: '法人,顧客A',
      paymentDate: '2026-09-08',
      bankName: 'みずほ銀行',
      systemAmount: 100000,
      recordedAmount: 100000,
      paymentStatus: 'ACTIVE',
      outcome: 'DIFFERENCE',
      statementAmount: 99000,
      differenceAmount: -1000,
      note: '手数料\n確認中',
      reconciledBy: '経理担当',
      reconciledAt: '2026-09-08 14:30:00',
      reconciliationCount: 2,
    }]);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"法人,顧客A"');
    expect(csv).toContain('100000,100000,99000,-1000,差異あり');
    expect(csv).toContain('"手数料\n確認中"');
    expect(csv.trimEnd().endsWith(',2')).toBe(true);
  });
});
