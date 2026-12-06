// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useHoverIntent } from './useHoverIntent';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(enabled = true) {
  return renderHook(({ on }) => useHoverIntent({ enabled: on, openMs: 500, closeMs: 300 }), { initialProps: { on: enabled } });
}

describe('useHoverIntent（0.5 秒止まったら開く・離れて 0.3 秒で閉じる）', () => {
  it('0.5 秒に満たずに通り過ぎただけなら開かない', () => {
    const { result } = setup();
    act(() => { result.current.onPointerEnter(); });
    act(() => { vi.advanceTimersByTime(499); });
    act(() => { result.current.onPointerLeave(); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.open).toBe(false);
  });

  it('0.5 秒止まると開き、離れて 0.3 秒で閉じる', () => {
    const { result } = setup();
    act(() => { result.current.onPointerEnter(); });
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current.open).toBe(true);
    act(() => { result.current.onPointerLeave(); });
    act(() => { vi.advanceTimersByTime(299); });
    expect(result.current.open).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.open).toBe(false);
  });

  it('0.3 秒以内に戻れば閉じない', () => {
    const { result } = setup();
    act(() => { result.current.onPointerEnter(); });
    act(() => { vi.advanceTimersByTime(500); });
    act(() => { result.current.onPointerLeave(); });
    act(() => { vi.advanceTimersByTime(200); });
    act(() => { result.current.onPointerEnter(); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.open).toBe(true);
  });

  it('openNow は待たずに開く・無効なら開かない', () => {
    const { result, rerender } = setup();
    act(() => { result.current.openNow(); });
    expect(result.current.open).toBe(true);
    rerender({ on: false });
    expect(result.current.open).toBe(false);
    act(() => { result.current.onPointerEnter(); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(result.current.open).toBe(false);
  });
});
