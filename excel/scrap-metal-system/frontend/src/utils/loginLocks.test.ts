import { describe, expect, it } from 'vitest';
import { activeLoginLocks } from './loginLocks';

describe('ロック解除の札を出す相手', () => {
  // 2026-11-16 10:00 JST
  const now = Date.UTC(2026, 10, 16, 1, 0, 0);
  it('まだ解けていない人だけ。時刻は JST の壁時計として読む', () => {
    const out = activeLoginLocks(new Map([
      [1, '2026-11-16T10:15:00'],
      [2, '2026-11-16T09:59:59'],
      [3, '2026-11-16T10:00:00.123456'],
      [4, 'garbage'],
    ]), now);
    expect([...out]).toEqual([[1, '10:15']]);
  });
});
