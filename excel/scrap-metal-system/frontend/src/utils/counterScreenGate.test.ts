import { describe, expect, it } from 'vitest';
import { QUIET_FAST_MS, QUIET_MS, TouchGate, flushQuietMs } from './counterScreenGate';

describe('指が触れている間は画面中継の重い仕事をしない', () => {
  it('最初は静か・触れたら静かでない・離して QUIET_MS 経つまで静かでない', () => {
    const g = new TouchGate();
    expect(g.isQuiet(0)).toBe(true);
    g.pointerDown(1);
    expect(g.isQuiet(10_000)).toBe(false);
    g.pointerUp(1, 10_000);
    expect(g.isQuiet(10_000 + QUIET_MS - 1)).toBe(false);
    expect(g.isQuiet(10_000 + QUIET_MS)).toBe(true);
  });

  it('2 本指は両方離すまで静かでない', () => {
    const g = new TouchGate();
    g.pointerDown(1);
    g.pointerDown(2);
    g.pointerUp(1, 0);
    expect(g.touching).toBe(true);
    g.pointerUp(2, 0);
    expect(g.touching).toBe(false);
  });

  it('reset で「触れている」の固まりを解く', () => {
    const g = new TouchGate();
    g.pointerDown(1);
    g.reset(0);
    expect(g.touching).toBe(false);
  });
});

describe('提速（大王 2026-10-18）: 小さな束は短い静けさで送る・署名の頁は従来どおり', () => {
  it('署名・手書きの頁（paused）は QUIET_MS（800）のまま', () => {
    expect(flushQuietMs(true)).toBe(QUIET_MS);
    expect(QUIET_MS).toBe(800);
  });
  it('それ以外の頁は QUIET_FAST_MS で送ってよい', () => {
    expect(flushQuietMs(false)).toBe(QUIET_FAST_MS);
    expect(QUIET_FAST_MS).toBeLessThan(QUIET_MS);
  });
  it('isQuiet に短い静けさを渡すと、離して QUIET_FAST_MS で静かになる', () => {
    const g = new TouchGate();
    g.pointerDown(1);
    g.pointerUp(1, 1000);
    expect(g.isQuiet(1000 + QUIET_FAST_MS - 1, QUIET_FAST_MS)).toBe(false);
    expect(g.isQuiet(1000 + QUIET_FAST_MS, QUIET_FAST_MS)).toBe(true);
    expect(g.isQuiet(1000 + QUIET_FAST_MS)).toBe(false); // 既定は長いほう（全体スナップショット用）
  });
});
