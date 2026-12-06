import { describe, expect, it } from 'vitest';
import { latestChangeTime } from './replenishGrid';

describe('latestChangeTime（別の画面が最後に動かした時刻）', () => {
  const date = '2026-10-19';
  const row = (time: string, history: { at: string | null }[] = []) => ({
    id: time, time, operator: 'x', delta: {}, amount: 0,
    history: history.map(h => ({ ...h, by: null, amount: null, beforeAmount: null, before: null, after: null, reason: null })),
  });
  const cancelled = (cancelledAt: string | null) => ({ id: 'c', time: null, operator: null, delta: null, amount: 0, cancelledAt, cancelledBy: null });
  it('足した行の一番新しい時刻。何も無ければ null', () => {
    expect(latestChangeTime({ date, rows: [row('2026-10-19T09:12:00'), row('2026-10-19T14:58:00')] })).toBe('2026-10-19T14:58:00');
    expect(latestChangeTime({ date, rows: [] })).toBeNull();
  });
  it('開単頁の取消が原因なら取消の時刻（消えた行は rows に居ない）', () => {
    expect(latestChangeTime({ date, rows: [], cancelled: [cancelled('2026-10-19T15:30:00')] })).toBe('2026-10-19T15:30:00');
    expect(latestChangeTime({ date, rows: [row('2026-10-19T09:12:00')], cancelled: [cancelled('2026-10-19T15:30:00')] })).toBe('2026-10-19T15:30:00');
  });
  it('行の訂正の時刻も数える・見本の HH:MM と ISO が混ざっても日付を付けて比べる', () => {
    expect(latestChangeTime({ date, rows: [row('09:12', [{ at: '2026-10-19T16:05:00' }])] })).toBe('2026-10-19T16:05:00');
    expect(latestChangeTime({ date, rows: [row('17:40', [{ at: '2026-10-19T16:05:00' }])] })).toBe('17:40');
  });
});
