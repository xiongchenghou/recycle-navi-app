import { describe, it, expect } from 'vitest';
import {
  buildLedgerDailySeries,
  buildLedgerDailySeriesFromTotals,
  buildLedgerWeekday,
  buildPaymentMix,
  buildCustomerShare,
  buildCustomerMix,
  buildLedgerTotals,
  buildLedgerTotalsFromDailyTotals,
  buildItemCountsByCount,
  parseLedgerStatsPrefs,
  serializeLedgerStatsPrefs,
  LEDGER_STATS_DEFAULT_PREFS,
  type LedgerDailyPoint,
} from './cashLedgerStats';
import type { CashLedgerEntry, CashDeposit } from '../types';

function entry(overrides: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-08-18',
    slipId: 100,
    slipNo: 40000,
    customerName: '田中',
    plateNo: '1234',
    amount: 10000,
    operatorName: '塚田',
    confirmedAt: '2026-08-18T09:00:00',
    ...overrides,
  } as CashLedgerEntry;
}

function deposit(overrides: Partial<CashDeposit> = {}): CashDeposit {
  return {
    id: 1,
    depositDate: '2026-08-18',
    depositTime: '08:00',
    amount: 100000,
    depositType: 'ADDITIONAL',
    operatorName: '大王',
    notes: '',
    ...overrides,
  } as CashDeposit;
}

describe('buildLedgerDailySeries', () => {
  it('空いた日も0で埋める', () => {
    const series = buildLedgerDailySeries(
      [entry({ entryDate: '2026-08-03', amount: 5000 })],
      [],
      { dateFrom: '2026-08-01', dateTo: '2026-08-05' }
    );
    expect(series).toHaveLength(5);
    expect(series.map((p) => p.date)).toEqual([
      '2026-08-01', '2026-08-02', '2026-08-03', '2026-08-04', '2026-08-05',
    ]);
    expect(series.find((p) => p.date === '2026-08-01')).toMatchObject({ count: 0, cashOut: 0 });
    expect(series.find((p) => p.date === '2026-08-03')).toMatchObject({ count: 1, cashOut: 5000 });
  });

  it('現金と非現金を分けて集計する', () => {
    const series = buildLedgerDailySeries(
      [
        entry({ entryDate: '2026-08-01', amount: 1000, paymentMethod: 'CASH' }),
        entry({ entryDate: '2026-08-01', amount: 2000, paymentMethod: 'MONTHLY' }),
        entry({ entryDate: '2026-08-01', amount: 3000, paymentMethod: null }), // null は現金扱い
      ],
      [],
      { dateFrom: '2026-08-01', dateTo: '2026-08-01' }
    );
    expect(series[0]).toMatchObject({ count: 3, cashOut: 4000, nonCashOut: 2000 });
  });

  /** ★EXPENSE_FUND を混ぜない — 小口現金は別の財布 */
  it('補充は OPENING/ADDITIONAL のみ数え、EXPENSE_FUND は除く', () => {
    const series = buildLedgerDailySeries(
      [],
      [
        deposit({ depositDate: '2026-08-01', amount: 500000, depositType: 'ADDITIONAL' }),
        deposit({ depositDate: '2026-08-01', amount: 300000, depositType: 'EXPENSE_FUND' }),
      ],
      { dateFrom: '2026-08-01', dateTo: '2026-08-01' }
    );
    expect(series[0].refill).toBe(500000);
  });

  it('range 外の日付は無視する（呼び出し側の取得範囲と食い違っても暴走しない）', () => {
    const series = buildLedgerDailySeries(
      [entry({ entryDate: '2026-09-01', amount: 9999 })],
      [],
      { dateFrom: '2026-08-01', dateTo: '2026-08-05' }
    );
    expect(series.every((p) => p.count === 0)).toBe(true);
  });
});

