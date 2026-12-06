// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import CashChangeTimeline from './CashChangeTimeline';
import type { CashDailyApi } from '../../api/cashDaily';
import type { DayChangeItem, DayChanges } from '../../types/cashDaily';

afterEach(cleanup);

const item = (o: Partial<DayChangeItem> & Pick<DayChangeItem, 'kind' | 'area'>): DayChangeItem => ({
  at: '2026-10-18T10:00:00', by: '山田', removal: false, before: null, after: null, amount: null, difference: null,
  expectedDelta: null, slipNo: null, label: null, reason: null, afterClose: false, ...o });

const DAY: DayChanges = {
  closedAt: '2026-10-18T17:55', afterCloseCount: 2,
  items: [
    item({ kind: 'REPLENISH_EDIT', area: 'REPLENISH', before: 50000, after: 40000, expectedDelta: -10000, reason: '数え直し', at: '2026-10-18T15:48:00' }),
    item({ kind: 'EXPENSE_EDIT', area: 'EXPENSE', before: 4800, after: 5800, label: '駐車場代', at: '2026-10-18T16:00:00' }),
    item({ kind: 'SETTLE', area: 'SETTLE', difference: 0, at: '2026-10-18T17:55:00' }),
    item({ kind: 'LEDGER_CANCEL', area: 'LEDGER', removal: true, slipNo: '101402', amount: 23600, expectedDelta: 23600, reason: '二重', afterClose: true, at: '2026-10-18T18:05:00' }),
    item({ kind: 'RESETTLE', area: 'SETTLE', difference: -1000, afterClose: true, at: '2026-10-18T18:31:00' }),
  ],
};

const apiOf = (res: DayChanges | Error) => {
  const getDayChanges = vi.fn(() => (res instanceof Error ? Promise.reject(res) : Promise.resolve(res)));
  return { api: { getDayChanges } as unknown as CashDailyApi, getDayChanges };
};

