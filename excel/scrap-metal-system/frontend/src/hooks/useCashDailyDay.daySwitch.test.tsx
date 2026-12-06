// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCashDailyMock } from '../api/cashDailyMock';
import { useCashDailyDay } from './useCashDailyDay';

afterEach(() => { vi.useRealTimers(); });

describe('日を替えた時の保存（A #867 P1）', () => {
  it('🔴 前の日の初期資金・数えた枚数は前の日へ送り、新しい日の読み込みが遅くても新しい日へは書かない', async () => {
    vi.useFakeTimers();
    const base = createCashDailyMock({}, () => new Date('2026-10-15T03:00:00Z'));
    const writes: string[] = [];
    let slow = false;
    const api = {
      ...base,
      async putOpening(req: Parameters<typeof base.putOpening>[0]) { writes.push(`opening ${req.date} ${req.denominations?.yen10000}`); return base.putOpening(req); },
      async putDraft(req: Parameters<typeof base.putDraft>[0]) { writes.push(`draft ${req.date} ${JSON.stringify(req.payload.counted)}`); return base.putDraft(req); },
      async getDaySummary(d: string) { if (slow) await new Promise(r => setTimeout(r, 5000)); return base.getDaySummary(d); },
    };
    const { result, rerender } = renderHook(({ date }) => useCashDailyDay(api, date, { debounceMs: 800 }), { initialProps: { date: '2026-10-14' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(result.current.phase).toBe('ready');

    act(() => { result.current.setInitCount(0, 3); result.current.setCountedCount(1, 7); });
    slow = true;                                    // 新しい日の summary が debounce（800ms）より遅い
    rerender({ date: '2026-10-15' });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });

    expect(writes).toContain('opening 2026-10-14 3');
    expect(writes.some(w => w.startsWith('draft 2026-10-14'))).toBe(true);
    expect(writes.filter(w => w.includes('2026-10-15'))).toEqual([]);
    expect(result.current.phase).toBe('ready');
  });
});
