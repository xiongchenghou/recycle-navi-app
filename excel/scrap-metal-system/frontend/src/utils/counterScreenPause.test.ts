import { describe, expect, it } from 'vitest';
import { acquireScreenPause, isScreenRecordingPaused, onScreenPauseChange } from './counterScreenPause';

describe('署名・手書きの間は録画を止める', () => {
  it('重なっても数で持ち、最後の 1 枚が外れたときだけ戻る', () => {
    const seen: boolean[] = [];
    const off = onScreenPauseChange((p) => seen.push(p));
    const a = acquireScreenPause();
    const b = acquireScreenPause();
    expect(isScreenRecordingPaused()).toBe(true);
    a();
    a(); // 2 回呼んでも 1 回分
    expect(isScreenRecordingPaused()).toBe(true);
    b();
    expect(isScreenRecordingPaused()).toBe(false);
    expect(seen).toEqual([true, false]);
    off();
  });

  it('聞き手が投げても他の聞き手と業務は止まらない', () => {
    const seen: boolean[] = [];
    const off1 = onScreenPauseChange(() => { throw new Error('x'); });
    const off2 = onScreenPauseChange((p) => seen.push(p));
    const r = acquireScreenPause();
    r();
    expect(seen).toEqual([true, false]);
    off1(); off2();
  });
});
