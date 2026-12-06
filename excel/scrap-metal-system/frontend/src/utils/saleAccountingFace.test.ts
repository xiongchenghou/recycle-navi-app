import { describe, expect, it } from 'vitest';
import { saleAccountingFace } from './saleAccountingFace';

describe('accounting display independent of printing', () => {
  it('shows a saved sale confirmed in the live tab without claiming it was printed', () => {
    expect(saleAccountingFace({ slipType: 'SALE', slipStatus: 'SAVED', saleRecordState: 'confirmed' }))
      .toEqual({ label: '計上済', printedLabel: null });
  });

  it('also recognizes a saved sale loaded from history with its persisted confirmation date', () => {
    expect(saleAccountingFace({ slipType: 'SALE', slipStatus: 'SAVED', saleConfirmedAt: '2026-09-06T10:00:00' }))
      .toEqual({ label: '計上済', printedLabel: null });
  });

  it('keeps the printed label separate from accounting', () => {
    expect(saleAccountingFace({ slipType: 'SALE', slipStatus: 'PRINTED', saleRecordState: 'confirmed' }))
      .toEqual({ label: '計上済', printedLabel: '印刷済' });
  });

  it.each(['SAVED', 'PRINTED', 'VOID'])('never adds accounting to a purchase (%s)', slipStatus => {
    expect(saleAccountingFace({ slipType: 'PURCHASE', slipStatus, saleRecordState: 'confirmed' })).toBeNull();
  });

  it('hides accounting on a void sale even when its confirmation date remains', () => {
    expect(saleAccountingFace({ slipType: 'SALE', slipStatus: 'VOID', saleRecordState: 'confirmed',
      saleConfirmedAt: '2026-09-06T10:00:00' })).toBeNull();
  });

  it('does not infer confirmation from saved or printed status, or override an explicit unconfirmed state', () => {
    for (const slipStatus of ['SAVED', 'PRINTED']) {
      expect(saleAccountingFace({ slipType: 'SALE', slipStatus })).toBeNull();
      expect(saleAccountingFace({ slipType: 'SALE', slipStatus, saleRecordState: 'unconfirmed',
        saleConfirmedAt: '2026-09-06T10:00:00' })).toBeNull();
    }
  });
});
