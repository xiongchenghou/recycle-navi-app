import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLockdownResponse, isLockedDown, noteResponse, resetLockdownForTest, subscribeLockdown } from './lockdown';

afterEach(() => resetLockdownForTest());

describe('緊急ロックの判定', () => {
  it('423 と lockdown:true が揃ったときだけ止められたとみなす', () => {
    expect(isLockdownResponse(423, { lockdown: true })).toBe(true);
    expect(isLockdownResponse(423, { error: 'locked' })).toBe(false);
    expect(isLockdownResponse(403, { lockdown: true })).toBe(false);
    expect(isLockdownResponse(423, null)).toBe(false);
  });

  it('423 で止まり、423 以外が返れば解ける。通信不能では動かない', () => {
    const fn = vi.fn();
    subscribeLockdown(fn);
    noteResponse(423, { lockdown: true });
    expect(isLockedDown()).toBe(true);
    noteResponse(undefined, undefined);
    expect(isLockedDown()).toBe(true);
    noteResponse(200, {});
    expect(isLockedDown()).toBe(false);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('5xx（後端が錠の状態を読めない 503・関門の 502/504）では解かない・その後の 200 で解ける', () => {
    noteResponse(423, { lockdown: true });
    for (const s of [500, 502, 503, 504]) {
      noteResponse(s, { error: 'x' });
      expect(isLockedDown()).toBe(true);
    }
    noteResponse(200, {});
    expect(isLockedDown()).toBe(false);
    noteResponse(503, undefined);
    expect(isLockedDown()).toBe(false);
  });

  it('解除の後の 401（登録切れ）でも止めない', () => {
    noteResponse(423, { lockdown: true });
    noteResponse(401, { code: 'LOOKUP_DEVICE_REQUIRED' });
    expect(isLockedDown()).toBe(false);
  });
});
