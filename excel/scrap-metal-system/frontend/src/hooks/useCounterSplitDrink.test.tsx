// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPLIT_DRINK_CUE_MS, SPLIT_DRINK_IDLE_MS, SPLIT_DRINK_TO_PERK_MS } from '../utils/counterSplitDrink';
import { useCounterSplitDrinkTimers } from './useCounterSplitDrink';

type Props = { pageKey: string | null; overlayOpen: boolean; perkAutoDue: boolean };
function setup(initial: Partial<Props> = {}) {
  const onIdleTimeout = vi.fn();
  const onOpenPerk = vi.fn();
  const hook = renderHook((p: Props) => useCounterSplitDrinkTimers({ ...p, onIdleTimeout, onOpenPerk }), {
    initialProps: { pageKey: 'A', overlayOpen: false, perkAutoDue: false, ...initial },
  });
  return { ...hook, onIdleTimeout, onOpenPerk };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('useCounterSplitDrinkTimers', () => {
  it('手の合図は 30 秒経ってから', () => {
    const { result } = setup();
    expect(result.current.cueWaited).toBe(false);
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_CUE_MS - 1); });
    expect(result.current.cueWaited).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.cueWaited).toBe(true);
  });
  it('別の頁へ替わったら数え直す', () => {
    const { result, rerender } = setup();
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_CUE_MS); });
    rerender({ pageKey: 'B', overlayOpen: false, perkAutoDue: false });
    expect(result.current.cueWaited).toBe(false);
  });
  it('誰も触らないと 60 秒で知らせる・触ると数え直す', () => {
    const { result, onIdleTimeout } = setup();
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_IDLE_MS - 1); });
    expect(onIdleTimeout).not.toHaveBeenCalled();
    act(() => { result.current.touch(); });
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_IDLE_MS - 1); });
    expect(onIdleTimeout).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onIdleTimeout).toHaveBeenCalledTimes(1);
  });
  it('特典の盆が開いている間は数えない・閉じたら 60 秒を数え直す', () => {
    const { rerender, onIdleTimeout } = setup({ overlayOpen: true });
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_IDLE_MS * 2); });
    expect(onIdleTimeout).not.toHaveBeenCalled();
    rerender({ pageKey: 'A', overlayOpen: false, perkAutoDue: false });
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_IDLE_MS); });
    expect(onIdleTimeout).toHaveBeenCalledTimes(1);
  });
  it('摇り終えて 3 秒で特典を開く', () => {
    const { rerender, onOpenPerk } = setup();
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_TO_PERK_MS); });
    expect(onOpenPerk).not.toHaveBeenCalled();
    rerender({ pageKey: 'A', overlayOpen: false, perkAutoDue: true });
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_TO_PERK_MS - 1); });
    expect(onOpenPerk).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onOpenPerk).toHaveBeenCalledTimes(1);
  });
  it('頁が無ければ何も動かない', () => {
    const { onIdleTimeout, onOpenPerk, result } = setup({ pageKey: null, perkAutoDue: true });
    act(() => { vi.advanceTimersByTime(SPLIT_DRINK_IDLE_MS * 2); });
    expect(onIdleTimeout).not.toHaveBeenCalled();
    expect(onOpenPerk).not.toHaveBeenCalled();
    expect(result.current.cueWaited).toBe(false);
  });
});
