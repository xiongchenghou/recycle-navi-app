// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useState, type ComponentType } from 'react';

/** 札ごとに描いた回数を数える（useI18n はどちらの札も描くたびに 1 回だけ呼ぶ） */
const calls = vi.hoisted(() => ({ n: 0 }));
vi.mock('../i18n/useI18n', async (orig) => {
  const real = await orig<typeof import('../i18n/useI18n')>();
  return { ...real, useI18n: () => { calls.n++; return real.useI18n(); } };
});
vi.mock('../api/cashManagement', () => ({ cashApi: { getDeposits: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/cashDaily', () => ({ cashDailyApi: { getReplenishToday: vi.fn().mockResolvedValue({ rows: [], cancelled: [] }) } }));
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: { pending: vi.fn().mockResolvedValue({ data: [] }) } }));
import PendingWeighChip from './PendingWeighChip';
import CashRefillChip from './CashRefillChip';

afterEach(() => { cleanup(); calls.n = 0; });

/** TabBar の代わり：打鍵のたびに親だけが描き直される */
function host(Chip: ComponentType) {
  let bump: () => void = () => {};
  function Parent() {
    const [n, setN] = useState(0);
    bump = () => setN(n + 1);
    return <div data-n={n}><Chip /></div>;
  }
  return { Parent, bump: () => bump() };
}

describe('🔴 TabBar の札は親（タブバー）が描き直されても描き直さない（性能体検：打鍵ごとに 0.4〜0.6ms ずつ）', () => {
  for (const [name, Chip] of [['PendingWeighChip', PendingWeighChip], ['CashRefillChip', CashRefillChip]] as const) {
    it(name, async () => {
      const { Parent, bump } = host(Chip as ComponentType);
      render(<Parent />);
      await act(async () => { await Promise.resolve(); });
      const settled = calls.n;
      expect(settled, '札が描かれている（母数）').toBeGreaterThan(0);
      await act(async () => { bump(); });
      await act(async () => { bump(); });
      expect(calls.n, '親が 2 回描き直しても札は描き直さない').toBe(settled);
    });
  }
});

describe('🔴 待ちの札は memo でも日付が変わったら「昨日以前」を数え直す（一覧が同じでも）', () => {
  it('夜をまたいで開いたまま・一覧が変わらなくても、翌日は昨日の待ちを昨日以前と出す', async () => {
    const { usePendingWeighStore } = await import('../stores/usePendingWeighStore');
    const realSetInterval = globalThis.setInterval;
    let dayTick: (() => void) | null = null;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 60_000) { dayTick = fn; return 0 as unknown as ReturnType<typeof setInterval>; }
      return realSetInterval(fn, ms);
    }) as typeof setInterval);
    vi.setSystemTime(new Date('2026-11-18T22:00:00+09:00'));
    try {
      usePendingWeighStore.setState({ rows: [{ id: 1, pendingRound: 1, pendingAt: '2026-11-18T10:00:00' } as never], loaded: true });
      const { container } = render(<PendingWeighChip />);
      await act(async () => { await Promise.resolve(); });
      const sameDay = container.textContent;
      expect(dayTick, '日付の見張りが張られている').not.toBeNull();
      await act(async () => { dayTick!(); });
      expect(container.textContent, '同じ日のうちは変わらない').toBe(sameDay);
      vi.setSystemTime(new Date('2026-11-19T08:00:00+09:00'));
      await act(async () => { dayTick!(); });
      expect(container.textContent).not.toBe(sameDay);
      expect(container.textContent).toContain('1');
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});
