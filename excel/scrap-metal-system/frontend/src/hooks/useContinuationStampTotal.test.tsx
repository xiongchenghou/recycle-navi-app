// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { ContinuationGroup } from '../api/slipContinuation';

// ⚠️ 差し替えは素の関数で。vi.fn の mockRejectedValue ではフックが catch していても「未処理の拒否」で落ちた（2026-09-27 実測・原因は未特定）
let calls: number[] = [];
let answer: (id: number) => Promise<ContinuationGroup> = () => new Promise(() => {});
vi.mock('../api/slipContinuation', () => ({
  fetchContinuationGroup: (id: number) => { calls.push(id); return answer(id); },
}));

import { useContinuationStampTotal } from './useContinuationStampTotal';

describe('useContinuationStampTotal（取引履歴の印紙代は束の合計）', () => {
  beforeEach(() => { calls = []; });

  it('🔴 束の 1 枚（4 万円）を開くと、束の合計 8 万円を返す', async () => {
    answer = async () => ({ rootSlipId: 1, groupTotal: 80000,
      slips: [{ id: 1, slipNo: 100050, seq: 1, itemCount: 7, totalAmount: 40000, status: 'PRINTED' },
              { id: 2, slipNo: 100051, seq: 2, itemCount: 2, totalAmount: 40000, status: 'PRINTED' }] });
    const { result } = renderHook(() => useContinuationStampTotal({ id: 2, totalAmount: 40000 }));
    await waitFor(() => expect(result.current).toBe(80000));
    expect(calls).toEqual([2]);
  });

  it('束が引けなければその伝票の額（画面は止めない）', async () => {
    let settled = false;
    answer = () => Promise.reject(new Error('offline')).finally(() => { settled = true; });
    const { result } = renderHook(() => useContinuationStampTotal({ id: 3, totalAmount: 40000 }));
    await waitFor(() => expect(settled).toBe(true));
    expect(result.current).toBe(40000);
  });

  it('伝票が無ければ問い合わせない', () => {
    const { result } = renderHook(() => useContinuationStampTotal(null));
    expect(result.current).toBeNull();
    expect(calls).toEqual([]);
  });
});