describe('buildLedgerDailySeriesFromTotals', () => {
  it('後端の日別合計をそのまま系列に敷き、補充だけ別に合成する', () => {
    const series = buildLedgerDailySeriesFromTotals(
      [{ date: '2026-08-02', count: 5, cashOut: 10000, nonCashOut: 2000 }],
      [deposit({ depositDate: '2026-08-02', amount: 50000, depositType: 'ADDITIONAL' })],
      { dateFrom: '2026-08-01', dateTo: '2026-08-03' }
    );
    expect(series).toHaveLength(3);
    expect(series.find((p) => p.date === '2026-08-02')).toMatchObject({
      count: 5, cashOut: 10000, nonCashOut: 2000, refill: 50000,
    });
    expect(series.find((p) => p.date === '2026-08-01')).toMatchObject({ count: 0, cashOut: 0 });
  });

  it('EXPENSE_FUND の補充は含めない（buildLedgerDailySeries と同じ口径）', () => {
    const series = buildLedgerDailySeriesFromTotals(
      [],
      [deposit({ depositDate: '2026-08-01', amount: 300000, depositType: 'EXPENSE_FUND' })],
      { dateFrom: '2026-08-01', dateTo: '2026-08-01' }
    );
    expect(series[0].refill).toBe(0);
  });
});

describe('buildLedgerTotalsFromDailyTotals', () => {
  it('複数日の日別合計を合算する', () => {
    const totals = buildLedgerTotalsFromDailyTotals(
      [
        { date: '2026-08-01', count: 3, cashOut: 10000, nonCashOut: 0 },
        { date: '2026-08-02', count: 2, cashOut: 5000, nonCashOut: 3000 },
      ],
      [deposit({ amount: 100000, depositType: 'ADDITIONAL' })]
    );
    expect(totals).toMatchObject({ count: 5, cashOut: 15000, nonCashOut: 3000, grossOut: 18000, refill: 100000 });
  });

  it('品目情報を持たない — weightKg/avgUnitPrice は常に null', () => {
    const totals = buildLedgerTotalsFromDailyTotals([], []);
    expect(totals.weightKg).toBeNull();
    expect(totals.avgUnitPrice).toBeNull();
  });
});

function pt(date: string, count: number, cashOut: number): LedgerDailyPoint {
  return { date, count, cashOut, nonCashOut: 0, refill: 0 };
}

describe('buildLedgerWeekday', () => {
  it('母数は暦日 — 0件の日も1日と数える', () => {
    // 2026-08-01 は土曜日
    const buckets = buildLedgerWeekday([pt('2026-08-01', 0, 0)]);
    const sat = buckets.find((b) => b.label === '土')!;
    expect(sat.dayCount).toBe(1);
    expect(sat.count).toBe(0);
  });

  it('同じ曜日の合計・平均を出す', () => {
    // 2026-08-04, 11 はどちらも火曜日
    const buckets = buildLedgerWeekday([
      pt('2026-08-04', 10, 100000),
      pt('2026-08-11', 20, 300000),
    ]);
    const tue = buckets.find((b) => b.label === '火')!;
    expect(tue.dayCount).toBe(2);
    expect(tue.count).toBe(30);
    expect(tue.total).toBe(400000);
    expect(tue.avgCount).toBe(15);
    expect(tue.avgTotal).toBe(200000);
  });

  it('7曜日すべて返す（出現しない曜日も dayCount=0 の行として在る）', () => {
    const buckets = buildLedgerWeekday([pt('2026-08-04', 1, 100)]); // 火曜のみ
    expect(buckets).toHaveLength(7);
    const sun = buckets.find((b) => b.label === '日')!;
    expect(sun.dayCount).toBe(0);
    expect(sun.avgTotal).toBe(0); // 0除算でNaNにならない
  });
});

