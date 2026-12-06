// @vitest-environment jsdom
//
// 現金日結の「日／月／四半期／年」の切替（大王 2026-10-25 問答卡: 管理者だけ）。日の中身は CashDailyPage.render.test.tsx。

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCashDailyMock } from '../api/cashDailyMock';
import { statsApi, type PurchasePeriodSummary } from '../api/statistics';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { cashDailySampleSeed } from '../utils/cashDailySample';
import CashDailyPage from './CashDailyPage';

const empty = (unit: PurchasePeriodSummary['unit'], from: string, to: string, periodEnd: string): PurchasePeriodSummary => ({
  unit, from, to, periodEnd, totalAmount: 0, slipCount: 0, avgAmountPerSlip: 0, kgWeight: 0, payments: [],
  customerCount: 0, newCustomerCount: 0, existingCustomerCount: 0,
  comparison: { from, to, totalAmount: 0, slipCount: 0, avgAmountPerSlip: 0 },
  buckets: [], topProducts: [], otherProducts: null, productCount: 0, productsTotal: 0, topCustomers: [],
});

let spy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-25T03:00:00Z'));   // JST 12:00
  useLayoutStore.setState({ locale: 'ja-JP' });
  Element.prototype.scrollIntoView = vi.fn();
  spy = vi.spyOn(statsApi, 'getPurchasePeriod').mockImplementation(unit =>
    Promise.resolve({ data: empty(unit, '2026-10-01', '2026-10-25', '2026-10-31') } as never));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); useAuthStore.setState({ role: null }); });

function Where() { const l = useLocation(); return <output data-testid="where">{l.search}</output>; }
function show(path: string, role: string | null) {
  useAuthStore.setState({ role });
  render(<MemoryRouter initialEntries={[path]}><CashDailyPage api={createCashDailyMock(cashDailySampleSeed())} /><Where /></MemoryRouter>);
}

describe('CashDailyPage の切替', () => {
  it('操作員には切替を出さず、URL に view=month があっても日のまま・まとめを読まない', async () => {
    show('/cash?view=month', 'OPERATOR');
    await screen.findByTestId('cash-calc-bar');
    expect(screen.queryByTestId('cash-view-switch')).toBeNull();
    expect(screen.queryByTestId('cash-period-view')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('管理者は日の頁の上に切替。「月」で今月のまとめ、「日」で戻る', async () => {
    show('/cash', 'ADMIN');
    await screen.findByTestId('cash-calc-bar');
    expect(screen.getByTestId('cash-view-day').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('cash-view-month'));
    await screen.findByTestId('cash-period-body');
    expect(spy).toHaveBeenLastCalledWith('MONTH', '2026-10-25');
    expect(screen.getByTestId('where').textContent).toBe('?view=month');
    fireEvent.click(screen.getByTestId('cash-view-day'));
    await screen.findByTestId('cash-calc-bar');
    expect(screen.getByTestId('where').textContent).toBe('');
  });

  it('過去の日を見ていて「月」を押すとその日の月・前へ送ると anchor が付く', async () => {
    show('/cash?date=2026-09-12', 'ADMIN');
    await screen.findByTestId('cash-calc-bar');
    fireEvent.click(screen.getByTestId('cash-view-month'));
    await screen.findByTestId('cash-period-body');
    expect(spy).toHaveBeenLastCalledWith('MONTH', '2026-09-12');
    fireEvent.click(screen.getByTestId('cash-period-next'));
    await screen.findByTestId('cash-period-body');
    // 今月へ戻ったら anchor は外す（URL が今日の期間を指し続けない）
    expect(new URLSearchParams(screen.getByTestId('where').textContent ?? '').get('anchor')).toBeNull();
  });

  it('四半期・年', async () => {
    show('/cash?view=quarter', 'ADMIN');
    await screen.findByTestId('cash-period-body');
    expect(spy).toHaveBeenLastCalledWith('QUARTER', '2026-10-25');
    fireEvent.click(screen.getByTestId('cash-view-year'));
    await screen.findByTestId('cash-period-body');
    expect(spy).toHaveBeenLastCalledWith('YEAR', '2026-10-25');
  });
});
