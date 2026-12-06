import { describe, it, expect } from 'vitest';
import { deriveBalanceStrip } from './cashBalanceStrip';
import type { DailyCashSummary, DailyCashCount } from '../types';

/**
 * 設計: docs/DESIGN-cash-page-redesign.md §5「cashBalanceStrip.test.ts（約16例）」
 * Jackson default-property-inclusion=non_null により openingBalanceDate は
 * 「キーごと消える」— null で届くケースと両方を固定する。
 */

const count = (over: Partial<DailyCashCount> = {}): DailyCashCount => ({
  countDate: '2026-06-07',
  yen10000: 0, yen5000: 0, yen2000: 0, yen1000: 0, yen500: 0,
  yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0,
  countedTotal: 1864700,
  expectedTotal: -5566809,
  difference: 7431509,
  closedBy: '田中',
  closedAt: '2026-06-07T18:42:00',
  notes: '',
  ...over,
});

const base = (over: Partial<DailyCashSummary> = {}): DailyCashSummary => ({
  date: '2026-06-07',
  totalDeposits: 0,
  totalSlipPayments: 5822300,
  totalCashSlipPayments: 5512300,
  totalCashPayablePayments: 0,
  totalExpenses: 54509,
  ledgerCount: 107,
  expectedRemaining: -5566809,
  cashCount: null,
  ...over,
});

describe('deriveBalanceStrip', () => {
  it('#1 summary=null → null（描画しない）', () => {
    expect(deriveBalanceStrip(null, false)).toBeNull();
  });

  it('#2 期間モード → range。基準判定に入らない', () => {
    const s = deriveBalanceStrip(base(), true);
    expect(s).toEqual({ kind: 'range', net: -5566809 });
  });

  it('#3 期間モードで openingBalanceDate が偶然あっても range', () => {
    const s = deriveBalanceStrip(
      base({ openingBalanceDate: '2026-06-06', openingBalance: 1240000 }),
      true
    );
    expect(s?.kind).toBe('range');
  });

  it('#4 キー自体が無い（Jackson non_null の実際の姿）→ no-baseline', () => {
    const s = deriveBalanceStrip(base(), false);
    expect(s?.kind).toBe('no-baseline');
  });

  it('#5 明示 null が来ても no-baseline（#4 と同じ結果）', () => {
    const s = deriveBalanceStrip(base({ openingBalanceDate: null }), false);
    expect(s?.kind).toBe('no-baseline');
  });

  it('#6 空文字列も no-baseline', () => {
    const s = deriveBalanceStrip(base({ openingBalanceDate: '' }), false);
    expect(s?.kind).toBe('no-baseline');
  });

  it('#7 日付+金額+警告なし → tracked / carry ok / carryDate', () => {
    const s = deriveBalanceStrip(
      base({ openingBalanceDate: '2026-06-06', openingBalance: 1240000 }),
      false
    );
    expect(s).toEqual({
      kind: 'tracked', carry: 'ok', carryDate: '2026-06-06',
      opening: 1240000, expected: -5566809,
    });
  });

  it('#8 prevCloseWarning あり → carry gapped', () => {
    const s = deriveBalanceStrip(
      base({
        openingBalanceDate: '2026-06-02',
        openingBalance: 1240000,
        prevCloseWarning: '6/3〜6/6 が締められていません',
      }),
      false
    );
    expect(s?.kind).toBe('tracked');
    if (s?.kind === 'tracked') expect(s.carry).toBe('gapped');
  });

  it('#9 日付欠落だが金額あり → tracked / unknown-date（足し算が壊れない側に倒す）', () => {
    const s = deriveBalanceStrip(base({ openingBalance: 1240000 }), false);
    expect(s?.kind).toBe('tracked');
    if (s?.kind === 'tracked') {
      expect(s.carry).toBe('unknown-date');
      expect(s.carryDate).toBeNull();
    }
  });

  it('#10 実データ 2026-06-07 一式 → no-baseline / net -5,566,809', () => {
    const s = deriveBalanceStrip(base(), false);
    expect(s).toEqual({
      kind: 'no-baseline', opening: 0, net: -5566809,
      countedToday: null, closedAt: null,
    });
  });

  it('#11 #10 + cashCount → countedToday / closedAt がセットされる', () => {
    const s = deriveBalanceStrip(base({ cashCount: count() }), false);
    expect(s?.kind).toBe('no-baseline');
    if (s?.kind === 'no-baseline') {
      expect(s.countedToday).toBe(1864700);
      expect(s.closedAt).toBe('2026-06-07T18:42:00');
    }
  });

  it('#12 実測 ¥0 で正当に締めた翌日（opening 0 + 日付あり）→ tracked。opening===0 単独で基準無しと判定しない', () => {
    const s = deriveBalanceStrip(
      base({ openingBalance: 0, openingBalanceDate: '2026-06-06' }),
      false
    );
    expect(s?.kind).toBe('tracked');
  });

  it('#13 totalCashSlipPayments 欠落（旧後端）でも判定は成立し NaN を作らない', () => {
    const s = deriveBalanceStrip(base({ totalCashSlipPayments: undefined }), false);
    expect(s?.kind).toBe('no-baseline');
    if (s?.kind === 'no-baseline') expect(Number.isNaN(s.net)).toBe(false);
  });

  it('#14 totalCashPayablePayments 欠落でも NaN を作らない', () => {
    const s = deriveBalanceStrip(base({ totalCashPayablePayments: undefined }), false);
    if (s?.kind === 'no-baseline') expect(Number.isNaN(s.net)).toBe(false);
  });

  it('#15 expectedRemaining 欠落（異常系）→ net 0 に倒す', () => {
    const s = deriveBalanceStrip(
      base({ expectedRemaining: undefined as unknown as number }),
      false
    );
    if (s?.kind === 'no-baseline') expect(s.net).toBe(0);
  });

  it('#16 tracked 側でも expectedRemaining 欠落は 0 に倒す', () => {
    const s = deriveBalanceStrip(
      base({
        openingBalanceDate: '2026-06-06', openingBalance: 100,
        expectedRemaining: undefined as unknown as number,
      }),
      false
    );
    if (s?.kind === 'tracked') expect(s.expected).toBe(0);
  });
});
