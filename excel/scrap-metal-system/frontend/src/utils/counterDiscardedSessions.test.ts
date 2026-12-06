import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discardCounterSession, isCounterSessionDiscarded } from './counterDiscardedSessions';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe('捨てた受付の持続する印', () => {
  it('新規を繰り返しても以前の印を消さず、別タブ・新しい受付を巻き込まない', () => {
    discardCounterSession('tab-repeat', 'old-A');
    discardCounterSession('tab-repeat', 'old-B');
    expect(isCounterSessionDiscarded('tab-repeat', 'old-A')).toBe(true);
    expect(isCounterSessionDiscarded('tab-repeat', 'old-B')).toBe(true);
    expect(isCounterSessionDiscarded('tab-repeat', 'new-C')).toBe(false);
    expect(isCounterSessionDiscarded('tab-other', 'old-A')).toBe(false);
    expect(JSON.parse(localStorage.getItem('counter-discarded-sessions:tab-repeat')!)).toEqual(['old-A', 'old-B']);
  });
  it('以前の画面が残した記録だけでも復活を拒否する', () => {
    localStorage.setItem('counter-discarded-sessions:tab-reload', '["restored-A"]');
    expect(isCounterSessionDiscarded('tab-reload', 'restored-A')).toBe(true);
  });
  it('壊れた保存を「捨てた受付なし」に変えず、呼び出し元へ失敗を返す', () => {
    localStorage.setItem('counter-discarded-sessions:tab-bad', '{}');
    expect(() => isCounterSessionDiscarded('tab-bad', 'old')).toThrow();
  });
  it('書き込み失敗を返し、現在の画面では同じ受付を拒否する', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('quota'); } });
    expect(() => discardCounterSession('tab-denied', 'old')).toThrow('quota');
    expect(isCounterSessionDiscarded('tab-denied', 'old')).toBe(true);
  });
});
