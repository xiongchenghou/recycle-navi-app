// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProgressiveCount } from './useProgressiveCount';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** 1 フレームずつ進める（次の足し算は描画の後に予約されるので、1 回の act で何フレームも進まない） */
function frames(n: number) {
  for (let i = 0; i < n; i++) act(() => { vi.advanceTimersByTime(16); });
}

describe('useProgressiveCount（出納帳の月表示を頭から少しずつ描く）', () => {
  it('最初は頭の行だけ・1 フレームずつ足して最後は全行', () => {
    const { result } = renderHook(() => useProgressiveCount(1_800, 'oct'));
    expect(result.current).toBe(120);
    frames(1);
    expect(result.current).toBe(420);
    frames(10);
    expect(result.current).toBe(1_800);
  });

  it('行が少なければ最初から全部', () => {
    const { result } = renderHook(() => useProgressiveCount(65, 'day'));
    expect(result.current).toBe(65);
  });

  it('期間を替えたら頭からやり直す（前の期間の全行を一度に描かない）', () => {
    const { result, rerender } = renderHook(({ n, k }) => useProgressiveCount(n, k), {
      initialProps: { n: 1_800, k: 'oct' as string },
    });
    frames(10);
    expect(result.current).toBe(1_800);
    rerender({ n: 1_700, k: 'sep' });
    expect(result.current).toBe(120);
  });
});
