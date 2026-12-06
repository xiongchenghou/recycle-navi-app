// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusCollectWhenReady, focusPrintWhenReady, focusStoredFrontWhenReady } from './ipadJumpNavigate';

/**
 * 焦点待ちの 150ms 刻みの計時器は、呼んだ側が取り消さない（jumpToIpadTab は戻り値を捨てる）。
 * 試験が終わって jsdom が document を片付けた後に計時器が走ると
 * 「document is not defined」で vitest の Errors が 1 になり、CI が赤くなる（2026-11-11 全量で実測・
 * IpadArrivalCards.noIdCue.render.test.tsx の後）。document が無くなったら黙って止まること。
 */
describe('焦点待ちは document が片付いた後に走っても投げない', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ['受け取る', focusCollectWhenReady],
    ['印刷', focusPrintWhenReady],
    ['前回の写し', focusStoredFrontWhenReady],
  ])('%s', (_label, focus) => {
    vi.useFakeTimers();
    focus('tab-1'); // 釦はまだ無い → 150ms 後にもう一度探す
    vi.stubGlobal('document', undefined); // jsdom の片付けを模す
    expect(() => vi.advanceTimersByTime(6000)).not.toThrow();
    expect(vi.getTimerCount()).toBe(0); // 片付いた後は次を予約しない
  });
});
