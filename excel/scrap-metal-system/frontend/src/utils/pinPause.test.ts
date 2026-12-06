import { describe, it, expect } from 'vitest';
import { isPaused, pausedMinutesLeft, formatPausedLeft, PAUSE_CHOICES } from './pinPause';

const NOW = Date.parse('2026-08-22T21:00:00+09:00');
const at = (min: number) => new Date(NOW + min * 60000).toISOString();

describe('一時停止の判定 — 判断がつかない値は「稼働中」へ倒す', () => {
  it('null / undefined / 空 は稼働中', () => {
    expect(isPaused(null, NOW)).toBe(false);
    expect(isPaused(undefined, NOW)).toBe(false);
    expect(isPaused('', NOW)).toBe(false);
  });

  it('🔴 壊れた文字列は稼働中（保護する側へ倒す）', () => {
    for (const bad of ['abc', 'not-a-date', '2026-99-99T99:99:99Z', '{}']) {
      expect(isPaused(bad, NOW), `${bad} が停止扱いになっている`).toBe(false);
    }
  });

  it('未来なら停止中', () => {
    expect(isPaused(at(30), NOW)).toBe(true);
  });

  it('🔴 過ぎていれば、誰も触らなくても稼働へ戻る', () => {
    expect(isPaused(at(-1), NOW)).toBe(false);
  });

  it('ちょうど同時刻は稼働中（境界は保護する側へ）', () => {
    expect(isPaused(at(0), NOW)).toBe(false);
  });
});

describe('残り時間の表示', () => {
  it('分と時間を出し分ける', () => {
    expect(formatPausedLeft(at(45), NOW)).toBe('あと45分');
    expect(formatPausedLeft(at(135), NOW)).toBe('あと2時間15分');
  });

  it('停止していなければ空', () => {
    expect(formatPausedLeft(null, NOW)).toBe('');
    expect(formatPausedLeft(at(-5), NOW)).toBe('');
    expect(pausedMinutesLeft(at(-5), NOW)).toBe(0);
  });
});

describe('選べる停止時間', () => {
  it('🔴 後端の上限（24時間）を超える選択肢を出さない', () => {
    for (const c of PAUSE_CHOICES) {
      expect(c.hours).toBeGreaterThanOrEqual(1);
      expect(c.hours).toBeLessThanOrEqual(24);
    }
  });
});