describe('buildPaymentMix', () => {
  /** ★常に3行。0件の方式があっても隠さない */
  it('現金しか無い月でも月結・振込の行は0件のまま出る', () => {
    const mix = buildPaymentMix([entry({ amount: 1000, paymentMethod: 'CASH' })]);
    expect(mix).toHaveLength(3);
    expect(mix.find((r) => r.key === 'MONTHLY')).toMatchObject({ count: 0, total: 0 });
  });

  it('構成比の合計はほぼ100%', () => {
    const mix = buildPaymentMix([
      entry({ amount: 7000, paymentMethod: 'CASH' }),
      entry({ amount: 3000, paymentMethod: 'MONTHLY' }),
    ]);
    const sum = mix.reduce((s, r) => s + r.sharePercent, 0);
    expect(sum).toBeCloseTo(100, 5);
  });

  it('paymentMethod が null/未知の値は現金として数える', () => {
    const mix = buildPaymentMix([
      entry({ amount: 1000, paymentMethod: null }),
      entry({ amount: 2000, paymentMethod: 'UNKNOWN' as never }),
    ]);
    expect(mix.find((r) => r.key === 'CASH')!.total).toBe(3000);
  });

  it('件数0件（空配列）でも例外を投げず、全行0で返す', () => {
    const mix = buildPaymentMix([]);
    expect(mix.every((r) => r.total === 0 && r.sharePercent === 0)).toBe(true);
  });
});

describe('buildCustomerShare', () => {
  it('同名は合算する', () => {
    const share = buildCustomerShare(
      [entry({ customerName: '田中', amount: 1000 }), entry({ customerName: '田中', amount: 2000 })],
      5
    );
    expect(share.rows).toHaveLength(1);
    expect(share.rows[0]).toMatchObject({ total: 3000, count: 2 });
  });

  it('topN を超える分は others へまとめる', () => {
    const entries = ['A', 'B', 'C', 'D'].map((name) => entry({ customerName: name, amount: 1000 }));
    const share = buildCustomerShare(entries, 2);
    expect(share.rows).toHaveLength(2);
    expect(share.others).toMatchObject({ count: 2, total: 2000 });
    expect(share.totalCustomers).toBe(4);
  });

  it('topN 以下しかいなければ others は null', () => {
    const share = buildCustomerShare([entry({ customerName: 'A', amount: 100 })], 5);
    expect(share.others).toBeNull();
  });

  it('金額の多い順に並ぶ', () => {
    const share = buildCustomerShare(
      [entry({ customerName: '小口', amount: 100 }), entry({ customerName: '大口', amount: 9000 })],
      5
    );
    expect(share.rows[0].label).toBe('大口');
  });
});

describe('buildCustomerMix', () => {
  it('first_visit は初回、それ以外はリピート、null は不明', () => {
    const mix = buildCustomerMix([
      entry({ customerName: 'A', customerSeq: 1, customerFirstVisit: true, amount: 1000 }),
      entry({ customerName: 'B', customerSeq: 5, amount: 2000 }),
      entry({ customerName: 'C', customerSeq: null, amount: 3000 }),
    ]);
    expect(mix.firstEverCount).toBe(1);
    expect(mix.firstEverTotal).toBe(1000);
    expect(mix.repeatCount).toBe(1);
    expect(mix.repeatTotal).toBe(2000);
    expect(mix.unknownCount).toBe(1);
  });

  it('🔴 通算 1 回目でも前から主档がある客（first_visit=false）はリピート側（2026-10-20 総司令）', () => {
    const mix = buildCustomerMix([
      entry({ customerName: '九月建档', customerSeq: 1, customerFirstVisit: false, amount: 700 }),
    ]);
    expect(mix.firstEverCount).toBe(0);
    expect(mix.repeatCount).toBe(1);
    expect(mix.repeatTotal).toBe(700);
  });

  /** ★customerSeq は通算、firstInRange はこの期間だけの初出。別物であることを固定する */
  it('firstInRange は customerSeq と独立 — 通算では古参でも期間内で最初なら数える', () => {
    const mix = buildCustomerMix([
      entry({ customerName: 'ベテラン', customerSeq: 42, amount: 5000 }), // 通算42回目だがこの期間では初出
    ]);
    expect(mix.repeatCount).toBe(1); // 通算はリピート
    expect(mix.firstInRangeCount).toBe(1); // でも期間内では初出
  });

  it('同じ顧客が期間内に複数回来ても firstInRange は1回だけ数える', () => {
    const mix = buildCustomerMix([
      entry({ customerName: 'A', customerSeq: 3, amount: 1000 }),
      entry({ customerName: 'A', customerSeq: 3, amount: 2000 }),
    ]);
    expect(mix.firstInRangeCount).toBe(1);
    expect(mix.firstInRangeTotal).toBe(1000); // 最初の来訪の金額だけ
  });
});

