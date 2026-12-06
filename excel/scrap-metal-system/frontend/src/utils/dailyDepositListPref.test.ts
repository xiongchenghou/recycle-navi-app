import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { depositListPrefKey, readDepositListOpen, writeDepositListOpen } from './dailyDepositListPref';

/** 本物に近い localStorage の桩（jsdom の版によっては localStorage が無い） */
function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
  };
}

describe('dailyDepositListPref — 入金の一覧の開け閉めを人ごとに憶える', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', fakeStorage()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('既定は畳む・開けたら人ごとに憶える', () => {
    const makoto = depositListPrefKey('makoto');
    const okami = depositListPrefKey('okami');
    expect(readDepositListOpen(makoto)).toBe(false);
    writeDepositListOpen(makoto, true);
    expect(readDepositListOpen(makoto)).toBe(true);
    expect(readDepositListOpen(okami)).toBe(false);
    writeDepositListOpen(makoto, false);
    expect(readDepositListOpen(makoto)).toBe(false);
  });

  it('誰か分からなければ anon・localStorage が投げても落ちない（畳んだまま）', () => {
    expect(depositListPrefKey(null)).toMatch(/:anon$/);
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
    });
    expect(() => writeDepositListOpen('k', true)).not.toThrow();
    expect(readDepositListOpen('k')).toBe(false);
  });
});
