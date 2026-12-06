// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useScanPageCameraRetried } from './useScanPageCameraRetried';

describe('カメラを試し直した印（#1565 A 審）', () => {
  it('🔴 読み取りの頁を離れたら消え、戻っても「お待ちください」から始めない', () => {
    const { result, rerender } = renderHook(({ on, id }) => useScanPageCameraRetried(on, id), { initialProps: { on: true, id: 's1' as string | null } });
    expect(result.current.retried).toBe(false);
    act(() => result.current.markRetried());
    expect(result.current.retried).toBe(true);
    rerender({ on: false, id: 's1' });
    expect(result.current.retried).toBe(false);
    rerender({ on: true, id: 's1' });
    expect(result.current.retried).toBe(false);
  });

  it('受付が替われば効かない・受付が無ければ付けない', () => {
    const { result, rerender } = renderHook(({ on, id }) => useScanPageCameraRetried(on, id), { initialProps: { on: true, id: 's1' as string | null } });
    act(() => result.current.markRetried());
    rerender({ on: true, id: 's2' });
    expect(result.current.retried).toBe(false);
    rerender({ on: true, id: null });
    act(() => result.current.markRetried());
    expect(result.current.retried).toBe(false);
  });
});