describe('buildLedgerTotals', () => {
  it('現金・非現金・補充を集計する', () => {
    const totals = buildLedgerTotals(
      [
        entry({ amount: 1000, paymentMethod: 'CASH' }),
        entry({ amount: 500, paymentMethod: 'MONTHLY' }),
      ],
      [deposit({ amount: 100000, depositType: 'ADDITIONAL' })]
    );
    expect(totals).toMatchObject({ count: 2, cashOut: 1000, nonCashOut: 500, grossOut: 1500, refill: 100000 });
  });

  it('品目情報が無ければ weightKg/avgUnitPrice は null（「—」表示の前提）', () => {
    const totals = buildLedgerTotals([], []);
    expect(totals.weightKg).toBeNull();
    expect(totals.avgUnitPrice).toBeNull();
  });

  it('品目情報が在れば反映する', () => {
    const totals = buildLedgerTotals([], [], { totalWeightKg: 5000, avgUnitPrice: 280 });
    expect(totals.weightKg).toBe(5000);
    expect(totals.avgUnitPrice).toBe(280);
  });
});

describe('buildItemCountsByCount', () => {
  it('件数だけを返す — total/amount 系のフィールドを持たない', () => {
    const rows = buildItemCountsByCount([entry({ itemSummary: '銅線、アルミ缶' }), entry({ itemSummary: '銅線' })]);
    const cu = rows.find((r) => r.label === '銅線')!;
    expect(cu.count).toBe(2);
    expect(cu).not.toHaveProperty('total');
    expect(cu).not.toHaveProperty('amount');
  });

  it('多い順に並ぶ', () => {
    const rows = buildItemCountsByCount([
      entry({ itemSummary: 'アルミ缶' }),
      entry({ itemSummary: '銅線' }),
      entry({ itemSummary: '銅線' }),
    ]);
    expect(rows[0].label).toBe('銅線');
  });

  it('itemSummary が無い行は無視する', () => {
    const rows = buildItemCountsByCount([entry({ itemSummary: null }), entry({ itemSummary: undefined })]);
    expect(rows).toHaveLength(0);
  });
});

describe('parseLedgerStatsPrefs / serializeLedgerStatsPrefs', () => {
  it('往復できる', () => {
    const prefs = { cashOpen: true, businessOpen: false };
    expect(parseLedgerStatsPrefs(serializeLedgerStatsPrefs(prefs))).toEqual(prefs);
  });

  it('壊れた値は既定へ落とす', () => {
    expect(parseLedgerStatsPrefs(null)).toEqual(LEDGER_STATS_DEFAULT_PREFS);
    expect(parseLedgerStatsPrefs('')).toEqual(LEDGER_STATS_DEFAULT_PREFS);
    expect(parseLedgerStatsPrefs('{not json')).toEqual(LEDGER_STATS_DEFAULT_PREFS);
    expect(parseLedgerStatsPrefs('[1,2,3]')).toEqual(LEDGER_STATS_DEFAULT_PREFS);
    expect(parseLedgerStatsPrefs('null')).toEqual(LEDGER_STATS_DEFAULT_PREFS);
  });

  it('片方だけ壊れていても、もう片方は救う', () => {
    expect(parseLedgerStatsPrefs('{"cashOpen":true,"businessOpen":"yes"}')).toEqual({
      cashOpen: true,
      businessOpen: false,
    });
  });
});
