import { describe, expect, it, vi } from 'vitest';
import { noFrameTraceTag, onScreenTrace, traceScreen } from './counterScreenTrace';

describe('受付平板の追跡の印（画面中継の録画へ積む）', () => {
  it('🔴 撮れなかった・切り抜けなかった・テスト用の釦は、それぞれ別の印になる', () => {
    const tags = [noFrameTraceTag('NO_IMAGE', false), noFrameTraceTag('NOT_CROPPED', false), noFrameTraceTag('NO_IMAGE', true)];
    expect(tags).toEqual(['id-read:no-frame:no-image', 'id-read:no-frame:not-cropped', 'id-read:no-frame:test-button']);
    expect(new Set(tags).size).toBe(3);
  });
  it('🔴 テスト用の釦は理由に関わらず本物の印へ混ぜない', () => {
    expect(noFrameTraceTag('NOT_CROPPED', true)).toBe('id-read:no-frame:test-button');
  });
  it('聞いている間だけ届き、聞き手が落ちても投げた側へ漏らさない', () => {
    const got = vi.fn();
    const off = onScreenTrace(got);
    const bad = onScreenTrace(() => { throw new Error('x'); });
    expect(() => traceScreen('a', { n: 1 })).not.toThrow();
    off(); bad();
    traceScreen('b');
    expect(got.mock.calls).toEqual([['a', { n: 1 }]]);
  });
});