describe('今日の変更（見るだけの時系列）', () => {
  it('件数・決算後の件数・境界線・取消の印・あるべき残高 ± は式に入る行だけ', async () => {
    const { api } = apiOf(DAY);
    render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    expect(await screen.findByTestId('cash-changes-count')).toHaveProperty('textContent', 'cashDaily.changes.countWithAfter|5|2');
    const rows = screen.getAllByTestId('cash-change');
    expect(rows.map(r => r.getAttribute('data-kind'))).toEqual(['REPLENISH_EDIT', 'EXPENSE_EDIT', 'SETTLE', 'LEDGER_CANCEL', 'RESETTLE']);
    expect(rows.map(r => r.hasAttribute('data-after-close'))).toEqual([false, false, false, true, true]);
    // 境界線は最初の精算の直後に 1 本
    const boundary = screen.getByTestId('cash-changes-boundary');
    expect(boundary.textContent).toBe('cashDaily.changes.boundary|2');
    expect(boundary.previousElementSibling?.getAttribute('data-kind')).toBe('SETTLE');
    // 経費・精算には影響の行を出さない
    const deltas = screen.getAllByTestId('cash-change-delta');
    expect(deltas.map(d => d.textContent)).toEqual(['cashDaily.changes.delta|−¥10,000', 'cashDaily.changes.delta|＋¥23,600']);
    expect(deltas[0].className).toContain('text-red-700');
    expect(deltas[1].className).toContain('text-emerald-700');
    expect(screen.getAllByTestId('cash-change-removal')).toHaveLength(1);
    // 前→後（前は取消線）・伝票番号・経費の摘要
    const what = screen.getAllByTestId('cash-change-what');
    expect(what[0].querySelector('s')?.textContent).toBe('¥50,000');
    expect(what[1].textContent).toContain('駐車場代');
    expect(what[3].textContent).toContain('cashDaily.changes.slip|101402');
    expect(what[4].textContent).toBe('cashDaily.changes.difference|−¥1,000');
  });

  it('🔴 v4（大王 2026-10-20「今日改动折一行」）: 差額があっても最初は畳んだ一行。見出しを押せば開き、開いたときに読み直す', async () => {
    const { api, getDayChanges } = apiOf(DAY);
    render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    await screen.findByTestId('cash-changes-list');
    const details = screen.getByTestId('cash-changes') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(screen.getByTestId('cash-changes-hint').textContent).toBe('cashDaily.changes.hint');
    const calls = getDayChanges.mock.calls.length;
    fireEvent.click(screen.getByTestId('cash-changes-summary'));
    await waitFor(() => expect(details.open).toBe(true));
    await waitFor(() => expect(getDayChanges.mock.calls.length).toBe(calls + 1));
  });

  it('絞り込み: 理由ありは理由のある行だけ・決算後だけは境界線なし・該当なしの文言', async () => {
    const { api } = apiOf(DAY);
    render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    await screen.findByTestId('cash-changes-list');
    fireEvent.click(screen.getByTestId('cash-changes-filter-reason'));
    expect(screen.getAllByTestId('cash-change').map(r => r.getAttribute('data-kind'))).toEqual(['REPLENISH_EDIT', 'LEDGER_CANCEL']);
    expect(screen.queryByTestId('cash-changes-boundary')).toBeNull();
    fireEvent.click(screen.getByTestId('cash-changes-filter-afterClose'));
    expect(screen.getAllByTestId('cash-change').map(r => r.getAttribute('data-kind'))).toEqual(['LEDGER_CANCEL', 'RESETTLE']);
    expect(screen.getByTestId('cash-changes-filter-afterClose').getAttribute('aria-pressed')).toBe('true');
  });

  it('変更が無い日も閉じたまま「まだありません」', async () => {
    const { api } = apiOf({ closedAt: null, afterCloseCount: 0, items: [] });
    render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    expect((await screen.findByTestId('cash-changes-empty')).textContent).toBe('cashDaily.changes.none');
    expect((screen.getByTestId('cash-changes') as HTMLDetailsElement).open).toBe(false);
    expect(screen.getByTestId('cash-changes-count').textContent).toBe('cashDaily.changes.count|0');
  });

  it('決算後だけで該当なしなら「この条件の変更はありません」', async () => {
    const { api } = apiOf({ closedAt: null, afterCloseCount: 0, items: [DAY.items[0]] });
    render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    await screen.findByTestId('cash-changes-list');
    fireEvent.click(screen.getByTestId('cash-changes-filter-afterClose'));
    expect(screen.getByTestId('cash-changes-empty').textContent).toBe('cashDaily.changes.noneFiltered');
  });

  it('読めなければ案内と再読込。refreshKey が変われば読み直す', async () => {
    const { api, getDayChanges } = apiOf(new Error('x'));
    const { rerender } = render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    expect(await screen.findByTestId('cash-changes-error')).toBeTruthy();
    getDayChanges.mockImplementation(() => Promise.resolve(DAY));
    fireEvent.click(screen.getByTestId('cash-changes-retry'));
    await screen.findByTestId('cash-changes-list');
    const calls = getDayChanges.mock.calls.length;
    rerender(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={1} />);
    await waitFor(() => expect(getDayChanges.mock.calls.length).toBe(calls + 1));
    expect(getDayChanges).toHaveBeenLastCalledWith('2026-10-18');
  });

  it('第 7 批: 別の日へ移した行は相手の日を出し、記入はあるべき残高 ±・経費は出さない', async () => {
    const { api } = apiOf({ closedAt: null, afterCloseCount: 0, items: [
      item({ kind: 'LEDGER_MOVE_OUT', area: 'LEDGER', slipNo: '101850,101851', amount: 104800, before: 104800, expectedDelta: 104800, otherDate: '2026-10-17', reason: '前日に払ったが記入が今日になった' }),
      item({ kind: 'EXPENSE_MOVE_IN', area: 'EXPENSE', label: 'ガソリン代', amount: 4320, after: 4320, otherDate: '2026-10-16' }),
    ] });
    render(<CashChangeTimeline api={api} date="2026-10-18" refreshKey={0} />);
    const whats = await screen.findAllByTestId('cash-change-what');
    expect(whats.map(w => w.textContent)).toEqual([
      'cashDaily.changes.slip|101850,101851 ¥104,800 cashDaily.changes.movedTo|10/17',
      'ガソリン代 ¥4,320 cashDaily.changes.movedFrom|10/16',
    ]);
    expect(screen.getAllByTestId('cash-change-delta').map(d => d.textContent)).toEqual(['cashDaily.changes.delta|＋¥104,800']);
  });
});
