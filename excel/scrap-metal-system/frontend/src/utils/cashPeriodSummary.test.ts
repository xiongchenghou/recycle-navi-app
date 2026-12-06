import { describe, expect, it } from 'vitest';
import type { PurchasePeriodSummary } from '../api/statistics';
import {
  barHeights, canGoNext, daysCounted, deltaPercent, isPeriodInProgress, periodLabel, periodRows, periodStart, periodYen,
  productShare, resolveAnchor, resolveCashView, shareWidths, shiftPeriod,
} from './cashPeriodSummary';

describe('resolveCashView（月／四半期／年は管理者だけ）', () => {
  it('管理者は URL の view に従う・知らない値は日', () => {
    expect(resolveCashView('month', true)).toBe('month');
    expect(resolveCashView('quarter', true)).toBe('quarter');
    expect(resolveCashView('year', true)).toBe('year');
    expect(resolveCashView('week', true)).toBe('day');
    expect(resolveCashView(null, true)).toBe('day');
  });
  it('管理者以外は URL に view があっても日', () => {
    expect(resolveCashView('month', false)).toBe('day');
    expect(resolveCashView('year', false)).toBe('day');
  });
});

describe('resolveAnchor', () => {
  it('正しい暦日だけ通し、未来は今日へ寄せる', () => {
    expect(resolveAnchor('2026-09-15', '2026-10-25')).toBe('2026-09-15');
    expect(resolveAnchor('2026-02-30', '2026-10-25')).toBe('2026-10-25');
    expect(resolveAnchor('2026-9-1', '2026-10-25')).toBe('2026-10-25');
    expect(resolveAnchor('2027-01-01', '2026-10-25')).toBe('2026-10-25');
    expect(resolveAnchor(null, '2026-10-25')).toBe('2026-10-25');
  });
});

describe('期間の暦（四半期は暦年 1-3／4-6／7-9／10-12）', () => {
  it('初日', () => {
    expect(periodStart('MONTH', '2026-10-25')).toBe('2026-10-01');
    expect(periodStart('QUARTER', '2026-10-25')).toBe('2026-10-01');
    expect(periodStart('QUARTER', '2026-06-30')).toBe('2026-04-01');
    expect(periodStart('QUARTER', '2026-03-31')).toBe('2026-01-01');
    expect(periodStart('YEAR', '2026-10-25')).toBe('2026-01-01');
  });
  it('前後の期間（年をまたぐ）', () => {
    expect(shiftPeriod('MONTH', '2026-01-20', -1)).toBe('2025-12-01');
    expect(shiftPeriod('MONTH', '2026-12-05', 1)).toBe('2027-01-01');
    expect(shiftPeriod('QUARTER', '2026-02-10', -1)).toBe('2025-10-01');
    expect(shiftPeriod('YEAR', '2026-10-25', -1)).toBe('2025-01-01');
  });
  it('まだ始まっていない期間へは進めない', () => {
    expect(canGoNext('MONTH', '2026-10-25', '2026-10-25')).toBe(false);
    expect(canGoNext('MONTH', '2026-09-01', '2026-10-25')).toBe(true);
    expect(canGoNext('QUARTER', '2026-07-01', '2026-10-01')).toBe(true);
    expect(canGoNext('YEAR', '2025-03-01', '2026-10-25')).toBe(true);
    expect(canGoNext('YEAR', '2026-03-01', '2026-10-25')).toBe(false);
  });
  it('見出しの引数', () => {
    expect(periodLabel('MONTH', '2026-10-25')).toEqual({ key: 'cashPeriod.label.month', params: { year: 2026, month: 10 } });
    expect(periodLabel('QUARTER', '2026-08-03')).toEqual({ key: 'cashPeriod.label.quarter', params: { year: 2026, q: 3, from: 7, to: 9 } });
    expect(periodLabel('YEAR', '2026-08-03')).toEqual({ key: 'cashPeriod.label.year', params: { year: 2026 } });
  });
});

describe('数字の見せ方', () => {
  it('円は負なら「−¥」', () => {
    expect(periodYen(1234567)).toBe('¥1,234,567');
    expect(periodYen(-1200)).toBe('−¥1,200');
    expect(periodYen(0)).toBe('¥0');
  });
  it('前期間比: 前が 0 なら比べない（null）', () => {
    expect(deltaPercent(110, 100)).toBe(10);
    expect(deltaPercent(90, 100)).toBe(-10);
    expect(deltaPercent(100, 0)).toBeNull();
    expect(deltaPercent(1, 3)).toBe(-66.7);
  });
  it('比率の帯: 負は 0 として幅を出す・合計 0 なら全部 0', () => {
    expect(shareWidths([300, 100, 0, 0])).toEqual([75, 25, 0, 0]);
    expect(shareWidths([100, -50])).toEqual([100, 0]);
    expect(shareWidths([0, 0])).toEqual([0, 0]);
  });
  it('柱: 最大が 100・小さい正の値も 1.5% は見える・0 は 0', () => {
    expect(barHeights([200, 100, 0, 1])).toEqual([100, 50, 0, 1.5]);
    expect(barHeights([0, 0])).toEqual([0, 0]);
  });
  it('品目の占比', () => {
    expect(productShare(25, 100)).toBe(25);
    expect(productShare(5, 0)).toBe(0);
  });
});

const summary = (over: Partial<PurchasePeriodSummary> = {}): PurchasePeriodSummary => ({
  unit: 'MONTH', from: '2026-10-01', to: '2026-10-03', periodEnd: '2026-10-31',
  totalAmount: 0, slipCount: 0, avgAmountPerSlip: 0, kgWeight: 0, payments: [],
  customerCount: 0, newCustomerCount: 0, existingCustomerCount: 0,
  comparison: { from: '2026-09-01', to: '2026-09-03', totalAmount: 0, slipCount: 0, avgAmountPerSlip: 0 },
  buckets: [], topProducts: [], otherProducts: null, productCount: 0, productsTotal: 0, topCustomers: [], ...over,
});

describe('periodRows', () => {
  it('月は日ごと（曜日つき）・今日の印・これからの日', () => {
    const rows = periodRows(summary({
      buckets: [
        { start: '2026-10-03', slipCount: 2, amount: 500, cashAmount: 300, future: false },
        { start: '2026-10-04', slipCount: 0, amount: 0, cashAmount: 0, future: true },
      ],
    }), '2026-10-03');
    expect(rows[0]).toMatchObject({ day: 3, weekday: 6, today: true, future: false, amount: 500 });
    expect(rows[1]).toMatchObject({ day: 4, weekday: 0, today: false, future: true });
  });
  it('四半期・年は月ごと・今日を含む月が印', () => {
    const rows = periodRows(summary({
      unit: 'YEAR',
      buckets: [
        { start: '2026-09-01', slipCount: 1, amount: 1, cashAmount: 1, future: false },
        { start: '2026-10-01', slipCount: 1, amount: 1, cashAmount: 1, future: false },
      ],
    }), '2026-10-25');
    expect(rows.map(r => [r.month, r.today])).toEqual([[9, false], [10, true]]);
    expect(rows[0].day).toBeUndefined();
  });
  it('日数と途中かどうか', () => {
    expect(daysCounted({ from: '2026-10-01', to: '2026-10-25' })).toBe(25);
    expect(daysCounted({ from: '2026-01-01', to: '2026-12-31' })).toBe(365);
    expect(isPeriodInProgress({ to: '2026-10-25', periodEnd: '2026-10-31' })).toBe(true);
    expect(isPeriodInProgress({ to: '2026-09-30', periodEnd: '2026-09-30' })).toBe(false);
  });
});
