// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchGroup = vi.hoisted(() => vi.fn());
vi.mock('../api/slipContinuation', () => ({ fetchContinuationGroup: fetchGroup }));
vi.mock('sonner', () => ({ toast: { warning: vi.fn() } }));

import { useContinuationGroupFor, WAIT_MS } from './useContinuationGroupFor';

const group = { rootSlipId: 1, groupTotal: 80000, slips: [] };

describe('useContinuationGroupFor', () => {
  beforeEach(() => { vi.useFakeTimers(); fetchGroup.mockReset(); vi.mocked(toast.warning).mockClear(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('伝票が無ければ読まない・ready にしない', () => {
    const { result } = renderHook(() => useContinuationGroupFor(null));
    expect(result.current.ready).toBe(false);
    expect(fetchGroup).not.toHaveBeenCalled();
  });

  it('読めたら ready・束を返す・toast は出さない', async () => {
    fetchGroup.mockResolvedValue(group);
    const { result } = renderHook(() => useContinuationGroupFor(5));
    expect(result.current.ready).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current).toEqual({ ready: true, group });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('失敗は束なしで ready・一度だけ言う', async () => {
    fetchGroup.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useContinuationGroupFor(5));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current).toEqual({ ready: true, group: null });
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it('🔴 返らなくても WAIT_MS で開く（client に時間切れが無い・支払を止めない）。遅れた返事で額を変えない', async () => {
    let resolve!: (v: unknown) => void;
    fetchGroup.mockReturnValue(new Promise((r) => { resolve = r; }));
    const { result } = renderHook(() => useContinuationGroupFor(5));
    await act(async () => { await vi.advanceTimersByTimeAsync(WAIT_MS - 1); });
    expect(result.current.ready).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current).toEqual({ ready: true, group: null });
    await act(async () => { resolve(group); await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.group).toBeNull();
  });

  it('別の伝票へ替わったら古い結果を見せない', async () => {
    fetchGroup.mockResolvedValue(group);
    const { result, rerender } = renderHook(({ id }) => useContinuationGroupFor(id), { initialProps: { id: 5 } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    fetchGroup.mockReturnValue(new Promise(() => {}));
    rerender({ id: 6 });
    expect(result.current).toEqual({ ready: false, group: null });
  });
});
