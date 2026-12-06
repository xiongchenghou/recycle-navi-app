import { describe, it, expect, beforeEach } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import type { ContinuationSlipRef } from '../types';

const ref = (seq: number, slipId: number, totalAmount: number, taxAmount: number): ContinuationSlipRef => ({
  seq, slipId, slipNo: 100000 + slipId, status: 'SAVED', itemIds: [], totalAmount, taxAmount, deductionAmount: 0,
});

describe('続き伝票（BOARD #34）の保存を締める', () => {
  beforeEach(() => useSlipTabStore.setState({ tabs: [], activeTabId: undefined }));

  const tabWith = (refs: ContinuationSlipRef[]) => {
    useSlipTabStore.getState().addTab();
    const id = useSlipTabStore.getState().tabs[0].id;
    useSlipTabStore.setState(s => ({ tabs: s.tabs.map(t => ({ ...t, continuationSlips: refs, isDirty: false })) }));
    return id;
  };

  it('合計は後端の各枚の額の和（1 枚目＋2 枚目以降）', () => {
    const id = tabWith([ref(2, 88, 79200, 7200)]);
    useSlipTabStore.getState().finishContinuationSave(id, 2, { totalAmount: 72000, taxAmount: 6545, deductionAmount: 0 });
    const t = useSlipTabStore.getState().tabs[0];
    expect(t.totalAmount).toBe(151200);
    expect(t.taxAmount).toBe(13745);
  });

  it('枚数が減ったら参照を外す・作廃があれば世代を進める —— 🔴 それで「未保存」を点けない', () => {
    const id = tabWith([ref(2, 88, 79200, 7200)]);
    useSlipTabStore.getState().finishContinuationSave(id, 1, { totalAmount: 124800, taxAmount: 11345, deductionAmount: 0 }, true);
    const t = useSlipTabStore.getState().tabs[0];
    expect(t.continuationSlips).toEqual([]);
    expect(t.continuationVoidCount).toBe(1);
    expect(t.isDirty).toBe(false);
    expect(t.totalAmount).toBe(124800);
  });
});

describe('取引履歴から束を 1 つの表として開く（BOARD #34 F5）', () => {
  beforeEach(() => useSlipTabStore.setState({ tabs: [], activeTabId: undefined }));
  const item = (id: number, name: string, amount: number) => ({
    id, lineNo: 1, productName: name, grossWeight: 10, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
    weightDeduction: 0, netWeight: 10, unitPrice: 100, amount,
  });
  const slip = (id: number, items: ReturnType<typeof item>[], totalAmount: number, taxAmount: number) => ({
    id, slipNo: 100000 + id, transactionDate: '2026-09-26 14:00:00', customerName: '架空', plateNo: '8888',
    region: '', operatorName: '架空', remarks: '', printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 0,
    totalAmount, taxAmount, slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH', version: 4, items,
  }) as unknown as import('../types').Slip;

  it('続きの行は 1 枚目の後ろへ・参照と合計は各枚の後端の額', () => {
    const first = slip(87, [item(1, 'A', 1000), item(2, 'B', 2000)], 3000, 272);
    const second = slip(89, [item(3, 'C', 500)], 500, 45);
    useSlipTabStore.getState().addTabFromSlip(first, { continuation: [second] });
    const t = useSlipTabStore.getState().tabs[0];
    expect(t.items.filter(i => i.productName).map(i => [i.productName, i.itemId])).toEqual([['A', 1], ['B', 2], ['C', 3]]);
    expect(t.savedSlipId).toBe(87);
    expect(t.continuationSlips).toEqual([expect.objectContaining({ seq: 2, slipId: 89, itemIds: [3], status: 'PRINTED', version: 4 })]);
    expect(t.totalAmount).toBe(3500);
    expect(t.taxAmount).toBe(317);
    expect(t.isDirty).toBe(false);
  });

  it('陽性対照: 続きを渡さなければ従来どおり 1 枚', () => {
    useSlipTabStore.getState().addTabFromSlip(slip(87, [item(1, 'A', 1000)], 1000, 91));
    const t = useSlipTabStore.getState().tabs[0];
    expect(t.continuationSlips).toBeUndefined();
    expect(t.items.filter(i => i.productName)).toHaveLength(1);
  });
});
