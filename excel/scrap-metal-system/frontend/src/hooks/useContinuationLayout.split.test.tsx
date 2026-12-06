// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { emptySlipFormItem, type SlipTabState } from '../types';
import { addSplitPart, newSplitPlan, setSplitMove } from '../utils/slipSplit';

let calls: number[] = [];
vi.mock('../api/slipContinuation', () => ({
  fetchContinuationPlan: (rows: number) => { calls.push(rows); return new Promise(() => {}); },
}));

import { useContinuationLayout } from './useContinuationLayout';
import { splitLayout } from '../utils/slipSplit';

const row = (o: object) => ({ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', unitPrice: '10', ...o });

describe('useContinuationLayout（拆単中は分け方で枚を切る）', () => {
  beforeEach(() => { calls = []; });

  it('🔴 分けている間は各枚の行数で切り、後端の切り方を問い合わせない', () => {
    const base = Array.from({ length: 8 }, (_, i) => row({ productName: `p${i}` }));
    const plan = setSplitMove(base, addSplitPart(newSplitPlan(base)), 0, 2, 40);
    const split = { base, plan };
    const tab = { items: splitLayout(split).items, split, slipType: 'PURCHASE' } as unknown as SlipTabState;
    const { result } = renderHook(() => useContinuationLayout(tab));
    expect(result.current.segments.map(s => s.rowIndexes.length)).toEqual([8, 1]);
    expect(result.current.dividerAt.size).toBe(1);
    expect(calls).toEqual([]);
  });

  it('分けていない 8 行は従来どおり後端へ切り方を問う', () => {
    const items = Array.from({ length: 8 }, (_, i) => row({ productName: `p${i}` }));
    renderHook(() => useContinuationLayout({ items, slipType: 'PURCHASE' } as unknown as SlipTabState));
    expect(calls).toEqual([8]);
  });
});
